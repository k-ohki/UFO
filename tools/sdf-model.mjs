// ぬいぐるみの3Dモデル生成: 形の組み合わせ（JSON）→ 滑らかにつないだ曲面の GLB
//
//   node tools/sdf-model.mjs prizes/shiba/sdf.json /tmp/shiba.glb
//   → pnpm prize:add /tmp/shiba.glb --id shiba ...
//
// 球・楕円体・カプセルを「符号付き距離関数(SDF)」で表し、なめらかな和(smooth union)でつなぐと、
// 縫い目のないぬいぐるみらしい形になる。それを格子で標本化して Surface Nets で三角形メッシュにし、
// 頂点色（いちばん近い部品の色）と布っぽい質感(KHR_materials_sheen)を付けて GLB に書き出す。
// LLM でも書ける単純な JSON から、3D生成AIなしで曲面の景品が作れる。
//
// sdf.json:
//   { "res": 112,                          // 格子の細かさ（最長辺方向のマス数）
//     "sheen": "#ffffff",                  // 布の毛羽の光り方の色（省略で無し）
//     "parts": [                           // 上から順に足していく
//       { "shape": "ellipsoid", "at": [x,y,z], "r": [rx,ry,rz], "color": "#rrggbb", "k": 0.02, "rot": [rx,ry,rz] },
//       { "shape": "sphere",    "at": [x,y,z], "r": 0.05, ... },
//       { "shape": "capsule",   "a": [x,y,z], "b": [x,y,z], "r": 0.02, ... },
//       { "shape": "cone",      "at": [x,y,z], "h": 0.05, "r": 0.03, "r2": 0.006, "rot": [...] }  // 尖った耳など（丸い底の中心が at、+y に向かって細る）
//     ] }
//   k: 前までの形とつなぐときの「なめらかさ」[m]。0 なら継ぎ目が立つ（目・鼻など）
//   rot: オイラー角 [x,y,z] rad（XYZ 順）
import fs from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRMaterialsSheen } from '@gltf-transform/extensions';

const [specPath, outPath] = process.argv.slice(2);
if (!specPath || !outPath) { console.error('使い方: node tools/sdf-model.mjs <sdf.json> <out.glb>'); process.exit(1); }
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

// ── 小さなベクトル演算 ───────────────────────────────────────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const hex = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2)); // sRGB → 線形
// オイラー角 → 逆回転行列（点を部品のローカル座標へ戻す）
function invRot([ax = 0, ay = 0, az = 0] = []) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
  // R = Rz·Ry·Rx。逆行列は転置
  const R = [[cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx], [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx], [-sy, cy * sx, cy * cx]];
  return (p) => [R[0][0] * p[0] + R[1][0] * p[1] + R[2][0] * p[2], R[0][1] * p[0] + R[1][1] * p[1] + R[2][1] * p[2], R[0][2] * p[0] + R[1][2] * p[1] + R[2][2] * p[2]];
}

