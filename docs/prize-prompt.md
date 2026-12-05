# 生成AIへの依頼文の雛形

`<…>` を埋めて、3D生成AI（Meshy / Tripo / Rodin / TRELLIS / Hunyuan3D など）や LLM に渡す。
出てきたファイルを1つのフォルダに入れて `pnpm prize:add <フォルダ>` で取り込む。

## B: 3Dモデル（GLB）を作ってもらう

画像から作る場合は、参照画像（商品写真・自作イラスト）を一緒に渡す。

```
UFOキャッチャーの景品の3Dモデルを1つ作ってください。

対象: <例: 丸っこい柴犬のぬいぐるみ。座った姿勢、短い足、ふわふわの質感>
形式: GLB（glTF 2.0 バイナリ）。単一のオブジェクト。地面・台座・背景・影は含めない
向き: Y軸が上、正面（顔）が +Z
大きさ: 最長辺 約 <26> cm 相当
品質: 三角形 2万以下、テクスチャ 1024px 以下、PBR マテリアル
形: 中身の詰まった閉じた形（穴や裏返った面がない）。薄い布・細い紐・ひげは太めに作るか省く。
    アームで掴めるよう、くびれや出っ張りがあるとよい
```

テキスト欄が短いサービスでは1行に縮める:
`chubby shiba inu plush toy, sitting, single object, no base, front facing +Z, low poly, PBR`

## 一緒に書いてもらう prize.json（LLM に頼む）

```
上の景品について、次の形式の prize.json を書いてください。値は推測でよい。

{
  "id": "<英小文字・数字・- のみ>",
  "name": "<日本語の短い名前>",
  "size": <最長辺 [m]、0.15〜0.35 程度>,
  "upright": <立てて置くなら true、転がしておくなら false>,
  "up": "+y", "front": "+z",
  "collider": { "mode": "<ぬいぐるみ・動物など凹んだ形は spheres、箱・ボトル・果物など凸な形は hull>" },
  "source": { "generator": "<使ったサービスとモデル名>", "prompt": "<使った依頼文>", "license": "<SPDX。自分に権利があり自由に使わせるなら CC0-1.0>" }
}
```

## A: 3Dモデルなしで、形状の組み合わせだけ作ってもらう（LLM のみで可）

```
UFOキャッチャーの景品「<例: ひつじのぬいぐるみ>」を、単純な形の組み合わせで JSON にしてください。
下の prize.json の形式で、parts に形状を並べます。

- 座標: 景品の中心が原点、Y が上、+Z が正面。単位 m。最長辺は約 0.3
- 当たり判定の形（6〜12個）: ["ball",[半径],[x,y,z]] / ["capsule",[半長,半径],[x,y,z]] /
  ["cylinder",[半高,半径],[x,y,z]] / ["cuboid",[半幅,半高,半奥],[x,y,z]]
- 見た目だけの飾り（目・鼻・模様）: 末尾に {"deco": true, "color": "#rrggbb"} を付ける。cone [高さ,半径] / torus [半径,太さ] も使える
- 傾けるときは {"rot": {"x":…, "y":…, "z":…, "w":…}}（クォータニオン）
- 例は docs/prize-pipeline.md §3

{ "id": "…", "name": "…", "size": 0.3, "color": "#…", "upright": true, "parts": [ … ],
  "source": { "generator": "<LLM 名>", "prompt": "<この依頼文>", "license": "CC0-1.0" } }
```

A の場合は `prizes/<id>/prize.json` に置くだけでよい（`pnpm prize:check <id>` で確認）。

## C: ぬいぐるみの形を JSON で作ってもらう（LLM のみで可。曲面になる）

```
UFOキャッチャーのぬいぐるみ「<例: うさぎ。座った姿勢、長い耳、丸いしっぽ>」の形を、下の sdf.json の形式で書いてください。
楕円体・球・カプセル・丸い円錐を、なめらかにつないで1つの曲面にします（docs/prize-pipeline.md §4.1）。

- 座標: Y が上、+Z が正面。単位 m。高さ約 0.3
- 胴・頭など大きな部分を先に、目・鼻・模様を後に。大きな部分は "k": 0.02〜0.04、目・鼻は "k": 0
- 目・鼻は、頭の表面から半分くらい出るように置く
- 例は prizes/shiba/sdf.json

{ "res": 112, "sheen": "#ffffff", "parts": [ … ] }
```

`pnpm prize:sdf sdf.json /tmp/x.glb` → `pnpm prize:add /tmp/x.glb --id … --license CC0-1.0`。
