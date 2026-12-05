# UFOキャッチャー物理ラボ

▶ **遊ぶ: https://k-ohki.github.io/UFO/**

Rust 製の物理エンジン [Rapier](https://rapier.rs/)（WebAssembly 版）と [Three.js](https://threejs.org/) で動く、UFOキャッチャーのシミュレータです。
上級者がコードを読んで学べるように、層ごとに分けて解説コメントを付けています。

- 景品のメンダコは **軟体（SoftBody）**。指が沈み込み、くたっと潰れます
- アームは **2本**（左右に開く幅広アーム）が既定。整備パネルで **3本** に切り替え可能
- アームの強さは **ジョイントモーターの最大トルク [N·m]** そのもの
- 100円 / 1プレイ、予算 1,000円の財布とクレジット
- 開店前にシャッターの裏で景品を並べ、物理を進めて落ち着かせ、3Dモデルが付いてから開けるので、準備中の様子は見えません
- 景品の種類・配置・1個ごとの重さ（0.7〜1.4倍）は台を組むたびに、掴む力（0.75〜1.25倍）は1プレイごとにランダム。BIG台のメンダコは最低3匹
- 別の AI で作った景品（GLB の3Dモデル、または形状の JSON）を `prizes/` に追加でき、補充のたびにランダムで並びます
- 筐体右上の歯車（または `M` キー）で整備パネル: パラメータ調整・当たり判定表示・計測値・コード解説

## 遊び方

| 操作 | タッチ | キー |
| --- | --- | --- |
| 100円を入れる | 100円玉 / 投入口 | `C` |
| 横に移動（押している間だけ） | ① | `→` |
| 奥に移動（押している間だけ） | ② | `↑` |
| 視点を回す / ズーム | ドラッグ / ピンチ・ホイール | `A` `D` |

## ファイル構成

```
index.html        ビルド済みの単一ファイル（そのまま公開できる）
src/sim.js        §0〜§4 物理・ルール層（Three.js に依存しない）
src/template.html §5〜§8 描画・入力・UI・起動（/*SIM*/ に sim.js が入る）
build.mjs         template.html + 景品パック + sim.js → index.html
prizes/<id>/      追加景品（prize.json・model.glb・collider.json・preview.png）
tools/            景品の取り込み・検査ツール
docs/             景品パイプラインの仕様と、生成AIへの依頼文の雛形
test/             Node.js でのヘッドレステスト
```

### 層構造（依存は上から下への一方向だけ）

| 層 | 内容 |
| --- | --- |
| §0 CONFIG | 寸法・物理定数・衝突グループ・機種（`MACHINES` は CFG への差分データ） |
| §1 MATH | ベクトル / クォータニオン、決定論的乱数 |
| §2 PHYSICS | 形状記述(Part)から剛体・コライダー・ジョイント・軟体を生成、開店前 settle |
| §3a WALLET | 財布 → クレジット → プレイのお金ルール |
| §3 CLAW FSM | 状態表 `{enter, update}` によるクレーン制御 |
| §4 LOOP | 固定タイムステップ（1/120 秒）と描画補間 |
| §5 VIEW | Three.js 描画、オービットカメラ、軟体のケージ変形、InstancedMesh |
| §5a CABINET | 看板・柱・操作台・陳列棚など物理を持たない外装 |
| §6〜§8 | 入力の正規化、DOM 配線、起動と機種切替 |

## 開発

```sh
pnpm install
pnpm build          # src/ を編集したら index.html を作り直す
pnpm serve          # http://localhost:3000 で確認
pnpm test           # 待機中に景品が眠るか + 把持テスト
pnpm test:grab big 12 12 0.5 3 # 機種・試行数・掴む力・保持率・アーム本数を指定
```

## 景品を追加する

別の AI で作った景品を1コマンドで取り込めます。詳細は [docs/prize-pipeline.md](docs/prize-pipeline.md)、生成AIへの依頼文は [docs/prize-prompt.md](docs/prize-prompt.md)。

```sh
pnpm prize:add ~/Downloads/shiba.glb --id shiba --name しばいぬ --size 0.26 --license CC0-1.0
pnpm prize:check                    # 形式・大きさ・落下テスト
pnpm build
ONLY=shiba pnpm test:grab std 6     # その景品だけで把持テスト
```

- 3Dモデル（GLB）は向き・大きさを揃えて軽量化し、当たり判定（凸包 or 球の組み合わせ）を自動で作ります
- 3Dモデルなしで、LLM に形状の組み合わせ（`prize.json` の `parts`）を書かせるだけでも追加できます
- ぬいぐるみは形の JSON から曲面の3Dモデルを生成できます（`pnpm prize:sdf`）
- 追加した景品は両方の台の候補に入り、補充のたびにランダムで選ばれます（並ぶ個数は変わりません）

ライブラリは CDN（jsdelivr）から読み込むため、`index.html` は依存なしで動きます。
`node_modules` はテストと景品の取り込みツールにだけ使います。
3Dモデルは `prizes/` から実行時に読むので、確認は `pnpm serve` で（`index.html` を直接開くと当たり判定の形で表示されます）。

## クレジット

景品の3Dモデルの出どころとライセンスは各 `prizes/<id>/prize.json` の `source` と [docs/prize-pipeline.md](docs/prize-pipeline.md) §8 にあります。
CC-BY 4.0 の素材: きつね（Fox — Rigging & Animation: tomkranis / glTF conversion: @AsoboStudio, @scurest、[Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets)）。