// ── 部品の距離関数 ───────────────────────────────────────────────
const parts = spec.parts.map((p) => {
  const ir = invRot(p.rot), col = hex(p.color ?? '#cccccc');
  let f;
  if (p.shape === 'sphere') f = (q) => len(sub(q, p.at)) - p.r;
  else if (p.shape === 'ellipsoid') f = (q) => {           // 楕円体の近似距離（勾配で正規化して歪みを抑える）
    const l = ir(sub(q, p.at)), r = p.r, k0 = len([l[0] / r[0], l[1] / r[1], l[2] / r[2]]), k1 = len([l[0] / r[0] ** 2, l[1] / r[1] ** 2, l[2] / r[2] ** 2]);
    return k1 === 0 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
  };
  else if (p.shape === 'capsule') f = (q) => {
    const pa = sub(q, p.a), ba = sub(p.b, p.a), h = Math.max(0, Math.min(1, dot(pa, ba) / dot(ba, ba)));
    return len(sub(pa, [ba[0] * h, ba[1] * h, ba[2] * h])) - p.r;
  };
  else if (p.shape === 'cone') f = (q) => {                 // 丸み付き円錐（底の球の中心 at、半径 r → 高さ h で先端の半径 r2）
    const l = ir(sub(q, p.at)), r1 = p.r, r2 = p.r2 ?? p.r * 0.2, H = p.h;
    const bb = (r1 - r2) / H, aa = Math.sqrt(1 - bb * bb), qx = Math.hypot(l[0], l[2]), qy = l[1];
    const kk = -bb * qx + aa * qy;
    if (kk < 0) return Math.hypot(qx, qy) - r1;
    if (kk > aa * H) return Math.hypot(qx, qy - H) - r2;
    return qx * aa + qy * bb - r1;
  };
  else throw new Error('未対応の形: ' + p.shape);
  return { f, col, k: p.k ?? 0, bbox: p };
});
// なめらかな和: k の範囲で2つの形を溶かしてつなぐ（polynomial smooth min）
const smin = (a, b, k) => { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - (h * h * k) / 4; };
const sdf = (q) => { let d = Infinity; for (const p of parts) d = smin(d, p.f(q), p.k); return d; };
// 色: 表面から最も近い部品。境目は blur [m] の幅でぼかす
const blur = spec.blur ?? 0.003;
function color(q) {
  let best = Infinity, c = [0.8, 0.8, 0.8];
  const ds = parts.map((p) => p.f(q));
  ds.forEach((d, i) => { if (d < best) { best = d; c = parts[i].col; } });
  // 最初の部品（土台）以外で k=0 のもの＝目・鼻などはくっきり。それ以外は距離の差で色をぼかして境目のギザギザを消す
  const sharp = (i) => i > 0 && parts[i].k === 0;
  if (ds.some((d, i) => sharp(i) && d === best)) return c;
  const w = parts.map((p, i) => (sharp(i) ? 0 : Math.exp(-(ds[i] - best) / blur)));
  const s = w.reduce((a, b) => a + b, 0) || 1;
  return [0, 1, 2].map((j) => parts.reduce((acc, p, i) => acc + p.col[j] * w[i], 0) / s);
}

// ── 範囲と格子 ───────────────────────────────────────────────────
const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
for (const p of spec.parts) {
  const ext = p.shape === 'capsule' ? [p.a, p.b].map((c) => [c, p.r]) : [[p.at, p.shape === 'ellipsoid' ? Math.max(...p.r) : p.shape === 'cone' ? p.h + p.r : p.r]];
  for (const [c, r] of ext) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], c[a] - r); hi[a] = Math.max(hi[a], c[a] + r); }
}
const res = spec.res ?? 112, h = Math.max(...hi.map((v, a) => v - lo[a])) / res;
const o = lo.map((v) => v - 2 * h), N = hi.map((v, a) => Math.ceil((v - lo[a]) / h) + 4);
const at = (x, y, z) => x + N[0] * (y + N[1] * z), P = (x, y, z) => [o[0] + x * h, o[1] + y * h, o[2] + z * h];
const D = new Float32Array(N[0] * N[1] * N[2]);
for (let z = 0; z < N[2]; z++) for (let y = 0; y < N[1]; y++) for (let x = 0; x < N[0]; x++) D[at(x, y, z)] = sdf(P(x, y, z));

