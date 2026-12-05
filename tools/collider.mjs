// メッシュ（頂点・三角形）→ 物理用の単純形状。景品の当たり判定を自動で作る。
//   hull   : 凸包1つ（箱・ボトルなど凸に近い形）
//   spheres: ボクセル化 → 距離変換 → 大きい球から貪欲に詰める（ぬいぐるみ・動物など凹んだ形）
//   auto   : 「中身の体積 ÷ 凸包の体積」が大きければ hull、小さければ spheres
// 凸包は three の ConvexHull（数学部分だけ。描画は使わない）。Rapier には依存しない。
import { Vector3 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
// 点群 → 凸包の面（三角形のインデックス配列の配列）
const quickhull = (pts) => {
  const vs = pts.map((p) => new Vector3(...p)), at = new Map(vs.map((v, i) => [v, i]));
  return new ConvexHull().setFromPoints(vs).faces.map((f) => {
    const out = []; let e = f.edge;
    do { out.push(at.get(e.head().point)); e = e.next; } while (e !== f.edge);
    return out;
  });
};

const r4 = (v) => Math.round(v * 1e4) / 1e4;

// ── 凸包 ─────────────────────────────────────────────────────────
// 頂点が多いと Rapier の計算も JSON も重いので、多すぎるときは全方向(正二十面体を細分した方向)の「最も遠い点」だけ残す
function directions(level = 2) {
  const t = (1 + Math.sqrt(5)) / 2;
  let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let l = 0; l < level; l++) {
    const cache = new Map(), mid = (a, b) => {
      const k = a < b ? a + '_' + b : b + '_' + a;
      if (!cache.has(k)) { v.push(v[a].map((x, i) => (x + v[b][i]) / 2)); cache.set(k, v.length - 1); }
      return cache.get(k);
    };
    f = f.flatMap(([a, b, c]) => { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
  }
  return v.map((d) => { const n = Math.hypot(...d); return d.map((x) => x / n); });
}
export function convexHull(pos, maxPts = 256) {
  // 同じ座標の頂点（UV の継ぎ目で複製されたもの）は凸包計算を壊すので先にまとめる
  const uniq = new Map();
  for (let i = 0; i < pos.length; i += 3) uniq.set(pos.slice(i, i + 3).map((v) => v.toFixed(6)).join(), [pos[i], pos[i + 1], pos[i + 2]]);
  let pts = [...uniq.values()], faces = quickhull(pts);
  const used = [...new Set(faces.flat())];
  if (used.length > maxPts) {             // 凸包の頂点のうち、162方向それぞれで最も遠い点だけ残して作り直す
    const keep = new Set();
    for (const d of directions(2)) {
      let best = used[0], bd = -Infinity;
      for (const i of used) { const s = pts[i][0] * d[0] + pts[i][1] * d[1] + pts[i][2] * d[2]; if (s > bd) { bd = s; best = i; } }
      keep.add(best);
    }
    pts = [...keep].map((i) => pts[i]); faces = quickhull(pts);
  }
  const map = new Map(), outP = [], idx = [];
  for (const f of faces) for (let j = 1; j < f.length - 1; j++) for (const i of [f[0], f[j], f[j + 1]]) {
    if (!map.has(i)) { map.set(i, outP.length / 3); outP.push(...pts[i]); }
    idx.push(map.get(i));
  }
  return { points: outP, idx };
}
export function hullVolume({ points: p, idx }) {
  let s = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    s += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return Math.abs(s) / 6;
}

// ── ボクセル化 ───────────────────────────────────────────────────
// 3軸それぞれの方向にレイを通し、交差回数の偶奇で内外を決めて多数決。
// AI 生成メッシュは穴が空いていることが多く、1方向の偶奇だけでは縞模様に壊れるため。
export function voxelize(pos, idx, res = 40) {
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pos[i + a]); mx[a] = Math.max(mx[a], pos[i + a]); }
  const h = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / res;
  const o = mn.map((m) => m - h), N = mn.map((m, a) => Math.ceil((mx[a] - m) / h) + 2);  // 外周に1マス余白
  const at = (x, y, z) => x + N[0] * (y + N[1] * z), total = N[0] * N[1] * N[2];
  const votes = new Uint8Array(total), valid = new Uint8Array(total);
  for (let ax = 0; ax < 3; ax++) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3, hits = new Map();
    const eps = h * 1.37e-4;                         // 頂点・辺ちょうどを避ける小さなずらし
    for (let t = 0; t < idx.length; t += 3) {
      const P = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
      const pu = P.map((i) => pos[i + u]), pv = P.map((i) => pos[i + v]), pa = P.map((i) => pos[i + ax]);
      const iu0 = Math.max(0, Math.floor((Math.min(...pu) - o[u]) / h - 0.5)), iu1 = Math.min(N[u] - 1, Math.ceil((Math.max(...pu) - o[u]) / h - 0.5));
      const iv0 = Math.max(0, Math.floor((Math.min(...pv) - o[v]) / h - 0.5)), iv1 = Math.min(N[v] - 1, Math.ceil((Math.max(...pv) - o[v]) / h - 0.5));
      const d = (pu[1] - pu[0]) * (pv[2] - pv[0]) - (pu[2] - pu[0]) * (pv[1] - pv[0]);
      if (Math.abs(d) < 1e-14) continue;
      for (let iu = iu0; iu <= iu1; iu++) for (let iv = iv0; iv <= iv1; iv++) {
        const cu = o[u] + (iu + 0.5) * h + eps, cv = o[v] + (iv + 0.5) * h + eps * 0.618;
        const w1 = ((cu - pu[0]) * (pv[2] - pv[0]) - (pu[2] - pu[0]) * (cv - pv[0])) / d;
        const w2 = ((pu[1] - pu[0]) * (cv - pv[0]) - (cu - pu[0]) * (pv[1] - pv[0])) / d;
        if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
        const k = iu + N[u] * iv;
        (hits.get(k) ?? hits.set(k, []).get(k)).push(pa[0] + w1 * (pa[1] - pa[0]) + w2 * (pa[2] - pa[0]));
      }
    }
    for (let iu = 0; iu < N[u]; iu++) for (let iv = 0; iv < N[v]; iv++) {
      const hs = (hits.get(iu + N[u] * iv) ?? []).sort((a, b) => a - b);
      if (hs.length % 2) continue;                   // 奇数回 = 穴を通った。このレイは投票しない
      for (let ia = 0; ia < N[ax]; ia++) {
        const c = o[ax] + (ia + 0.5) * h; let inside = false;
        for (let j = 0; j < hs.length; j += 2) if (c > hs[j] && c < hs[j + 1]) { inside = true; break; }
        const g = [0, 0, 0]; g[ax] = ia; g[u] = iu; g[v] = iv;
        const id = at(g[0], g[1], g[2]); valid[id]++; votes[id] += inside;
      }
    }
  }
  const inside = new Uint8Array(total);
  for (let i = 0; i < total; i++) inside[i] = valid[i] && votes[i] * 2 > valid[i] ? 1 : 0;
  return { inside, N, h, o, at };
}

