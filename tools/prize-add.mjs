// 景品の取り込み: GLB/glTF → prizes/<id>/{model.glb, collider.json, prize.json, preview.png}
//
//   pnpm prize:add <model.glb | フォルダ> [--id shiba] [--name しばいぬ] [--size 0.26] [--license CC0-1.0]
//        [--generator Meshy] [--prompt "..."] [--url https://...] [--up=+y] [--front=-z]（- で始まる値は = で繋ぐ）
//        [--collider auto|spheres|hull] [--max-parts 12] [--tris 8000] [--texture 1024]
//        [--color #rrggbb] [--machines std,big] [--upright true|false] [--density-scale 1]
//        [--exclude Fabric]   ← 名前（正規表現）に合うノード/メッシュを捨てる（下敷きの布・台座など）
//
//   フォルダを渡すと、中の *.glb（または *.gltf）と prize.json（生成AIに一緒に書かせたもの）を読む。
//   コマンドの引数 > 入力の prize.json > 既存の prizes/<id>/prize.json > 既定値 の順で優先。
//
// 処理: 軸を揃える(Y-up/+Z正面) → 最長辺を size に → 中心を原点へ → 軽量化（頂点の統合・三角形削減・
//       テクスチャ縮小 WebP 化）→ 当たり判定を自動生成 → プレビュー画像 → 検査（tools/prize-check.mjs）
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, simplify, prune, textureCompress, flatten, join, cloneDocument } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { buildCollider, partsBounds } from './collider.mjs';
import { ID_RE, PRIZES_DIR } from './prize-pack.mjs';
import { renderPreview } from './preview.mjs';
import { checkPrize } from './prize-check.mjs';

const { values: a, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(
  ['id', 'name', 'size', 'license', 'generator', 'prompt', 'url', 'up', 'front', 'collider', 'max-parts', 'tris', 'texture', 'color', 'machines', 'upright', 'density-scale', 'exclude']
    .map((k) => [k, { type: 'string' }])) });
const die = (msg) => { console.error('✗ ' + msg); process.exit(1); };
if (!positionals[0]) die('使い方: pnpm prize:add <model.glb | フォルダ> --id <id> --license <SPDX>（詳しくは docs/prize-pipeline.md）');

// ── 入力の解決 ───────────────────────────────────────────────────
let input = path.resolve(positionals[0]), given = {};
if (fs.statSync(input).isDirectory()) {
  const dir = input, files = fs.readdirSync(dir);
  if (files.includes('prize.json')) given = JSON.parse(fs.readFileSync(path.join(dir, 'prize.json'), 'utf8'));
  const m = files.find((f) => /\.glb$/i.test(f)) ?? files.find((f) => /\.gltf$/i.test(f));
  if (!m) die(`${dir} に .glb / .gltf がありません`);
  input = path.join(dir, m);
}
const id = a.id ?? given.id ?? path.basename(input).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
if (!ID_RE.test(id)) die(`id "${id}" は英小文字・数字・- だけにしてください（--id で指定）`);
const outDir = new URL(id + '/', PRIZES_DIR);
const prev = fs.existsSync(new URL('prize.json', outDir)) ? JSON.parse(fs.readFileSync(new URL('prize.json', outDir), 'utf8')) : {};
const pick = (k, cli, conv = (v) => v) => (cli != null ? conv(cli) : given[k] ?? prev[k]);
const bool = (v) => v === 'true';
const m = {
  id, name: pick('name', a.name) ?? id,
  size: pick('size', a.size, Number) ?? 0.25,
  color: pick('color', a.color),
  densityScale: pick('densityScale', a['density-scale'], Number),
  upright: pick('upright', a.upright, bool) ?? true,
  machines: pick('machines', a.machines, (v) => v.split(',')),
  exclude: pick('exclude', a.exclude),
  model: 'model.glb',
  up: pick('up', a.up) ?? '+y', front: pick('front', a.front) ?? '+z',
  collider: { mode: a.collider ?? given.collider?.mode ?? prev.collider?.mode ?? 'auto',
    maxParts: Number(a['max-parts'] ?? given.collider?.maxParts ?? prev.collider?.maxParts ?? 12) },
  source: {
    ...prev.source, ...given.source,
    ...(a.generator && { generator: a.generator }), ...(a.prompt && { prompt: a.prompt }),
    ...(a.url && { url: a.url }), ...(a.license && { license: a.license }), file: path.basename(input),
  },
};
if (!m.source.license) die('ライセンスが不明です。--license CC0-1.0 のように SPDX 表記で指定してください（自作・AI生成で権利が自分にあるなら CC0-1.0 など）');
const maxTris = Number(a.tris ?? 8000), texSize = Number(a.texture ?? 1024);

