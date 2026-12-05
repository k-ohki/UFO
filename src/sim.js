// ════════════════════════════════════════════════════════════════════
// §0 CONFIG ─ 調整可能な定数はすべてここに集める（マジックナンバー禁止）
//   単位系: 長さ m / 質量 kg / 時間 s / 角度 rad。Rapier は SI 単位系を前提に
//   許容誤差（スリープ閾値・接触余裕）が決まっているため、現実寸法に近いほど安定する。
// ════════════════════════════════════════════════════════════════════
// 別AIで作って prizes/ に置いた景品（build.mjs / test が tools/prize-pack.mjs で埋め込む）。無ければ空
const PACK = typeof PRIZE_PACK === 'undefined' ? [] : PRIZE_PACK;

const CFG = {
  gravity: -9.81,
  dt: 1 / 120,              // 物理の固定刻み。描画fpsと独立させる（§4）
  maxSubSteps: 6,           // 1フレームで回す最大ステップ数（"死のスパイラル"対策）
  solverIters: 8,
  softExtraSubsteps: 0,           // 拘束ソルバーの反復回数。指の把持が多重接触なので多め

  box: { hx: 1.0, hz: 0.8, h: 2.2, wall: 0.05 },        // 筐体の内寸(半幅)
  chute: { x0: -1.0, x1: -0.55, z0: 0.35, z1: 0.8, rim: 0.12 }, // 取り出し口(左手前)
  winY: -0.4,               // これより下に落ちた景品 = 獲得

  claw: {
    home: { x: -0.78, z: 0.58 }, topY: 1.75, minY: 0.42,
    speedXZ: 0.45, speedY: 0.55,
    hubR: 0.1, hubHalfH: 0.06, pivotR: 0.085,
    fingers: 2, fingerR: 0.018, fingerDensity: 300,   // アームの本数。既定は2本、3本は整備パネルで選べる
    // 本数ごとの指の作り。start: 1本目の向き[rad]
    //   2本(plate): 実機の2本爪。幅広の透明アクリル板が「横へ張り出す→下りる→内側へ折れる」くの字を描き、
    //     先端に内向きの金属の爪（台形の板）が付く。寸法はすべて fingerPath の深さ L に対する比なので、
    //     台ごとに fingerPath を大きくすればアームも相似に大きくなる
    //       寸法は実機写真から採寸（爪先までの深さ = 1）
    //       path: アームの折れ線 [外向き, 上向き]、width: 板の半幅、pivot: 付け根の中心からの距離
    //       tip: 爪（長さ・根元/先の半幅・傾き[rad]（負=内側へ下がる）・半厚）
    //       gap: 閉じきったときの爪先と中心線の隙間。左右の爪が重ならないよう、閉じる角度の下限(ストッパー)をここから求める
    //   3本: 細い棒(fingerPath のカプセル列)を120°おきに。1本目を手前(+z)に
    arms: {
      2: { start: 0, plate: { path: [[0, 0], [0.37, -0.21], [0.36, -0.46], [-0.03, -0.8]], width: 0.08, pivot: 0.475,
        tip: { len: 0.45, base: 0.13, end: 0.07, tilt: -0.4, thick: 0.012 }, gap: 0.01 } },
      3: { start: Math.PI / 2 },
    },
    // 指の形状（指ローカル平面: u=外向き, v=上向き）。この折れ線がカプセル列になる
    fingerPath: [[0, 0], [0.05, -0.25], [-0.03, -0.34]],
    openAngle: 0.55, closeAngle: -0.45, limits: [-0.7, 0.85],
    motorStiffness: 60, motorDamping: 6,
    stopGap: 0.2,           // レイの命中点からこの距離でハブ降下を止める
  },
  money: { budget: 1000, price: 100 },   // 予算と1プレイの料金（円）
  play: { grip: 1.6, gripMax: 4, hold: 0.6, friction: 0.9 }, // UIで変更する値（grip=最大トルク N·m）
  prize: { density: 60, restitution: 0.05, settle: 8 },       // settle: 開店前に裏で落ち着かせる秒数
  prizeScale: 1,            // prizes/ の景品をこの台で何倍にするか（台の大きさに合わせる）
  // 景品リスト: kind=§2のカタログ名, n=個数, scale=倍率, color=色替え, density=上書き
  lineup: ['くま', 'メンダコ', 'ボール', 'ペンギン', 'カプセル', 'ドーナツ', '箱', 'ひよこ', 'だんご', 'ねこ', 'ドリンク', 'お菓子', 'フィギュア'].map((kind) => ({ kind, n: 2 })),
  theme: { body: '#e9407a', title: 'CLAW LAB', sub: 'メンダコ 入荷しました' },
};