// ── 球を詰める ───────────────────────────────────────────────────
export function fitSpheres(vox, { maxParts = 12, coverage = 0.9 } = {}) {
  const { inside, N, h, o, at } = vox, cells = [], surf = [];
  for (let z = 0; z < N[2]; z++) for (let y = 0; y < N[1]; y++) for (let x = 0; x < N[0]; x++) {
    if (inside[at(x, y, z)]) { cells.push([x, y, z]); continue; }
    // 内部に接する外側マス = 表面
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const X = x + dx, Y = y + dy, Z = z + dz;
      if (X >= 0 && Y >= 0 && Z >= 0 && X < N[0] && Y < N[1] && Z < N[2] && inside[at(X, Y, Z)]) { surf.push([x, y, z]); break; }
    }
  }
  if (!cells.length) return { spheres: [], covered: 0, cells: 0 };
  // 距離変換: 内部マスから最も近い表面マスまで（総当たり。40³ 程度なら1秒以内）
  const dist = cells.map(([x, y, z]) => { let m = Infinity; for (const [a, b, c] of surf) { const d = (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2; if (d < m) m = d; } return Math.sqrt(m); });
  const covered = new Uint8Array(cells.length), order = cells.map((_, i) => i).sort((a, b) => dist[b] - dist[a]);
  const rMax = dist[order[0]] * h, spheres = [];
  let nCov = 0;
  for (const i of order) {
    if (spheres.length >= maxParts || nCov >= coverage * cells.length) break;
    if (covered[i]) continue;
    const r = (dist[i] - 0.25) * h;                // 表面マスの中心まで届かない程度
    if (r < Math.max(0.12 * rMax, 0.75 * h)) break; // 小さすぎる球は物理的に意味が薄い（ヒレ・紐など）
    const c = cells[i].map((g, a) => o[a] + (g + 0.5) * h);
    spheres.push({ c, r });
    cells.forEach((g, j) => {
      if (covered[j]) return;
      const d = Math.hypot(...g.map((q, a) => o[a] + (q + 0.5) * h - c[a]));
      if (d <= r + 0.35 * h) { covered[j] = 1; nCov++; }
    });
  }
  return { spheres, covered: nCov / cells.length, cells: cells.length, voxelVolume: cells.length * h ** 3 };
}

// ── まとめ: mode に応じて parts（景品カタログ形式）を返す ──────────────
export function buildCollider(pos, idx, { mode = 'auto', maxParts = 12 } = {}) {
  const hull = convexHull(pos), hv = hullVolume(hull);
  const vox = voxelize(pos, idx), fit = fitSpheres(vox, { maxParts });
  const solidity = fit.voxelVolume ? Math.min(1, fit.voxelVolume / hv) : 1; // 凸包に対する中身の割合
  const chosen = mode === 'auto' ? (solidity >= 0.8 || fit.spheres.length < 2 ? 'hull' : 'spheres') : mode;
  const parts = chosen === 'hull'
    ? [['hull', hull.points.map(r4), [0, 0, 0], { idx: hull.idx }]]
    : fit.spheres.map(({ c, r }) => ['ball', [r4(r)], c.map(r4)]);
  return { mode: chosen, parts, stats: { solidity: r4(solidity), sphereCoverage: r4(fit.covered), spheres: fit.spheres.length, hullPoints: hull.points.length / 3 } };
}

// 当たり判定パーツの外接箱（検査とプレビュー用）
export function partsBounds(parts) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const add = (x, y, z, r = 0) => [x, y, z].forEach((v, a) => { mn[a] = Math.min(mn[a], v - r); mx[a] = Math.max(mx[a], v + r); });
  for (const [shape, d, at, opt] of parts) {
    if (opt?.deco) continue;
    if (shape === 'ball') add(...at, d[0]);
    else if (shape === 'hull') for (let i = 0; i < d.length; i += 3) add(d[i] + at[0], d[i + 1] + at[1], d[i + 2] + at[2]);
    else if (shape === 'cuboid') add(...at, Math.hypot(...d)); // 回転を考えない概算（上限）
    else add(...at, Math.hypot(d[0], d[1]));                   // capsule / cylinder の概算
  }
  return { min: mn.map(r4), max: mx.map(r4) };
}
