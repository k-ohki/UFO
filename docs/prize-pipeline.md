# 景品追加パイプライン 仕様（提案・未実装）

別の AI（3D生成AI・LLM）で作った景品を、**フォルダを1つ置いて1コマンド**でリポジトリに追加できるようにする。

## 1. 目標と方針

| 目標 | 方針 |
| --- | --- |
| 複雑な形状をそのまま使える | 見た目は **glTF 2.0 (.glb)** をそのまま描画する |
| 物理を軽く安定に保つ | 当たり判定は既存と同じ「単純形状の組み合わせ」に**自動変換**する（見た目≠当たり判定、§2 の deco の考え方の延長） |
| どの AI でも作れる | 入口を2段用意する（A: 形状プリミティブの JSON だけ / B: GLB メッシュ） |
| 既存の設計を壊さない | 物理層(sim.js)は Three.js にも GLB にも依存しない。Node のテストはそのまま動く |
| `index.html` 単体でも動く | GLB を読めない環境（file:// など）では当たり判定の形を色付きで描く（現状の見た目に戻るだけ） |

## 2. フォルダ構成

```
prizes/
  shiba/                 ← 景品1つ = フォルダ1つ。フォルダ名 = id（英小文字・数字・-）
    prize.json           ← マニフェスト（必須）
    model.glb            ← 見た目（B の場合のみ）。ツールが正規化・軽量化したもの
    collider.json        ← 当たり判定（ツールが生成。手書きで上書きしてもよい）
    source/              ← 元ファイル置き場（任意・.gitignore 推奨）
docs/prize-prompt.md     ← 生成AIに渡すプロンプト雛形
tools/prize-add.mjs      ← 取り込みツール
tools/prize-pack.mjs     ← prizes/ を読んで PRIZE_PACK を作る（build とテストで共用）
```

## 3. マニフェスト `prize.json`

```jsonc
{
  "id": "shiba",                 // フォルダ名と一致
  "name": "しばいぬ",              // 画面に出る名前（GET! の表示）
  "size": 0.26,                  // 最長辺 [m]。scale=1（標準台）のときの大きさ
  "color": "#d9a066",            // 当たり判定だけで描くときの色
  "density": 40,                 // 省略時は台の既定値
  "model": "model.glb",          // B のみ。省略なら A（プリミティブだけ）
  "up": "+y", "front": "+z",     // 元モデルの軸。ツールが Y-up / +Z 正面に揃える
  "collider": {
    "mode": "auto",              // auto | spheres | hull | manual
    "maxParts": 12               // 球の最大個数（物理コストの上限）
  },
  "lineup": ["std"],             // どの台に並べるか（省略時は「AIプライズ」台だけ）
  "source": {                    // 出どころの記録（必須）
    "generator": "TRELLIS / Meshy / Tripo / 手作業 など",
    "prompt": "生成に使ったプロンプトや参照画像の説明",
    "license": "CC0-1.0",        // 必須。SPDX 表記
    "url": "参照元URL（あれば）"
  }
}
```

A（プリミティブだけ）の場合は `model` を書かず、既存カタログと同じ形式で `parts` を直接書く:
`"parts": [["ball",[0.12],[0,0,0]], ["ball",[0.035],[0.06,0.24,0],{"deco":true,"color":"#1b1530"}]]`
→ LLM だけで作れる。形状は ball / capsule / cylinder / cuboid（物理）＋ cone / torus（deco）。

## 4. 取り込みツール `pnpm prize:add <model.glb|.gltf> --id shiba --name しばいぬ --size 0.26 --license CC0-1.0`

1. **読み込み**: `@gltf-transform/core` で GLB/glTF を読む（OBJ/FBX は対象外。生成AIはほぼ GLB を出力できる）
2. **正規化**: 軸を Y-up・+Z 正面に回転 → 最長辺を `size` に拡縮 → 原点を**バウンディングボックス中心**へ
3. **軽量化**: weld → dedup → simplify（meshoptimizer、目標 8,000 三角形）→ テクスチャ最大 1024px → 単一メッシュ・単一マテリアルに統合。目安 **1 景品 1MB 以下**
4. **当たり判定の生成**（`collider.json`）
   - `hull`: 頂点群をそのまま Rapier の `convexHull` に渡す（箱・ボトル・フィギュア箱向け。1形状で最軽量）
   - `spheres`: メッシュを 32³ 程度にボクセル化 → 距離変換 → 「内部で最も深い点に最大の球を置き、覆った部分を除く」を繰り返し、体積の 90% を覆うか `maxParts` に達したら終了（ぬいぐるみ・動物など凹んだ形向け）
   - `auto`: メッシュ体積 ÷ 凸包体積 ≥ 0.85 なら `hull`、それ未満なら `spheres`
   - `manual`: 生成しない（手書きの `parts` を使う）