// ── 機種 = CFG への「差分」。データだけで新しい機種を追加できる ─────────────
//   applyMachine は「既定値の複製 → 差分を深くマージ」。差分に書かない項目は既定値のまま。
const BASE_CFG = structuredClone(CFG);
const MACHINES = {
  big: {
    name: 'メンダコBIG', desc: '実機写真を参考: ボールプール＋奥に陳列棚＋白いUFOヘッド',
    cfg: {
      box: { hx: 2.42, hz: 1.6, h: 2.9, shelf: 0.62 },         // shelf: 奥の陳列棚の奥行き。hx: 2本爪（実機写真の比率）が開いてもガラスに当たらない幅
      chute: { x0: -2.42, x1: -0.45, z0: 0.55, z1: 1.6, rim: 0.3 },
      claw: {
        home: { x: -1.25, z: 1.075 }, topY: 2.4, minY: 1.1, speedXZ: 0.5, speedY: 0.6, ufo: true,
        hubR: 0.26, hubHalfH: 0.11, pivotR: 0.24, fingerR: 0.045, fingerDensity: 150,
        fingerPath: [[0, 0], [0.15, -0.75], [-0.09, -1.02]],   // 標準機の3倍
        motorStiffness: 450, motorDamping: 45, stopGap: 0.4,
      },
      // 軟体は指が沈み込んで抱え込めるので保持率は低め。トルクは 質量∝長さ³ × 腕の長さ で増やす
      play: { grip: 20, gripMax: 40, hold: 0.6, friction: 0.9 },
      prize: { density: 12, pick: 5 }, layout: 'pile', pileLayers: 2, prizeScale: 3,
      pit: { r: 0.085, layers: 1, density: 40, colors: ['#f49ac1', '#f7c3d6', '#eef2f8'] },
      lineup: [
        // face: 1匹ずつの顔の個性（省略した値はカタログの既定値）
        { kind: 'メンダコ', n: 1, scale: 3, color: '#d8442f', name: 'メンダコ(あか)', upright: true },
        { kind: 'メンダコ', n: 1, scale: 3, color: '#f2c12e', name: 'メンダコ(きいろ)', upright: true, face: { gap: 0.064, eyeY: 0.065, earTilt: 1.0 } },
        { kind: 'メンダコ', n: 1, scale: 3, color: '#f3a0b4', name: 'メンダコ(ピンク)', upright: true, face: { gap: 0.036, eyeY: 0.04, cheek: '#e8607e' } },
        { kind: 'メンダコ', n: 1, scale: 3, color: '#f3f0ea', name: 'メンダコ(しろ)', upright: true, face: { eyeR: 0.016, earR: 0.05 } },
        { kind: 'メンダコ', n: 1, scale: 3, color: '#8fd0ec', name: 'メンダコ(みずいろ)', upright: true, face: { eyeY: 0.035, eyeScale: [1.4, 0.4, 1], cheek: '#f49ac1' } },
        { kind: 'メンダコ', n: 1, scale: 3, color: '#a98ad8', name: 'メンダコ(むらさき)', upright: true, face: { eyeY: 0.08, gap: 0.045, eyeR: 0.009, earTilt: 0.45 } },
      ],
      theme: { body: '#ecebf0', accent: '#ef6fa0', floor: '#f7f7f5', title: 'MENDAKO BIG', sub: '超BIG ぬいぐるみ', backdrop: 'shelves' },
    },
  },
  // 景品を標準の2倍に。筐体・取り出し口・アームも約2倍にし、景品は1種類1個ずつ（面積が4倍になるため）
  std: {
    name: 'スタンダード', desc: '大きめの景品がいろいろ',
    cfg: {
      box: { hx: 1.96, hz: 1.1, h: 2.6 },                       // hx: 2本爪（実機写真の比率）が開いてもガラスに当たらない幅
      chute: { x0: -1.96, x1: -0.62, z0: 0.32, z1: 1.1, rim: 0.2 },
      claw: {
        home: { x: -1.15, z: 0.71 }, topY: 2.15, minY: 0.84,
        hubR: 0.2, hubHalfH: 0.12, pivotR: 0.17, fingerR: 0.036, fingerDensity: 150,
        fingerPath: [[0, 0], [0.1, -0.5], [-0.06, -0.68]],    // 既定の2倍
        motorStiffness: 240, motorDamping: 24, stopGap: 0.4,
      },
      play: { grip: 8, gripMax: 16, hold: 0.6, friction: 0.9 },
      prize: { density: 20 }, prizeScale: 2,
      lineup: BASE_CFG.lineup.map((l) => ({ ...l, n: 1, scale: 2 })),
    },
  },
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(dst, src) {
  for (const [k, v] of Object.entries(src)) isObj(v) && isObj(dst[k]) ? deepMerge(dst[k], v) : (dst[k] = structuredClone(v));
  return dst;
}
// over: 機種の上にさらに重ねる差分（例: 整備パネルで選んだアーム本数 { claw: { fingers: 3 } }）
function applyMachine(id, over = {}) {
  for (const k of Object.keys(CFG)) delete CFG[k];
  deepMerge(deepMerge(Object.assign(CFG, structuredClone(BASE_CFG)), MACHINES[id].cfg), over);  // CFG の参照は不変のまま中身だけ差し替え
  // prizes/ の景品を候補に混ぜる。並ぶ個数(pick)は据え置きで、補充のたびに顔ぶれがランダムに変わる
  const extra = PACK.filter((p) => !p.machines || p.machines.includes(id));
  if (extra.length) {
    CFG.prize.pick ??= CFG.lineup.reduce((s, l) => s + l.n, 0);
    CFG.lineup.push(...extra.map((p) => ({ kind: p.id, n: 1, scale: CFG.prizeScale })));
  }
}

// 衝突グループ: 32bit = 上位16bit「自分の所属」| 下位16bit「衝突相手のマスク」
// 両者のマスクが互いの所属を含むときだけ接触が生成される（対称テスト）。
const G = { MACHINE: 1, PRIZE: 2, FINGER: 4, HUB: 8 };
// アームの寸法（物理の生成と、クレーンの移動範囲の両方で使う）
//   L: 指の深さ（plate の寸法の基準）、pivotR: 付け根の中心からの距離
//   reach: 開いたとき(openAngle)にアームが中心から横へ最も張り出す距離。2本爪はこれでガラスに当たらない移動範囲を決める
function armGeom() {
  const k = CFG.claw, style = k.arms[k.fingers] ?? { start: Math.PI / 2 };
  const L = Math.max(...k.fingerPath.map(([, v]) => -v));
  if (!style.plate) return { style, L, pivotR: k.pivotR, reach: 0 };
  const pl = style.plate, pivotR = pl.pivot * L, t = pl.tip, end = pl.path.at(-1);
  const tipP = [end[0] - t.len * Math.cos(t.tilt), end[1] + t.len * Math.sin(t.tilt)];
  const th = k.openAngle, reach = Math.max(...[...pl.path, tipP].map(([u, v]) => (u * Math.cos(th) - v * Math.sin(th)) * L));
  return { style, L, pivotR, reach: pivotR + reach + k.fingerR };
}

const groups = (member, filter) => (member << 16) | filter;
const GROUPS = {
  machine: groups(G.MACHINE, G.PRIZE | G.FINGER),
  prize:   groups(G.PRIZE, 0xffff),
  finger:  groups(G.FINGER, G.MACHINE | G.PRIZE), // 指同士・ハブとは衝突させない
  hub:     groups(G.HUB, G.PRIZE),
  ray:     groups(0xffff, G.MACHINE | G.PRIZE),   // 降下判定レイはアームを無視
};

// ════════════════════════════════════════════════════════════════════
// §1 MATH ─ 依存ゼロの小さなベクトル/クォータニオン関数
//   物理エンジン型({x,y,z})と描画エンジン型(THREE.Vector3)の橋渡しを
//   プレーンオブジェクトで行うと、層同士が互いを知らずに済む。
// ════════════════════════════════════════════════════════════════════
const V = {
  add: (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }),
  sub: (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }),
  scale: (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s }),
  len: (a) => Math.hypot(a.x, a.y, a.z),
  norm: (a) => V.scale(a, 1 / (V.len(a) || 1)),
  lerp: (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }),
};
const Q = {
  id: () => ({ x: 0, y: 0, z: 0, w: 1 }),
  axisAngle(ax, ang) { const s = Math.sin(ang / 2); return { x: ax.x * s, y: ax.y * s, z: ax.z * s, w: Math.cos(ang / 2) }; },
  // 単位ベクトル a を b へ回す最短回転。q = normalize(1 + a·b, a×b)
  fromTo(a, b) {
    const d = a.x * b.x + a.y * b.y + a.z * b.z;
    if (d < -0.9999) return Q.axisAngle(Math.abs(a.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }, Math.PI);
    const q = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x, w: 1 + d };
    const n = Math.hypot(q.x, q.y, q.z, q.w); return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
  },
  mul: (a, b) => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w }),
  // ベクトル v を q で回す: v' = v + 2w(u×v) + 2u×(u×v)   (u = q.xyz)
  rotate(q, v) {
    const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
    return { x: v.x + q.w * tx + (q.y * tz - q.z * ty), y: v.y + q.w * ty + (q.z * tx - q.x * tz), z: v.z + q.w * tz + (q.x * ty - q.y * tx) };
  },
  // 直交基底（右・上・前）→ クォータニオン。回転行列の対角和から安定な分岐で求める
  fromBasis(r, u, f) {
    const m00 = r.x, m01 = u.x, m02 = f.x, m10 = r.y, m11 = u.y, m12 = f.y, m20 = r.z, m21 = u.z, m22 = f.z, tr = m00 + m11 + m22;
    let q;
    if (tr > 0) { const S = Math.sqrt(tr + 1) * 2; q = { w: S / 4, x: (m21 - m12) / S, y: (m02 - m20) / S, z: (m10 - m01) / S }; }
    else if (m00 > m11 && m00 > m22) { const S = Math.sqrt(1 + m00 - m11 - m22) * 2; q = { w: (m21 - m12) / S, x: S / 4, y: (m01 + m10) / S, z: (m02 + m20) / S }; }
    else if (m11 > m22) { const S = Math.sqrt(1 + m11 - m00 - m22) * 2; q = { w: (m02 - m20) / S, x: (m01 + m10) / S, y: S / 4, z: (m12 + m21) / S }; }
    else { const S = Math.sqrt(1 + m22 - m00 - m11) * 2; q = { w: (m10 - m01) / S, x: (m02 + m20) / S, y: (m12 + m21) / S, z: S / 4 }; }
    return q;
  },
  // 球面線形補間（描画補間で使う）。内積が負なら反対側を選び最短経路にする
  slerp(a, b, t) {
    let d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w, s = 1;
    if (d < 0) { d = -d; s = -1; }
    if (d > 0.9995) { // ほぼ同じ向き: 線形補間で十分（0除算回避）
      const q = { x: a.x + (s * b.x - a.x) * t, y: a.y + (s * b.y - a.y) * t, z: a.z + (s * b.z - a.z) * t, w: a.w + (s * b.w - a.w) * t };
      const n = Math.hypot(q.x, q.y, q.z, q.w); return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
    }
    const th = Math.acos(d), k0 = Math.sin((1 - t) * th) / Math.sin(th), k1 = s * Math.sin(t * th) / Math.sin(th);
    return { x: a.x * k0 + b.x * k1, y: a.y * k0 + b.y * k1, z: a.z * k0 + b.z * k1, w: a.w * k0 + b.w * k1 };
  },
};
// 再現性のある乱数（同じseed → 同じ景品配置。Rapierは決定論的なので結果も再現する）
function mulberry32(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ぬいぐるみ用の閉じた三角形メッシュ（緯線×経線の球を変形）。
//   上半分は y を top 倍、下半分は bottom 倍に潰し、赤道付近に skirt 振幅で8つの膨らみ。
//   返す頂点はそのまま軟体の「粒子」になり、描画メッシュの頂点にもなる（1対1対応）。
function plushMesh(R, nLat = 5, nLon = 10, top = 0.7, bottom = 0.28, skirt = 0.07) {
  const v = [0, top * R, 0], idx = [];
  for (let i = 1; i <= nLat; i++) {
    const th = (Math.PI * i) / (nLat + 1);
    for (let j = 0; j < nLon; j++) {
      const ph = (2 * Math.PI * j) / nLon;
      let y = Math.cos(th); y = y > 0 ? y * top : y * bottom;
      const sk = 1 + skirt * Math.cos(8 * ph) * Math.exp(-(((y + 0.08) / 0.1) ** 2));
      v.push(Math.sin(th) * Math.cos(ph) * R * sk, y * R, Math.sin(th) * Math.sin(ph) * R * sk);
    }
  }
  const S = nLat * nLon + 1; v.push(0, -bottom * R, 0);
  for (let j = 0; j < nLon; j++) idx.push(0, 1 + ((j + 1) % nLon), 1 + j);                       // 北極の扇
  for (let i = 0; i < nLat - 1; i++) for (let j = 0; j < nLon; j++) {                                  // 帯
    const a = 1 + i * nLon + j, b = 1 + i * nLon + ((j + 1) % nLon), c = a + nLon, d = b + nLon;
    idx.push(a, b, d, a, d, c);
  }
  const base = 1 + (nLat - 1) * nLon;
  for (let j = 0; j < nLon; j++) idx.push(S, base + j, base + ((j + 1) % nLon));                    // 南極の扇
  // 姿勢推定に使う目印: 頂点0=てっぺん, front=赤道上の +z 方向の頂点
  const front = 1 + (Math.round((nLat + 1) / 2) - 1) * nLon + Math.round(nLon / 4);
  return { v: new Float32Array(v), idx: new Uint32Array(idx), top: 0, front, nLat, nLon, S, R, topK: top, bottomK: bottom, skirt };
}
// 閉じたメッシュの体積 = 原点と各三角形が作る四面体の符号付き体積の和（発散定理）
function meshVolume(v, idx) {
  let s = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
  }
  return Math.abs(s) / 6;
}

