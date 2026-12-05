# 景品追加パイプライン

別の AI（3D生成AI・LLM）で作った景品を、**フォルダを1つ置いて1コマンド**で追加する仕組み。

```sh
pnpm prize:add ~/Downloads/shiba.glb --id shiba --name しばいぬ --size 0.26 --license CC0-1.0 --generator Meshy
pnpm prize:check          # prizes/ の全景品を検査
pnpm build                # index.html に埋め込む
ONLY=shiba pnpm test:grab std 6   # その景品だけを並べて掴みやすさを測る
```

## 1. 方針

| 目標 | 方針 |
| --- | --- |
| 複雑な形状をそのまま使える | 見た目は **glTF 2.0 (.glb)** をそのまま描画する |
| 物理を軽く安定に保つ | 当たり判定は既存と同じ「単純形状の組み合わせ」に**自動変換**する（見た目≠当たり判定。§2 の deco の考え方の延長） |
| どの AI でも作れる | 入口は3つ。**A**: 形状プリミティブの JSON だけ（LLM で作れる）／**B**: GLB メッシュ（3D生成AI・フリー素材）／**C**: ぬいぐるみの形の JSON → 曲面の GLB を生成（LLM で作れる、§4.1） |
| 既存の設計を壊さない | 物理層(sim.js)は GLB を読まない。当たり判定の JSON だけを使うので Node のテストもそのまま動く |
| `index.html` 単体でも動く | GLB を読めない環境（file:// で開いた等）では当たり判定の形を景品の色で描く |

## 2. フォルダ構成

```
prizes/<id>/             景品1つ = フォルダ1つ。id は英小文字・数字・-
  prize.json             マニフェスト（必須）
  model.glb              見た目（B のみ）。ツールが正規化・軽量化したもの（1MB 目安、上限 1.5MB）
  collider.json          当たり判定（B のみ。ツールが生成）
  preview.png            正面・横・上のシルエット＋当たり判定（赤）。PR レビュー用
tools/prize-add.mjs      取り込み（正規化・軽量化・当たり判定生成・プレビュー・検査）
tools/prize-check.mjs    検査（形式・大きさ・落下テスト）
tools/prize-pack.mjs     prizes/ → PRIZE_PACK（build とテストで共用）
tools/collider.mjs       メッシュ → 凸包 / 球の詰め合わせ
docs/prize-prompt.md     生成AIへの依頼文の雛形
```

## 3. マニフェスト `prize.json`

```jsonc
{
  "id": "shiba",                 // フォルダ名と一致
  "name": "しばいぬ",              // GET! に出る名前
  "size": 0.26,                  // 最長辺 [m]。0.03〜0.6。台ごとに prizeScale 倍される（std ×2, big ×3）
  "color": "#d9a066",            // 仮表示の色（GLB があるときは省略可。ツールがテクスチャの代表色を入れる）
  "densityScale": 1,             // 重さの倍率（台の既定密度に掛ける）。省略可
  "upright": true,               // true: 正面を手前にして立てて置く / false: ランダムな向き
  "machines": ["std", "big"],    // 並べる台。省略で全台
  "model": "model.glb",          // B のみ
  "up": "+y", "front": "+z",     // 元モデルの軸（ツールが Y-up / +Z 正面に揃える）
  "collider": { "mode": "auto", "maxParts": 12 },  // auto | spheres | hull | manual
  "source": {                    // 出どころ（license は必須）
    "generator": "Meshy-5", "prompt": "…", "license": "CC0-1.0", "url": "…", "file": "shiba.glb"
  }
}
```

**A（プリミティブだけ）** は `model` の代わりに、景品カタログと同じ形式の `parts` を書く。

```json
"parts": [["ball", [0.11], [0, 0, 0]],
          ["capsule", [0.05, 0.022], [0.035, 0.27, 0], { "rot": { "x": 0, "y": 0, "z": -0.13, "w": 0.99 } }],
          ["ball", [0.012], [0.032, 0.17, 0.077], { "deco": true, "color": "#c2185b" }]]
```

- 形状: `ball [半径]` / `capsule [半長, 半径]` / `cylinder [半高, 半径]` / `cuboid [半幅x, 半高y, 半奥z]`（以上は当たり判定）、`cone [高さ, 半径]` / `torus [半径, 太さ]`（`deco: true` 必須、見た目だけ）
- 座標は景品の中心が原点、Y が上、+Z が正面。単位 m（scale=1 のとき）

