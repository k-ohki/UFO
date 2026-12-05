// prizes/<id>/prize.json (+ collider.json) をまとめて PRIZE_PACK（景品カタログへの追加分）にする。
// build.mjs（index.html に埋め込む）と test/load-sim.mjs（Node で物理を回す）の両方がこれを使うので、
// ブラウザとテストで同じ景品データになる。GLB 本体は読まない（物理には当たり判定だけあればよい）。
import fs from 'node:fs';
import path from 'node:path';

export const PRIZES_DIR = new URL('../prizes/', import.meta.url);
export const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const PHYS = ['ball', 'capsule', 'cylinder', 'cuboid', 'hull'], DECO = ['cone', 'torus'];

// マニフェストを1つ読んで検査する。問題は errors に文字列で積む（例外にしない＝全部まとめて報告できる）
export function readPrize(id, dir = PRIZES_DIR) {
  const base = new URL(id + '/', dir), errors = [], warns = [];
  const read = (f) => JSON.parse(fs.readFileSync(new URL(f, base), 'utf8'));
  let m;
  try { m = read('prize.json'); } catch (e) { return { id, errors: ['prize.json を読めません: ' + e.message], warns }; }
  if (!ID_RE.test(id)) errors.push(`フォルダ名 "${id}" は英小文字・数字・- のみ`);
  if (m.id !== id) errors.push(`id "${m.id}" がフォルダ名 "${id}" と一致しません`);
  if (!m.name) errors.push('name がありません');
  if (!(m.size > 0.03 && m.size < 0.6)) errors.push('size は 0.03〜0.6 [m]（標準台の1倍の大きさ）');
  if (!m.source?.license) errors.push('source.license がありません（SPDX 表記。例: CC0-1.0）');
  if (!m.source?.generator) warns.push('source.generator が空です（何で作ったかを残すと再生成しやすい）');
  let parts = m.parts, bounds = null;
  if (!parts) {
    try { const c = read('collider.json'); parts = c.parts; bounds = c.bounds; }
    catch { errors.push('parts も collider.json もありません（pnpm prize:add で生成）'); }
  }
  if (parts) {
    const phys = parts.filter((p) => !p[3]?.deco);
    if (!phys.length) errors.push('当たり判定のパーツ（deco でないもの）が1つもありません');
    if (phys.length > 24) errors.push(`当たり判定のパーツが多すぎます (${phys.length} > 24)`);
    for (const p of parts) {
      if (![...PHYS, ...DECO].includes(p[0])) errors.push(`未対応の形状 "${p[0]}"`);
      if (DECO.includes(p[0]) && !p[3]?.deco) errors.push(`${p[0]} は見た目専用です。{ "deco": true } を付けてください`);
      if (!Array.isArray(p[1]) || !Array.isArray(p[2]) || p[2].length !== 3) errors.push(`パーツ ${JSON.stringify(p).slice(0, 60)} の形式が不正`);
    }
  }
  if (m.model) {
    const f = new URL(m.model, base);
    if (!fs.existsSync(f)) errors.push(`model "${m.model}" がありません`);
    else if (fs.statSync(f).size > 1.5e6) errors.push(`model が大きすぎます (${(fs.statSync(f).size / 1e6).toFixed(2)}MB > 1.5MB)`);
  }
  return {
    id, errors, warns, manifest: m,
    // 景品カタログ1件ぶん（sim.js の CATALOG と同じ形）
    entry: {
      id, name: m.name, size: m.size, color: m.color ?? '#c9ced6', parts: parts ?? [], densityScale: m.densityScale, upright: m.upright,
      machines: m.machines, bounds, model: m.model ? `prizes/${id}/${m.model}` : undefined,
    },
  };
}

export function listPrizeIds(dir = PRIZES_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir.pathname, d.name, 'prize.json')))
    .map((d) => d.name).sort();
}

// 壊れた景品は混ぜずに警告だけ出す（1つの不良で台全体が起動しなくなるのを防ぐ）
export function loadPrizePack({ quiet = false } = {}) {
  const pack = [];
  for (const id of listPrizeIds()) {
    const r = readPrize(id);
    if (r.errors.length) { if (!quiet) console.warn(`[prize] ${id} をスキップ: ${r.errors.join(' / ')}`); continue; }
    pack.push(r.entry);
  }
  return pack;
}