// ════════════════════════════════════════════════════════════════════
// §2 PHYSICS LAYER ─ 「形状記述(Part)」を唯一の真実とする
//   Part = { shape, dims, at, rot, color }。ここから
//     ・物理: ColliderDesc を生成（この層）
//     ・描画: Mesh を生成（§5 View 層）
//   を導出する。両者が同じデータから作られるので見た目と当たり判定がズレない。
//   ただし deco:true のパーツは描画専用。複雑な見た目(楕円体・トーラス・目)を
//   単純な凸形状の組み合わせ(物理プロキシ)で近似する ─ ゲーム物理の定石。
// ════════════════════════════════════════════════════════════════════
function createPhysics(R, seed = 1) {
  const world = new R.World({ x: 0, y: CFG.gravity, z: 0 });
  world.timestep = CFG.dt;
  world.numSolverIterations = CFG.solverIters;
  // 軟体の「強く叩かれたら追加サブステップ」を制限。速いぶつかりは少ない遊びなのでコスト優先
  world.integrationParameters.softBodiesMaxExtraSubsteps = CFG.softExtraSubsteps;
  const entities = [];           // { body, parts, role, prev, curr, alive }
  const X = (ang) => Q.axisAngle({ x: 1, y: 0, z: 0 }, ang), Z = (ang) => Q.axisAngle({ x: 0, y: 0, z: 1 }, ang);
  const events = [];             // 層の外へ伝えたい出来事（獲得など）。Viewはこれを読むだけ

  function colliderDesc(p) {
    const d = p.dims;
    const desc = p.shape === 'ball' ? R.ColliderDesc.ball(d[0])
      : p.shape === 'capsule' ? R.ColliderDesc.capsule(d[0], d[1])
      : p.shape === 'cylinder' ? R.ColliderDesc.cylinder(d[0], d[1])
      : p.shape === 'hull' ? R.ColliderDesc.convexHull(new Float32Array(d))   // dims = 頂点 [x,y,z,…]。Rapier が凸包を作る
      : R.ColliderDesc.cuboid(d[0], d[1], d[2]);
    const at = p.at || [0, 0, 0];
    return desc.setTranslation(at[0], at[1], at[2]).setRotation(p.rot || Q.id());
  }

  // body種別 × Part配列 → 剛体1つ（＋複合コライダー）
  function spawn({ type, pos, rot, parts, role, density = 1, friction = 0.7, restitution = 0, cg, damping = 0 }) {
    const bd = (type === 'fixed' ? R.RigidBodyDesc.fixed()
      : type === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased()
      : R.RigidBodyDesc.dynamic())
      .setTranslation(pos.x, pos.y, pos.z).setRotation(rot || Q.id()).setAngularDamping(damping);
    const body = world.createRigidBody(bd);
    for (const p of parts) {
      if (p.deco) continue; // 見た目専用パーツ（目・ヒレ等）はコライダーを作らない
      world.createCollider(colliderDesc(p).setDensity(density).setFriction(friction)
        .setRestitution(restitution).setCollisionGroups(cg), body);
    }
    const e = { body, parts, role, alive: true, prev: null, curr: null };
    snapshot(e); e.prev = e.curr;
    entities.push(e);
    return e;
  }
  function snapshot(e) {
    if (e.soft) return snapshotSoft(e);
    const t = e.body.translation(), r = e.body.rotation();
    e.curr = { p: { x: t.x, y: t.y, z: t.z }, q: { x: r.x, y: r.y, z: r.z, w: r.w } };
  }
  function despawn(e) { e.soft ? world.removeSoftBody(e.soft) : world.removeRigidBody(e.body); e.alive = false; }

  // ── 軟体: 粒子の集まり。姿勢という概念がないので「てっぺん」「正面」の粒子から推定する ──
  function snapshotSoft(e) {
    const pos = e.soft.particlePositions().slice(), c = e.soft.centerOfMass();
    const P = (i) => ({ x: pos[i * 3], y: pos[i * 3 + 1], z: pos[i * 3 + 2] });
    const up = V.norm(V.sub(P(e.mesh.top), c));
    let f = V.sub(P(e.mesh.front), c); f = V.norm(V.sub(f, V.scale(up, f.x * up.x + f.y * up.y + f.z * up.z)));
    const r = { x: up.y * f.z - up.z * f.y, y: up.z * f.x - up.x * f.z, z: up.x * f.y - up.y * f.x };
    e.curr = { p: { x: c.x, y: c.y, z: c.z }, q: Q.fromBasis(r, up, f), pos };
  }
  function spawnSoft({ pos, yaw, k, l, t }) {
    const sp = t.soft, R0 = sp.R * k, mesh = plushMesh(R0, undefined, undefined, sp.top, sp.bottom, sp.skirt);
    const rest = mesh.v.slice(), v = mesh.v, q = Q.axisAngle({ x: 0, y: 1, z: 0 }, yaw);
    for (let i = 0; i < v.length; i += 3) {     // 初期姿勢は頂点を直接回して置く（軟体に「回転」は無い）
      const w = Q.rotate(q, { x: v[i], y: v[i + 1], z: v[i + 2] });
      v[i] = w.x + pos.x; v[i + 1] = w.y + pos.y; v[i + 2] = w.z + pos.z;
    }
    const mass = (l.density ?? CFG.prize.density) * meshVolume(rest, mesh.idx);
    const desc = R.SoftBodyDesc.trimesh(v, mesh.idx)
      .setShapeMatching(true)          // 元の形へ戻ろうとする力（綿の反発）
      .setVolumePreservation(true)     // 中身が詰まっていて潰れきらない
      .setSoftness(sp.freq, sp.damping) // 固有振動数[Hz]が低いほど柔らかい。減衰比1=臨界減衰で弾まない
      .setMass(mass).setLinearDamping(1.5).setParticleRadius(0.012) // 粒子の厚み(既定は大きめで床から浮く)
      .setSurfaceCollider(R.ColliderDesc.ball(0.01).setFriction(CFG.play.friction).setRestitution(0).setCollisionGroups(GROUPS.prize));
    const soft = world.createSoftBody(desc);
    const parts = (t.face ? t.face(l.face) : t.parts).map(([shape, dims, at, o = {}]) => ({ shape, dims: dims.map((d) => d * k), at: at.map((a) => a * k), color: l.color ?? t.color, ...o }));
    // 飾りは「一番近い粒子」にピン留めして、変形しても表面に付いてくるようにする
    for (const p of parts) {
      let best = 0, bd = Infinity;
      for (let i = 0; i < rest.length; i += 3) { const d = (rest[i] - p.at[0]) ** 2 + (rest[i + 1] - p.at[1]) ** 2 + (rest[i + 2] - p.at[2]) ** 2; if (d < bd) { bd = d; best = i / 3; } }
      p.pin = best;
    }
    const e = { soft, mesh, rest, parts, R0, role: 'prize', color: l.color ?? t.color, alive: true, prev: null, curr: null };
    snapshot(e); e.prev = e.curr; entities.push(e);
    return e;
  }

  // 奥の陳列棚ぶん、遊べる範囲の奥端を手前にずらす（棚とプレイ場はガラスで仕切る）
  const zBack = () => -CFG.box.hz + (CFG.box.shelf ?? 0);

  // ── 筐体: 床に「穴」を空けるため、床を2枚の箱に分割する ───────────
  function buildMachine() {
    const { hx, hz, h, wall: w } = CFG.box, c = CFG.chute;
    const box = (cx, cy, cz, sx, sy, sz, color, glass) =>
      ({ shape: 'cuboid', dims: [sx, sy, sz], at: [cx, cy, cz], color, glass });
    const floorC = CFG.theme.floor ?? '#f3d36b', wallC = CFG.theme.body;
    const parts = [
      box((c.x1 + hx) / 2, -w, 0, (hx - c.x1) / 2, w, hz, floorC),           // 床 右側
      box((c.x0 + c.x1) / 2, -w, (-hz + c.z0) / 2, (c.x1 - c.x0) / 2, w, (c.z0 + hz) / 2, floorC), // 床 左奥
      box(0, h / 2, -hz - w, hx + 2 * w, h / 2, w, wallC),                    // 背面
      box(-hx - w, h / 2, 0, w, h / 2, hz, '#bfe6ff', true), box(hx + w, h / 2, 0, w, h / 2, hz, '#bfe6ff', true), // 側面ガラス
      box(0, h / 2, hz + w, hx + 2 * w, h / 2, w, '#bfe6ff', true),           // 前面ガラス
      // 取り出し口のガード（アクリル板）。景品が転がり込むのを防ぐ
      box(c.x1, c.rim / 2, (c.z0 + c.z1) / 2, 0.01, c.rim / 2, (c.z1 - c.z0) / 2, '#bfe6ff', true),
      box((c.x0 + c.x1) / 2, c.rim / 2, c.z0, (c.x1 - c.x0) / 2, c.rim / 2, 0.01, '#bfe6ff', true),
    ];
    if (CFG.pit) {  // ボールプールの物理プロキシ: 球の上面あたりに平らな床をもう一枚（取り出し口は避ける）
      const t = CFG.pit.r * 1.6, zb = zBack();
      parts.push(box((c.x1 + hx) / 2, t / 2, (zb + hz) / 2, (hx - c.x1) / 2, t / 2, (hz - zb) / 2, floorC, false),
        box((c.x0 + c.x1) / 2, t / 2, (zb + c.z0) / 2, (c.x1 - c.x0) / 2, t / 2, (c.z0 - zb) / 2, floorC, false));
      parts.at(-1).hidden = parts.at(-2).hidden = true;   // 描画しない（球が見える）
    }
    if (CFG.box.shelf) parts.push(box(0, h / 2, zBack() - 0.01, hx, h / 2, 0.01, '#bfe6ff', true)); // 棚の前の仕切りガラス
    return spawn({ type: 'fixed', pos: { x: 0, y: 0, z: 0 }, parts, role: 'machine', friction: 0.6, cg: GROUPS.machine });
  }

  // ── クレーン: キネマティックなハブ + 動的な指(既定2本)を回転ジョイントで接続 ──
  //   ハブ = 位置を直接指定する「キネマティック剛体」（無限質量。景品に押し負けない）
  //   指   = 動的剛体。ジョイントモーターがトルクで開閉 → 掴む力が"物理量"になる
  function buildClaw() {
    const k = CFG.claw, { style, L, pivotR } = armGeom();
    const hub = spawn({ type: 'kinematic', pos: { x: k.home.x, y: k.topY, z: k.home.z },
      parts: [{ shape: 'cylinder', dims: [k.hubHalfH, k.hubR], color: k.ufo ? '#f4f4f2' : '#c9ced6' }, // 吊りワイヤーは View 側で伸縮描画
        // ufo: 白い丸ドーム＋黄色い表示窓の見た目（deco なので当たり判定は円柱のまま）
        ...(k.ufo ? [{ shape: 'ball', dims: [k.hubR * 1.3], at: [0, k.hubHalfH * 0.8, 0], scale: [1, 0.72, 1], color: '#f4f4f2', deco: true },
          { shape: 'cuboid', dims: [k.hubR * 0.55, k.hubR * 0.22, 0.012], at: [0, k.hubHalfH + k.hubR * 0.32, k.hubR * 1.08], rot: X(-0.35), color: '#f2d43a', deco: true },
          { shape: 'torus', dims: [k.hubR * 1.02, k.hubR * 0.1], at: [0, -k.hubHalfH * 0.4, 0], rot: X(Math.PI / 2), color: '#c9ced6', deco: true }] : []),
        // 2本爪: 付け根がハブより外にあるので、左右の付け根をつなぐ金具（実機のアーム取付部）を見た目だけ足す
        ...(style.plate ? [{ shape: 'cuboid', dims: [pivotR, k.hubHalfH * 0.35, L * 0.06], at: [0, -k.hubHalfH * 0.75, 0], color: '#c9ced6', deco: true }] : [])],
      role: 'hub', cg: GROUPS.hub });
    const fingers = [];
    let minAngle = k.limits[0];   // 閉じる側の限界角。2本爪は爪どうしが重ならない角度に絞る
    const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
    for (let i = 0; i < k.fingers; i++) {
      const a = style.start + (i * 2 * Math.PI) / k.fingers;
      const out = { x: Math.cos(a), y: 0, z: Math.sin(a) };      // 外向き
      const tangent = { x: -Math.sin(a), y: 0, z: Math.cos(a) }; // 回転軸（＝板の幅の向き）
      const P = (u, v) => ({ x: out.x * u, y: v, z: out.z * u }); // 指の平面(外向き u, 上向き v) → 3D
      const parts = [];
      if (style.plate) {
        // ── 2本爪: アクリル板の折れ線（区間ごとに薄い直方体）＋ 先端の金属の爪（台形の板＝凸包）──
        const pl = style.plate, w = pl.width * L, pts = pl.path.map(([u, v]) => P(u * L, v * L));
        for (let j = 0; j < pts.length - 1; j++) {
          const seg = V.sub(pts[j + 1], pts[j]), mid = V.lerp(pts[j], pts[j + 1], 0.5), up = V.norm(seg);
          parts.push({ shape: 'cuboid', dims: [k.fingerR * 0.7, V.len(seg) / 2 + k.fingerR * 0.7, w], at: [mid.x, mid.y, mid.z],
            rot: Q.fromBasis(cross(up, tangent), up, tangent), color: '#e6f2ff', acrylic: true });
        }
        const t = pl.tip, end = pts.at(-1);
        const d = V.add(V.scale(out, -Math.cos(t.tilt)), { x: 0, y: Math.sin(t.tilt), z: 0 });   // 爪の向き: 内側へ、少し上向き
        const n = V.norm(cross(d, tangent)), th = t.thick * L, tipP = V.add(end, V.scale(d, t.len * L));
        // 台形の4隅 × 上下の面 = 8点。三角形は外向きになるよう並べる（描画用。物理は点から凸包を作る）
        const corner = (c, s, hw, h) => V.add(V.add(c, V.scale(tangent, s * hw * L)), V.scale(n, h * th));
        const vs = [];
        for (const h of [-1, 1]) vs.push(corner(end, -1, t.base, h), corner(end, 1, t.base, h), corner(tipP, 1, t.end, h), corner(tipP, -1, t.end, h));
        const faces = [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2], [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]];
        const c = V.scale(vs.reduce((acc, v) => V.add(acc, v), { x: 0, y: 0, z: 0 }), 1 / 8);
        const idx = faces.flatMap(([p, q, r]) => {          // 法線が中心から外を向かなければ裏返す
          const nn = cross(V.sub(vs[q], vs[p]), V.sub(vs[r], vs[p])), o = V.sub(vs[p], c);
          return nn.x * o.x + nn.y * o.y + nn.z * o.z >= 0 ? [p, q, r] : [p, r, q];
        });
        parts.push({ shape: 'hull', dims: vs.flatMap((v) => [v.x, v.y, v.z]), at: [0, 0, 0], idx, color: '#c9ced6' });
        // ストッパー: 角度 θ 閉じたとき（θ<0）、爪の各頂点の中心からの距離 = pivotR + (u·cosθ − v·sinθ)。
        //   これが gap を下回らない最小の θ を二分法で求め、関節の下限にする（実機の爪が当たって止まる位置）
        const inward = (th) => Math.min(...vs.map((p) => { const u = p.x * out.x + p.z * out.z; return pivotR + u * Math.cos(th) - p.y * Math.sin(th); }));
        let lo = k.limits[0], hi = 0;
        if (inward(lo) < pl.gap * L) { for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; inward(m) < pl.gap * L ? (lo = m) : (hi = m); } lo = hi; }
        minAngle = lo;
      } else {
        // ── 3本爪: 2D折れ線 → カプセル列。カプセルはローカルY軸方向なので Y→線分方向 へ回す ──
        const pts = k.fingerPath.map(([u, v]) => P(u, v));
        for (let j = 0; j < pts.length - 1; j++) {
          const seg = V.sub(pts[j + 1], pts[j]), mid = V.lerp(pts[j], pts[j + 1], 0.5);
          parts.push({ shape: 'capsule', dims: [V.len(seg) / 2, k.fingerR], at: [mid.x, mid.y, mid.z],
            rot: Q.fromTo({ x: 0, y: 1, z: 0 }, V.norm(seg)), color: '#dfe3ea' });
        }
      }
      const anchor = { x: out.x * pivotR, y: -k.hubHalfH, z: out.z * pivotR };
      const hp = hub.body.translation();
      const f = spawn({ type: 'dynamic', pos: V.add(hp, anchor), parts, role: 'finger',
        density: k.fingerDensity, friction: CFG.play.friction, cg: GROUPS.finger });
      // 指ローカル座標の向き = ハブと同じ（回転させずに作った）ので、軸は両側で同じ tangent でよい
      const joint = world.createImpulseJoint(R.JointData.revolute(anchor, { x: 0, y: 0, z: 0 }, tangent), hub.body, f.body, true);
      joint.setLimits(minAngle, k.limits[1]);
      // ForceBased: stiffness/damping/maxForce が質量に依らない実トルク[N·m]になる
      // （既定の AccelerationBased は質量で正規化されるため「力」の意味が薄れる）
      joint.configureMotorModel(R.MotorModel.ForceBased);
      fingers.push({ e: f, joint });
    }
    return { hub, fingers };
  }

  // ── 景品: 複合コライダーで「ぬいぐるみっぽさ」を作る ─────────────────
  // 景品カタログ: [shape, dims, at, opts]。opts = { rot, scale, color, deco }
  //   物理パーツ(deco無し)＝当たり判定 / deco パーツ＝見た目だけ
  const eyes = (y, z, gap = 0.03, r = 0.012) => [-1, 1].map((sx) => ['ball', [r], [sx * gap, y, z], { deco: true, color: '#1b1530' }]);
  const CATALOG = [
    { name: 'くま', color: '#b0763f', parts: [['ball', [0.12], [0, 0, 0]], ['ball', [0.085], [0, 0.17, 0]],
      ['ball', [0.035], [0.065, 0.24, 0]], ['ball', [0.035], [-0.065, 0.24, 0]], ...eyes(0.18, 0.078)] },
    // メンダコ: 剛体ではなく「軟体(SoftBody)」。綿入りの布袋を、形状維持(shape matching)＋
    //   体積保存＋柔らかいバネで近似する。parts は見た目の飾りだけ（表面の粒子に貼り付く）
    //   形は実物のぬいぐるみに寄せた縦長の「豆形」: 高さ≒幅の1.5倍、上に小さな耳ヒレ、離れた点目
    //   face(f): 顔パーツを数値から組み立てる関数。lineup の face で目の高さ・間隔・大きさ、耳の角度などを変えて個性を出す
    { name: 'メンダコ', color: '#d8442f', soft: { R: 0.145, freq: 5, damping: 1, top: 1.275, bottom: 0.825, skirt: 0.02 },
      face({ eyeY = 0.05, gap = 0.05, eyeR = 0.011, eyeScale, earY = 0.15, earR = 0.04, earTilt = 0.75, cheek } = {}) {
        // 上半分の表面: 高さ y での水平半径 = R·√(1−(y/(top·R))²)。飾りを表面に乗せるための z を求める
        const R = 0.145, H = R * 1.275, ring = (y) => R * Math.sqrt(Math.max(0, 1 - (y / H) ** 2));
        const onFace = (x, y, r) => Math.sqrt(Math.max(0, ring(y) ** 2 - x ** 2)) + r * 0.5;
        return [
          ...[-1, 1].map((sx) => ['ball', [earR], [sx * (ring(earY) + 0.007), earY, 0], { deco: true, scale: [0.8, 0.55, 0.6], rot: Z(-sx * earTilt) }]),
          ...eyes(eyeY, onFace(gap, eyeY, eyeR), gap, eyeR).map((e) => (eyeScale ? [e[0], e[1], e[2], { ...e[3], scale: eyeScale }] : e)),
          ...(cheek ? [-1, 1].map((sx) => { const x = gap + 0.022, y = eyeY - 0.022;
            return ['ball', [0.013], [sx * x, y, onFace(x, y, 0)], { deco: true, scale: [1.3, 0.7, 0.4], color: cheek }]; }) : []),
        ];
      } },
    { name: 'ボール', color: '#3a7bf2', parts: [['ball', [0.12], [0, 0, 0]]] },
    // ペンギン: カプセル1本が物理。腹・くちばし・目は deco
    { name: 'ペンギン', color: '#26324a', parts: [['capsule', [0.07, 0.09], [0, 0, 0]],
      ['ball', [0.072], [0, -0.02, 0.035], { deco: true, scale: [1, 1.3, 0.8], color: '#f4f4f4' }],
      ['cone', [0.05, 0.022], [0, 0.07, 0.1], { deco: true, rot: X(Math.PI / 2), color: '#ffb020' }],
      ...eyes(0.1, 0.075, 0.03)] },
    { name: 'カプセル', color: '#2fbf8a', parts: [['capsule', [0.08, 0.095], [0, 0, 0]]] },
    // ドーナツ: 凹形状は凸の和で近似（球8個のリング）。見た目はトーラス
    { name: 'ドーナツ', color: '#d9a066', parts: [
      ...Array.from({ length: 8 }, (_, i) => { const t = (i / 8) * Math.PI * 2;
        return ['ball', [0.045], [Math.cos(t) * 0.1, 0, Math.sin(t) * 0.1], {}]; }),
      ['torus', [0.1, 0.045], [0, 0, 0], { deco: true, rot: X(Math.PI / 2) }],
      ['torus', [0.1, 0.03], [0, 0.022, 0], { deco: true, rot: X(Math.PI / 2), scale: [1, 1, 0.7], color: '#f57fb0' }]] },
    { name: '箱', color: '#ff8a3d', parts: [['cuboid', [0.1, 0.08, 0.1], [0, 0, 0]]] },
    { name: 'ひよこ', color: '#ffd23f', parts: [['ball', [0.095], [0, 0, 0]],
      ['cone', [0.04, 0.02], [0, 0.0, 0.105], { deco: true, rot: X(Math.PI / 2), color: '#ff8a1f' }],
      ...eyes(0.03, 0.085, 0.035)] },
    { name: 'だんご', color: '#f5a3c0', parts: [['ball', [0.075], [-0.12, 0, 0]], ['ball', [0.075], [0, 0, 0]], ['ball', [0.075], [0.12, 0, 0]]] },
    // ねこ: くまと同じ「胴＋頭」の球2個。三角の耳・鼻は deco
    { name: 'ねこ', color: '#f2efe9', parts: [['ball', [0.11], [0, 0, 0]], ['ball', [0.085], [0, 0.16, 0]],
      ...[-1, 1].map((sx) => ['cone', [0.06, 0.03], [sx * 0.05, 0.24, 0], { deco: true, rot: Z(-sx * 0.35), color: '#f2a65a' }]),
      ['ball', [0.01], [0, 0.15, 0.084], { deco: true, color: '#f07b9a' }], ...eyes(0.175, 0.076, 0.032)] },
    // ペットボトル飲料: 本体とキャップの円柱2本が物理。ラベルは少し太い円柱の deco
    { name: 'ドリンク', color: '#cfe9f7', parts: [['cylinder', [0.11, 0.045], [0, 0, 0]], ['cylinder', [0.018, 0.022], [0, 0.128, 0], { color: '#ffffff' }],
      ['cylinder', [0.045, 0.047], [0, -0.01, 0], { deco: true, color: '#e94b3c' }]] },
    // お菓子の袋: 物理は薄い直方体。空気で膨らんだ見た目は潰した球、上下のギザギザ(シール)は deco
    { name: 'お菓子', color: '#f2c12e', parts: [['cuboid', [0.1, 0.13, 0.035], [0, 0, 0]],
      ['ball', [0.11], [0, 0, 0], { deco: true, scale: [0.95, 1.12, 0.38] }],
      ...[-1, 1].map((sy) => ['cuboid', [0.1, 0.012, 0.012], [0, sy * 0.13, 0], { deco: true, color: '#d9a400' }]),
      ['cuboid', [0.07, 0.03, 0.002], [0, 0, 0.043], { deco: true, color: '#e8312f' }]] },
    // フィギュア箱: ただの直方体に、絵文字を描いたテクスチャを貼っただけの手抜き景品（emoji は View が解釈）
    { name: 'フィギュア', color: '#7b5cff', parts: [['cuboid', [0.085, 0.12, 0.06], [0, 0, 0], { emoji: '🤖' }]] },
    // prizes/ から来た景品。parts は当たり判定（GLB があれば仮表示も兼ねる）、model は View が読む GLB
    ...PACK,
  ];
  // カタログの寸法を scale 倍する（球・カプセル・箱…すべて長さの次元なので一律に掛けられる）
  const scaled = (parts, k) => parts.map(([shape, dims, at, o = {}]) => [shape, dims.map((d) => d * k), at.map((a) => a * k), o]);
  function spawnPrizes(rng) {
    const out = [], { hx, hz } = CFG.box, c = CFG.chute, zb = zBack(), dz = hz - zb; // dz: 遊べる奥行き
    const y0 = CFG.pit ? CFG.pit.r * 1.6 : 0;  // ボールプール(の物理床)の上に置く
    let list = CFG.lineup.flatMap((l) => Array.from({ length: l.n }, () => l));
    // pick: 用意した種類から毎回この数だけ選んで並べる（補充のたびに顔ぶれが変わる。数を増やさないので重さ・難易度は据え置き）
    if (CFG.prize.pick && CFG.prize.pick < list.length) {
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      list = list.slice(0, CFG.prize.pick);
    }
    // grid 配置: 店員が1個ずつ並べるように、重ならないマス目へ置く（大型ぬいぐるみ機の実際の陳列）
    //   軟体どうしの接触は計算が重いので、山積みにしないことは性能面でも効く
    let slots = null;
    if (CFG.layout === 'grid') {
      const r = 0.15 * Math.max(...list.map((l) => l.scale ?? 1)), cell = 2 * r + 0.04;
      const nx = Math.floor((hx - c.x1) / cell), nz = Math.floor(dz / cell);
      slots = [];
      for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) slots.push({ x: c.x1 + cell * (a + 0.5), z: zb + cell * (b + 0.5) });
      for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; } // シャッフル
    }
    list.forEach((l, i) => {
      const t = CATALOG.find((p) => (p.id ?? p.name) === l.kind), k = l.scale ?? 1, r = 0.15 * k; // r: おおよその半径
      // pile(既定): 取り出し口の右側〜奥にランダム、段ごとに高さをずらして落とし、積み重なるに任せる
      const sl = slots?.[i % slots.length];
      const pos = sl ? { x: sl.x + (rng() - 0.5) * 0.04, y: y0 + 0.12 * k + 0.02, z: sl.z + (rng() - 0.5) * 0.04 }
        : { x: c.x1 + r + 0.15 + rng() * (hx - c.x1 - 2 * r - 0.15), y: y0 + r + 0.05 + (i % (CFG.pileLayers ?? 5)) * 2.2 * r, z: zb + r + rng() * (dz - 2 * r) };
      // upright: 店員が"顔を前に向けて"並べる景品（向きだけ乱数、傾きは小さく）
      const rot = (l.upright ?? t.upright) ? Q.axisAngle(V.norm({ x: (rng() - 0.5) * 0.3, y: 1, z: (rng() - 0.5) * 0.3 }), (rng() - 0.5) * 1.6)
        : Q.axisAngle(V.norm({ x: rng() - 0.5, y: rng() - 0.5, z: rng() - 0.5 }), rng() * Math.PI);
      if (t.soft) { const e = spawnSoft({ pos, yaw: (rng() - 0.5) * 1.6, k, l, t }); e.name = l.name ?? t.name; out.push(e); return; }
      const e = spawn({ type: 'dynamic', pos, rot, role: 'prize', density: l.density ?? CFG.prize.density * (t.densityScale ?? 1),
        friction: CFG.play.friction, restitution: CFG.prize.restitution, cg: GROUPS.prize,
        damping: t.model || t.id ? 2 : 0,   // prizes/ の景品は細長い・底が丸いものが多く、揺れが収まらず眠れないので回転を減衰
        parts: scaled(t.parts, k).map(([shape, dims, at, o]) => ({ shape, dims, at, color: l.color ?? t.color, ...o })) });
      e.name = l.name ?? t.name; out.push(e);
      // prizes/ の景品は形によって体積が極端に小さくなる（薄い魚など）。軽すぎると軟体の上で揺れが増幅して
      //   止まらないので、外接立方体の15%ぶんの質量を下限にする（中身の詰まったぬいぐるみ程度）
      if (t.size) { const min = CFG.prize.density * (t.densityScale ?? 1) * (t.size * k) ** 3 * 0.15;
        if (e.body.mass() < min) e.body.setAdditionalMass(min - e.body.mass(), false); }
      if (t.model) e.model = { url: t.model, scale: k };   // 見た目の差し替えは View の仕事（物理はここまで）
    });
    return out;
  }

  // ── ボールプール: 床一面の小さなプラスチック球 ─────────────────────────
  //   実験すると、数百個の剛体球と軟体の接触で1ステップ +2〜5ms 重くなった。
  //   そこで「見た目は球、物理は少し持ち上げた平らな床」という物理プロキシにする
  //   （§2 冒頭の deco と同じ考え方）。球の座標だけ決定論的に作り、描画は §5 のインスタンシング。
  function layoutPit(rng) {
    const P = CFG.pit; if (!P) return [];
    const { hx, hz } = CFG.box, c = CFG.chute, d = P.r * 1.9, out = [];
    for (let layer = 0; layer < P.layers; layer++)
      for (let x = -hx + P.r + (layer % 2) * P.r; x < hx - P.r * 0.5; x += d)
        for (let z = zBack() + P.r + (layer % 2) * P.r; z < hz - P.r * 0.5; z += d) {
          if (x < c.x1 + P.r && z > c.z0 - P.r) continue;   // 取り出し口の穴には置かない
          out.push({ x: x + (rng() - 0.5) * P.r * 0.5, y: P.r * (0.8 + layer * 1.5) + (rng() - 0.5) * P.r * 0.4,
            z: z + (rng() - 0.5) * P.r * 0.5, color: P.colors[Math.floor(rng() * P.colors.length)] });
        }
    return out;
  }

  const machine = buildMachine();
  const claw = buildClaw();
  const pit = layoutPit(mulberry32(seed + 99));
  let prizes = spawnPrizes(mulberry32(seed));
  // 開店準備: 景品の落下・転がりをプレイヤーに見せないよう、描画前にまとめて物理を進める。
  //   実機でも店員がシャッターを閉めて補充し、落ち着いてから営業する。
  //   その間に取り出し口へ落ちた景品は「GET」に数えず静かに撤去する。
  function settle() {
    // 全景品が眠る（＝静止判定される）まで進める。上限 settle 秒。眠った軟体は計算コストほぼゼロ
    const n = Math.round(CFG.prize.settle / CFG.dt), asleep = (p) => (p.soft ? p.soft.isSleeping() : p.body.isSleeping());
    for (let i = 0; i < n; i++) {
      world.step();
      if (i % 30 === 0) {
        for (const p of prizes) if (p.alive) { snapshot(p); if (p.curr.p.y < 0) despawn(p); }
        if (i > 120 && prizes.every((p) => !p.alive || asleep(p))) break;
      }
    }
    // 時間内に眠れなかった剛体でも、ほぼ止まっていれば店員が手で押さえて眠らせる（アームが触れれば起きる）。
    //   細長い・底が丸い景品がガラスや軟体に寄りかかって微振動し続け、待機中も物理コストがかかるのを防ぐ
    for (const p of prizes) if (p.alive && !p.soft && !p.body.isSleeping()) {
      const v = p.body.linvel(); if (Math.hypot(v.x, v.y, v.z) < 0.02) p.body.sleep();
    }
    for (const e of entities) if (e.alive) { snapshot(e); e.prev = e.curr; }  // 補間の始点もリセット
  }
  settle();

  return {
    R, world, entities, events, machine, claw, get prizes() { return prizes; }, pit,
    snapshot, despawn,
    reset(newSeed) {
      for (const p of prizes) if (p.alive) despawn(p);
      prizes = spawnPrizes(mulberry32(newSeed)); settle();
    },
    setFriction(mu) { for (const e of entities) if (e.alive && (e.role === 'prize' || e.role === 'finger')) {
      if (e.soft) { for (let i = 0; i < e.soft.numMeshes(); i++) e.soft.meshCollider(i)?.setFriction(mu); continue; }
      for (let i = 0; i < e.body.numColliders(); i++) e.body.collider(i).setFriction(mu); } },
  };
}