## 4. 取り込み `pnpm prize:add <model.glb | フォルダ> [オプション]`

フォルダを渡すと中の `*.glb` と `prize.json`（生成AIに一緒に書かせたもの）を読む。
値の優先順位: コマンド引数 ＞ 入力フォルダの prize.json ＞ 既存の prizes/<id>/prize.json ＞ 既定値。

| オプション | 既定 | |
| --- | --- | --- |
| `--id` `--name` `--size` `--license` | ファイル名 / id / 0.25 / なし(必須) | |
| `--generator` `--prompt` `--url` | | 出どころの記録 |
| `--up=+y` `--front=-z` | +y / +z | `-` で始まる値は `=` で繋ぐ |
| `--collider` `--max-parts` | auto / 12 | |
| `--tris` `--texture` | 8000 / 1024 | 三角形の上限、テクスチャの最大辺 |
| `--color` `--machines std,big` `--upright false` `--density-scale 1.5` | | マニフェストへ |
| `--exclude Fabric` | | 名前（正規表現）に合うノードを捨てる（下敷きの布・台座など） |

処理の流れ:

1. **読み込み**: アニメーション・スキンを捨て、ノードを平らにして結合（`@gltf-transform`）
2. **軽量化**: 頂点の統合 → 三角形を `--tris` まで削減（meshoptimizer）→ テクスチャを WebP・最大 `--texture` px に（sharp）。1MB を超えたらテクスチャを半分にしてやり直す
3. **正規化**: 軸を揃え、最長辺を `size` に、外接箱の中心を原点に。頂点は書き換えず、ルートノードの変換として書き込む（劣化しない）
4. **当たり判定**（`collider.json`）
   - `hull`: 凸包1つ（最大256点）。箱・ボトル・果物など
   - `spheres`: 40マス程度にボクセル化（3軸のレイの偶奇で多数決＝穴の空いた AI メッシュにも強い）→ 距離変換 → 「まだ覆われていない最も深い点に最大の球」を繰り返す。体積の90%を覆うか `maxParts` 個で終了。小さすぎる部分（ヒレ・紐）は無視
   - `auto`: 中身の体積 ÷ 凸包の体積 ≥ 0.8 なら hull、未満なら spheres
   - `manual`: 既存の collider.json を手で直したものとしてそのまま使う
5. **プレビュー** `preview.png` と **検査**（下記）

### 4.1 ぬいぐるみの生成 `pnpm prize:sdf <sdf.json> <out.glb>`

球・楕円体・カプセル・丸い円錐を「なめらかな和」でつなぎ、縫い目のない曲面の GLB を作る（`tools/sdf-model.mjs`）。
3D生成AIが無くても、LLM に形の JSON を書かせるだけで、プリミティブの組み合わせより自然なぬいぐるみが作れる。
例は `prizes/shiba/sdf.json` ほか（形の JSON は景品フォルダに残しておくと作り直せる）。

```sh
pnpm prize:sdf prizes/shiba/sdf.json /tmp/shiba.glb
pnpm prize:add /tmp/shiba.glb --id shiba --name しばいぬ --size 0.3 --license CC0-1.0
```

| 形 | 書き方 |
| --- | --- |
| 楕円体 | `{"shape":"ellipsoid","at":[x,y,z],"r":[rx,ry,rz],"rot":[ax,ay,az]}` |
| 球 | `{"shape":"sphere","at":[x,y,z],"r":0.05}` |
| カプセル | `{"shape":"capsule","a":[x,y,z],"b":[x,y,z],"r":0.02}`（腕・足・しっぽ） |
| 丸い円錐 | `{"shape":"cone","at":[x,y,z],"r":0.03,"h":0.06,"r2":0.008}`（とがった耳・くちばし。+y 向き、rot で傾ける） |

- 共通: `"color":"#rrggbb"`、`"k"`: 前の形とつなぐなめらかさ [m]（胴と頭なら 0.03〜0.04、目・鼻は 0 でくっきり）
- 全体: `"res"`（格子の細かさ、既定 112）、`"sheen"`（布の毛羽の光の色）、`"blur"`（色の境目のぼかし [m]）
- 座標は Y が上・+Z が正面。大きさは prize:add の `--size` で揃うので、だいたいでよい