// ── 軸合わせの回転行列: 元の上(up)→+Y、元の正面(front)→+Z ─────────────
const axis = (s) => {
  const mm = /^([+-])([xyz])$/.exec(s); if (!mm) die(`軸 "${s}" は +x / -y のように書いてください`);
  const v = [0, 0, 0]; v['xyz'.indexOf(mm[2])] = mm[1] === '-' ? -1 : 1; return v;
};
const U = axis(m.up), F = axis(m.front);
if (U.some((x, i) => x && F[i])) die('up と front が同じ軸です');
const Rt = [U[1] * F[2] - U[2] * F[1], U[2] * F[0] - U[0] * F[2], U[0] * F[1] - U[1] * F[0]]; // 右 = up × front
const ROT = [Rt, U, F];                       // 行ベクトル = 元座標で見た新しい x, y, z 軸
const rot = (p) => ROT.map((r) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);

// ── 読み込みと軽量化 ─────────────────────────────────────────────
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(input);
const root = doc.getRoot();
for (const an of root.listAnimations()) an.dispose();       // 景品は静止物。アニメ・スキンは使わない
for (const sk of root.listSkins()) sk.dispose();
const exclude = a.exclude ?? given.exclude ?? prev.exclude;
if (exclude) {
  const re = new RegExp(exclude, 'i');
  for (const n of root.listNodes()) if (re.test(n.getName()) || (n.getMesh() && re.test(n.getMesh().getName()))) { console.log(`  除外: ${n.getName()}`); n.dispose(); }
}
await doc.transform(prune(), dedup(), flatten(), join(), weld());
const countTris = () => root.listMeshes().reduce((s, me) => s + me.listPrimitives().reduce((t, p) => t + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0), 0);
const tris0 = countTris();
await MeshoptSimplifier.ready;
if (tris0 > maxTris) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: maxTris / tris0, error: 0.002, lockBorder: false }));
const tris1 = countTris();

// 景品の色（当たり判定だけで描くときの色）: ベースカラーのテクスチャの代表色、無ければ係数
if (!m.color) {
  const mat = root.listMaterials()[0], tex = mat?.getBaseColorTexture(), f = mat?.getBaseColorFactor() ?? [0.8, 0.8, 0.8, 1];
  let rgb = f.slice(0, 3).map((x) => Math.round(Math.pow(x, 1 / 2.2) * 255));
  if (tex?.getImage()) { const st = await sharp(Buffer.from(tex.getImage())).stats(); rgb = ['r', 'g', 'b'].map((k) => st.dominant[k]); }
  m.color = '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ── ワールド座標の頂点を集める（ノードの変換込み）→ 回転 → 外接箱 ─────────
function worldMesh() {
  const pos = [], idx = [];
  for (const scene of root.listScenes()) scene.traverse((node) => {
    const mesh = node.getMesh(); if (!mesh) return;
    const M = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue;     // TRIANGLES のみ
      const P = prim.getAttribute('POSITION'), I = prim.getIndices(), base = pos.length / 3, el = [0, 0, 0];
      for (let i = 0; i < P.getCount(); i++) {
        P.getElement(i, el);
        const w = [0, 1, 2].map((r) => M[r] * el[0] + M[4 + r] * el[1] + M[8 + r] * el[2] + M[12 + r]); // 列優先
        pos.push(...rot(w));
      }
      const n = I ? I.getCount() : P.getCount();
      for (let i = 0; i < n; i++) idx.push(base + (I ? I.getScalar(i) : i));
    }
  });
  return { pos, idx };
}
const raw = worldMesh();
if (!raw.idx.length) die('三角形メッシュが見つかりません');
const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < raw.pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], raw.pos[i + k]); mx[k] = Math.max(mx[k], raw.pos[i + k]); }
const ctr = mn.map((v, k) => (v + mx[k]) / 2), S = m.size / Math.max(...mx.map((v, k) => v - mn[k]));
const pos = raw.pos.map((v, i) => (v - ctr[i % 3]) * S);       // 正規化済み（中心=原点、最長辺=size）