5. **プレビュー**: 当たり判定を半透明で重ねた PNG を `prizes/<id>/preview.png` に出力（PR レビュー用）
6. **検証**（`pnpm prize:check` でも単独実行）
   - スキーマ・ライセンス必須項目、id 重複、ファイルサイズ
   - 当たり判定の外接箱が見た目の外接箱の ±15% 以内
   - **落下テスト**: 標準台に1個落として settle → 床を抜けない・8秒以内に眠る
   - **把持テスト**（任意）: `pnpm test:grab pack 8` で持ち上げ率を表示

## 5. ランタイムの変更

- `tools/prize-pack.mjs` が `prizes/*/prize.json + collider.json` をまとめて `PRIZE_PACK`（JSON）にする。
  `build.mjs` は sim.js の前に `const PRIZE_PACK = [...]` を埋め込み、`test/load-sim.mjs` も同じ関数を使う
- **sim.js**: `CATALOG` の末尾に `PRIZE_PACK` を追加。物理は当たり判定のパーツだけを使う（GLB は読まない）。
  `hull` 形状を `colliderDesc` に追加（`R.ColliderDesc.convexHull(points)`）
- **機種**: `lineup` に台の id がある景品をその台に自動で並べる（台の `prizeScale` 倍）。さらに全景品を並べる「AIプライズ」台を追加
- **template.html**: importmap で three の GLTFLoader を CDN から読み込む。景品に `model` があれば非同期で読み込み、読めたら当たり判定の仮表示と差し替え。読めなければ仮表示のまま
- 整備パネルの「当たり判定を表示」で、モデルと当たり判定のズレを確認できる（既存機能）

## 6. 3Dモデルの入手方法（Web の情報を使う）

| 方法 | 例 | 向いている景品 |
| --- | --- | --- |
| 画像から3D生成 | 商品写真・自作イラスト → TRELLIS / Hunyuan3D（OSS、Hugging Face で試せる）、Meshy・Tripo・Rodin（商用） | ぬいぐるみ・フィギュアなど複雑な形 |
| テキストから3D生成 | 「丸っこい柴犬のぬいぐるみ、ローポリ、単色に近い」 | 写真がないもの |
| 既存のフリー素材 | Poly Pizza、Sketchfab（CC ライセンスのもの）、Objaverse | 汎用的な物（箱・ボトル） |
| LLM がプリミティブで組む | 3章の A 形式 | 単純な形・とりあえず試す |

注意: 実在キャラクター・ブランド品の写真や模型は著作権・商標の問題があるので使わない。`source.license` が無いものは取り込みツールが拒否する。

## 7. 生成AIへの依頼テンプレート（`docs/prize-prompt.md`）

> UFOキャッチャーの景品の3Dモデルを1つ作ってください。
> 形式: GLB（glTF 2.0 バイナリ）／単一オブジェクト、地面・台座・背景なし／Y軸が上、正面が +Z
> 大きさ: 最長辺 約 26cm 相当／三角形 2万以下、テクスチャ 1024px 以下、PBR
> 形: 中身の詰まった閉じた形（薄い布や細い紐は太めに）。掴める凹凸があるとよい
> 併せて prize.json（3章の形式）を、name・size・color・license・prompt を埋めて出力してください。

## 8. 段階的な実装計画

1. **Step 1**: マニフェスト A 形式（プリミティブのみ）＋ PRIZE_PACK ＋ AIプライズ台 ＋ `prize:check`
2. **Step 2**: GLB 描画（importmap・GLTFLoader・仮表示との差し替え）＋ `hull`
3. **Step 3**: `prize:add` の正規化・軽量化・`spheres` 自動生成・プレビュー PNG
4. **Step 4**（任意）: より精密な凸分解（CoACD を Python で呼ぶオプション）、GitHub Actions で PR ごとに `prize:check`

## 9. 決めてほしいこと

- GLB をリポジトリに直接置く（1MB 以下に制限）か、Git LFS を使うか
- AIプライズ台を新設するか、既存のスタンダード台に混ぜるだけにするか
- 取り込みツールの依存（@gltf-transform・meshoptimizer、テクスチャ縮小に sharp）を devDependencies に追加してよいか