## 5. 検査 `pnpm prize:check [id …]`

- 形式: 必須項目・ライセンス・id とフォルダ名・形状名・パーツ数（当たり判定24個まで）・GLB サイズ
- 大きさ: 当たり判定の外接箱 ÷ 見た目の外接箱。0.4 未満か 1.3 超は NG、0.7 未満は注意（細い部分は掴めない）
- 落下テスト: 各台にその景品1個だけを置いて開店準備を回し、床を抜けない・取り出し口に落ちないこと（静止しないのは注意）
- 不正な景品は build 時に警告してスキップする（1個の不良で台全体が起動しなくなるのを防ぐ）

## 6. ランタイム

- `build.mjs` / `test/load-sim.mjs` が `PRIZE_PACK`（当たり判定と見た目の URL）を sim.js の前に埋め込む
- 台に並ぶ個数は変えず、補充のたびに既存の景品と `prizes/` の景品から**ランダムに選ぶ**（`CFG.prize.pick`）
- `prizes/` の景品は回転に減衰を掛け、質量に下限（外接立方体の15%ぶん）を設ける。薄い・細長い形が軽すぎて揺れ続けるのを防ぐ
- 描画: importmap で three の GLTFLoader を読み、`model` があれば非同期で読み込んで仮表示と差し替える
- 整備パネルの「当たり判定を表示」で、モデルと当たり判定のズレをその場で確認できる

## 7. 3Dモデルの入手方法（Web の情報を使う）

| 方法 | 例 | 向いている景品 |
| --- | --- | --- |
| 画像から3D生成 | 商品写真・自作イラスト → TRELLIS / Hunyuan3D（OSS、Hugging Face Spaces で試せる）、Meshy・Tripo・Rodin（商用） | ぬいぐるみ・フィギュアなど複雑な形 |
| テキストから3D生成 | 同上。`docs/prize-prompt.md` の依頼文を使う | 写真がないもの |
| 既存のフリー素材 | Khronos glTF Sample Assets（CC0 のもの）、Poly Pizza、Sketchfab（CC ライセンス） | 汎用的な物 |
| LLM がプリミティブで組む | 3章の A 形式 | 単純な形・とりあえず試す |

- 実在のキャラクター・ブランド品の写真や模型は著作権・商標の問題があるので使わない
- 生成AIサービスの出力の権利は利用規約による（無料プランは CC BY 等の条件付きのことがある）。`source.license` に正しく書く

## 8. 収録している景品

| id | 名前 | 入口 | 当たり判定 | 出どころ・ライセンス |
| --- | --- | --- | --- | --- |
| `shiba` `neko` `penguin` `kuma` | しばいぬ・ねこ・ペンギン・くま | C（sdf.json） | hull / spheres | Claude が生成（CC0） |
| `boombox` | ラジカセ | B | hull | Khronos glTF Sample Assets: BoomBox（Microsoft、CC0） |
| `toycar` | トイカー | B（`--exclude Fabric`） | hull | Khronos: ToyCar（Guido Odendahl, Eric Chadwick、CC0） |
| `bottle` | 水筒 | B | hull | Khronos: WaterBottle（Microsoft、CC0） |
| `teacup` | ティーカップ | B | hull | Khronos: DiffuseTransmissionTeacup（Polyhaven.com, Eric Chadwick、CC0） |
| `fox` | きつね | B | spheres | Khronos: Fox（Model: PixelMannen CC0 / Rigging: tomkranis CC-BY 4.0 / glTF 変換: @AsoboStudio, @scurest CC-BY 4.0） |
| `avocado` | アボカド | B | hull | Khronos: Avocado（Microsoft、CC0） |
| `barramundi` | バラマンディ | B | spheres | Khronos: BarramundiFish（Microsoft、CC0） |

Khronos のサンプルのうち、ロゴ（Khronos・3D Commerce・DGG の商標）が描かれているもの（腕時計・サングラス）は使わない。

## 9. 今後の候補

- より精密な凸分解（CoACD を Python で呼ぶ `--collider coacd`）
- GitHub Actions で PR ごとに `pnpm prize:check`