// ════════════════════════════════════════════════════════════════════
// §3 CLAW CONTROLLER ─ 有限状態機械（FSM）
//   各状態は { enter, update } の純粋なオブジェクト。update が次状態名を返すと遷移。
//   「いつ何をするか（FSM）」と「どう動かすか（アクチュエータ関数）」を分離している。
// ════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════
// §3a WALLET ─ お金のルール。物理とも描画とも無関係な純粋ロジック
//   「財布(cash) → 投入 → クレジット → プレイで消費」の2段階は実機と同じ。
//   クレジットを挟むことで「投入」と「開始」を別の操作として扱える。
// ════════════════════════════════════════════════════════════════════
function createWallet({ budget, price } = CFG.money) {
  let cash = budget, credits = 0, spent = 0;
  return {
    get cash() { return cash; }, get credits() { return credits; }, get spent() { return spent; },
    get broke() { return cash < price && credits === 0; },
    insert(yen = price) {            // 硬貨投入。足りなければ何もしない
      if (cash < yen) return false;
      cash -= yen; spent += yen; credits += Math.floor(yen / price); return true;
    },
    consume() { if (credits <= 0) return false; credits--; return true; }, // プレイ開始時に1消費
    refill() { cash = budget; credits = 0; spent = 0; },
  };
}