// 正規化を「新しいルートノードの変換」として GLB に書き込む（頂点は触らない＝劣化なし）
//   matrix = Scale(S) · Rotation(ROT) · Translate(-ctr_元座標)。glTF は列優先
//   ctr は回転後の座標なので、平行移動は -S·ctr でよい
{
  const Mx = [ROT[0][0] * S, ROT[1][0] * S, ROT[2][0] * S, 0, ROT[0][1] * S, ROT[1][1] * S, ROT[2][1] * S, 0, ROT[0][2] * S, ROT[1][2] * S, ROT[2][2] * S, 0, 0, 0, 0, 1];
  const t = ctr.map((v) => -v * S); Mx[12] = t[0]; Mx[13] = t[1]; Mx[14] = t[2];
  for (const scene of root.listScenes()) {
    const wrap = doc.createNode('prize-normalize').setMatrix(Mx);
    for (const ch of scene.listChildren()) { scene.removeChild(ch); wrap.addChild(ch); }
    scene.addChild(wrap);
  }
}

// テクスチャ: 最大 texSize px の WebP。1MB を超えたら半分にしてやり直す
fs.mkdirSync(outDir, { recursive: true });
const outGlb = new URL('model.glb', outDir);
let bytes;
for (let s = texSize; ; s >>= 1) {
  const d = cloneDocument(doc);
  await d.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [s, s], quality: 85 }), prune());
  bytes = await io.writeBinary(d);
  if (bytes.byteLength <= 1e6 || s <= 128) { console.log(`  テクスチャ ${s}px`); break; }
}
fs.writeFileSync(outGlb, bytes);

// ── 当たり判定（manual なら既存の collider.json の parts をそのまま使う）────────
const colFile = new URL('collider.json', outDir);
const col = m.collider.mode === 'manual' && fs.existsSync(colFile)
  ? { ...JSON.parse(fs.readFileSync(colFile, 'utf8')), mode: 'manual' }
  : buildCollider(pos, raw.idx, m.collider);
const modelBounds = { min: [0, 1, 2].map((k) => +(Math.min(...pos.filter((_, i) => i % 3 === k))).toFixed(4)), max: [0, 1, 2].map((k) => +(Math.max(...pos.filter((_, i) => i % 3 === k))).toFixed(4)) };
fs.writeFileSync(colFile, JSON.stringify({
  note: 'tools/prize-add.mjs が生成。手で直すときは prize.json の collider.mode を "manual" にすると上書きされない',
  mode: col.mode, stats: col.stats, bounds: { model: modelBounds, collider: partsBounds(col.parts) }, parts: col.parts,
}, null, 1));

// マニフェスト（読みやすい順に並べる。undefined は書かない）
const manifest = JSON.parse(JSON.stringify({ id: m.id, name: m.name, size: m.size, color: m.color, densityScale: m.densityScale, upright: m.upright,
  machines: m.machines, exclude: m.exclude, model: m.model, up: m.up, front: m.front, collider: m.collider, source: m.source }));
fs.writeFileSync(new URL('prize.json', outDir), JSON.stringify(manifest, null, 2) + '\n');

await renderPreview({ pos, idx: raw.idx, parts: col.parts, out: new URL('preview.png', outDir), color: m.color });
console.log(`✓ prizes/${id}/  三角形 ${tris0}→${tris1}  GLB ${(bytes.byteLength / 1e6).toFixed(2)}MB  当たり判定 ${col.mode}`, col.stats);
const ok = await checkPrize(id);
process.exit(ok ? 0 : 1);