// ── Surface Nets: 符号が変わるセルに1頂点（辺の交点の平均）、符号が変わる辺ごとに四角形 ──
const vid = new Int32Array(N[0] * N[1] * N[2]).fill(-1), pos = [], idx = [];
const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
for (let z = 0; z < N[2] - 1; z++) for (let y = 0; y < N[1] - 1; y++) for (let x = 0; x < N[0] - 1; x++) {
  const v = C.map(([a, b, c]) => D[at(x + a, y + b, z + c)]);
  if (v.every((d) => d > 0) || v.every((d) => d <= 0)) continue;
  const acc = [0, 0, 0]; let n = 0;
  for (const [i, j] of E) {
    if ((v[i] > 0) === (v[j] > 0)) continue;
    const t = v[i] / (v[i] - v[j]);
    for (let a = 0; a < 3; a++) acc[a] += C[i][a] + t * (C[j][a] - C[i][a]);
    n++;
  }
  vid[at(x, y, z)] = pos.length / 3;
  pos.push(o[0] + (x + acc[0] / n) * h, o[1] + (y + acc[1] / n) * h, o[2] + (z + acc[2] / n) * h);
}
for (let z = 1; z < N[2] - 1; z++) for (let y = 1; y < N[1] - 1; y++) for (let x = 1; x < N[0] - 1; x++) {
  const inside = D[at(x, y, z)] <= 0;
  // x, y, z 方向の辺それぞれについて、その辺を囲む4セルの頂点で四角形を張る
  for (const [ax, c1, c2] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]]]) {
    if ((D[at(x + ax[0], y + ax[1], z + ax[2])] <= 0) === inside) continue;
    const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([s, t]) => vid[at(x - s * c1[0] - t * c2[0], y - s * c1[1] - t * c2[1], z - s * c1[2] - t * c2[2])]);
    if (q.some((i) => i < 0)) continue;
    const [a, b, c, d] = inside ? q : [q[0], q[3], q[2], q[1]];
    idx.push(a, b, c, a, c, d);
  }
}

// 法線（距離関数の勾配）と頂点色
const nor = [], col = [], e = h * 0.5;
for (let i = 0; i < pos.length; i += 3) {
  const q = [pos[i], pos[i + 1], pos[i + 2]];
  const g = [0, 1, 2].map((a) => { const p1 = [...q], p2 = [...q]; p1[a] += e; p2[a] -= e; return sdf(p1) - sdf(p2); });
  const l = len(g) || 1; nor.push(g[0] / l, g[1] / l, g[2] / l);
  col.push(...color(q), 1);
}
// 三角形の向きを法線に合わせる（Surface Nets の向きは軸ごとに揃っていないことがあるため）
for (let t = 0; t < idx.length; t += 3) {
  const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
  const fn = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
  const vn = [0, 1, 2].map((k) => nor[idx[t] * 3 + k] + nor[idx[t + 1] * 3 + k] + nor[idx[t + 2] * 3 + k]);
  if (dot(fn, vn) < 0) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
}

// ── GLB 書き出し ────────────────────────────────────────────────
const doc = new Document(), buf = doc.createBuffer();
const acc = (arr, type, T) => doc.createAccessor().setArray(new T(arr)).setType(type).setBuffer(buf);
const mat = doc.createMaterial('plush').setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.92).setMetallicFactor(0);
if (spec.sheen) {
  const ext = doc.createExtension(KHRMaterialsSheen);
  mat.setExtension('KHR_materials_sheen', ext.createSheen().setSheenColorFactor(hex(spec.sheen).map((v) => v * 0.35)).setSheenRoughnessFactor(0.7));
}
const prim = doc.createPrimitive().setMaterial(mat)
  .setAttribute('POSITION', acc(pos, 'VEC3', Float32Array)).setAttribute('NORMAL', acc(nor, 'VEC3', Float32Array))
  .setAttribute('COLOR_0', acc(col, 'VEC4', Float32Array)).setIndices(acc(idx, 'SCALAR', Uint32Array));
doc.createScene().addChild(doc.createNode(spec.name ?? 'plush').setMesh(doc.createMesh().addPrimitive(prim)));
await new NodeIO().registerExtensions([KHRMaterialsSheen]).write(outPath, doc);
console.log(`✓ ${outPath}  頂点 ${pos.length / 3}  三角形 ${idx.length / 3}  格子 ${N.join('×')}`);