function createClaw(phys, wallet) {
  const { R, world, claw } = phys, k = CFG.claw;
  const hub = claw.hub.body;
  const target = { x: k.home.x, y: k.topY, z: k.home.z }; // ハブの目標位置
  let state = 'IDLE', timer = 0;

  // ── アクチュエータ（物理への唯一の出口）──────────────────────────
  function setGrip(angle, torque) {
    for (const f of claw.fingers) {
      f.joint.configureMotorPosition(angle, k.motorStiffness, k.motorDamping);
      f.joint.setMotorMaxForce(torque);      // ← UFOキャッチャーの「アームの強さ」の正体
      f.e.body.wakeUp();
    }
  }
  // キネマティック剛体は「次ステップの位置」を予約する。速度は位置差分から自動算出され、
  // 接触する動的剛体へ正しく運動量が伝わる（setTranslation でワープさせるとそうならない）
  function driveHub(dt) {
    const p = hub.translation(), d = V.sub(target, p);
    const maxXZ = k.speedXZ * dt, maxY = k.speedY * dt;
    const step = { x: clamp(d.x, maxXZ), y: clamp(d.y, maxY), z: clamp(d.z, maxXZ) };
    hub.setNextKinematicTranslation(V.add(p, step));
    return V.len(d) < 1e-3;                  // 到着したか
  }
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  // 降下停止判定: ハブ直下へレイを飛ばす（クエリパイプライン）。アームのグループは除外
  function clearanceBelow() {
    const p = hub.translation();
    const ray = new R.Ray({ x: p.x, y: p.y - k.hubHalfH - 0.001, z: p.z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, 5, true, undefined, GROUPS.ray);
    return hit ? hit.timeOfImpact : Infinity;
  }
  // 左右の移動範囲: 壁から 0.2、2本爪は開いたアームがガラスに当たらないだけ空ける
  const { box } = CFG, mx = Math.max(0.2, armGeom().reach + 0.03), lim = { x0: -box.hx + mx, x1: box.hx - mx, z0: -box.hz + (box.shelf ?? 0) + 0.2, z1: box.hz - 0.2 };

  // ── 状態表 ───────────────────────────────────────────────────────
  //   input = { b1, b2 }（押しっぱなし中 true）。実機同様: ①横 → ②奥 の一回きり操作
  const S = {
    IDLE:     { enter: () => setGrip(k.closeAngle * 0.3, CFG.play.grip), update: (i) => i.b1 && wallet.consume() && 'MOVE_X' }, // クレジットがあるときだけ開始
    MOVE_X:   { update: (i) => { if (!i.b1) return 'WAIT_Z'; target.x = Math.min(lim.x1, target.x + k.speedXZ * i.dt); } },
    WAIT_Z:   { update: (i) => i.b2 && 'MOVE_Z' },
    MOVE_Z:   { update: (i) => { if (!i.b2) return 'OPEN'; target.z = Math.max(lim.z0, target.z - k.speedXZ * i.dt); } },
    OPEN:     { enter: () => setGrip(k.openAngle, CFG.play.grip), update: () => timer > 0.7 && 'DESCEND' },
    DESCEND:  { enter: () => { target.y = k.minY; },
                update: () => { const c = clearanceBelow(), y = hub.translation().y;
                  if (c < k.stopGap || y <= k.minY + 1e-3) { target.y = y; return 'GRAB'; } } },
    GRAB:     { enter: () => setGrip(k.closeAngle, CFG.play.grip), update: () => timer > 1.0 && 'LIFT' },
    LIFT:     { enter: () => { target.y = k.topY; }, update: (i) => i.arrived && 'WEAKEN' },
    // 上昇しきった瞬間に保持力へ落とす ─ いわゆる「確率機」のアーム弱化を物理で再現
    WEAKEN:   { enter: () => setGrip(k.closeAngle, CFG.play.grip * CFG.play.hold), update: () => timer > 0.5 && 'RETURN' },
    RETURN:   { enter: () => { target.x = k.home.x; target.z = k.home.z; }, update: (i) => i.arrived && 'RELEASE' },
    RELEASE:  { enter: () => setGrip(k.openAngle, CFG.play.grip), update: () => timer > 1.2 && 'IDLE' },
  };

  function go(next) { state = next; timer = 0; S[state].enter?.(); }
  go('IDLE');
  return {
    get state() { return state; },
    // 物理1ステップごとに呼ぶ（固定刻み）。描画フレームごとではない点が重要
    tick(input, dt) {
      timer += dt;
      const arrived = driveHub(dt);
      const next = S[state].update({ ...input, dt, arrived });
      if (next) go(next);
    },
  };
}

// ════════════════════════════════════════════════════════════════════
// §4 SIMULATION LOOP ─ 固定タイムステップ + 状態補間
//   描画は可変fps、物理は固定 dt。余り時間 acc を持ち越し、
//   描画時は「前ステップ ↔ 現ステップ」を alpha=acc/dt で補間して滑らかに見せる。
//   参考: Glenn Fiedler "Fix Your Timestep!"
// ════════════════════════════════════════════════════════════════════
function createLoop(phys, ctrl, input) {
  let acc = 0, steps = 0, score = 0;
  const stats = { stepsPerFrame: 0, physMs: 0 };
  function stepOnce() {
    for (const e of phys.entities) if (e.alive) e.prev = e.curr;   // 1) 前状態を退避
    ctrl.tick(input, CFG.dt);                                       // 2) 制御（アクチュエータ入力）
    phys.world.step();                                              // 3) 積分（WASM内）
    for (const e of phys.entities) if (e.alive && !e.body?.isSleeping()) phys.snapshot(e); // 4) 新状態を取得（眠った剛体は前回のまま）
    for (const p of phys.prizes) if (p.alive && p.curr.p.y < CFG.winY) { // 5) ゲームルール判定
      phys.despawn(p); score++; phys.events.push({ type: 'win', name: p.name, score });
    }
    steps++;
  }
  return {
    stats, get score() { return score; }, get steps() { return steps; },
    stepOnce,
    // frameDt 秒ぶん進めて、描画補間係数 alpha を返す
    advance(frameDt) {
      acc += Math.min(frameDt, CFG.dt * CFG.maxSubSteps);  // 長いタブ休止で暴走しない
      const t0 = performance.now(); let n = 0;
      while (acc >= CFG.dt) { stepOnce(); acc -= CFG.dt; n++; }
      stats.stepsPerFrame = n; stats.physMs = performance.now() - t0;
      return acc / CFG.dt;
    },
  };
}
