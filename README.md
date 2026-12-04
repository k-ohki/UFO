# UFOキャッチャー物理ラボ

Rust 製の物理エンジン [Rapier](https://rapier.rs/)（WebAssembly 版）と [Three.js](https://threejs.org/) で動く、UFOキャッチャーのシミュレータです。
上級者がコードを読んで学べるように、層ごとに分けて解説コメントを付けています。

- 景品のメンダコは **軟体（SoftBody）**。指が沈み込み、くたっと潰れます
- アームの強さは **ジョイントモーターの最大トルク [N·m]** そのもの
- 100円 / 1プレイ、予算 1,000円の財布とクレジット
- 開店前に裏で物理を進めて落ち着かせるので、景品が落ちる様子は見えません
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
build.mjs         template.html + sim.js → index.html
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
pnpm test:grab big 12 12 0.5   # 機種・試行数・掴む力・保持率を指定
```

ライブラリは CDN（jsdelivr）から読み込むため、`index.html` は依存なしで動きます。
`node_modules` はテスト（Node.js で sim.js を動かす）にだけ使います。

## 公開

`index.html` 1枚で完結しているので、GitHub Pages（Settings → Pages → Branch: `main` / root）でそのまま公開できます。
