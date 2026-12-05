// 景品の検査: pnpm prize:check [id ...]（省略で prizes/ の全部）
//   1. マニフェストの形式・ライセンス・ファイルサイズ（tools/prize-pack.mjs の readPrize）
//   2. 当たり判定の大きさが見た目と大きくズレていないか
//   3. 落下テスト: 各台に1個だけ置いて開店準備(settle)を回し、床を抜けず・取り出し口に落ちず・眠るか
import { fileURLToPath } from 'node:url';
import { readPrize, listPrizeIds } from './prize-pack.mjs';
import { loadSim } from '../test/load-sim.mjs';

export async function checkPrize(id, { seeds = 3 } = {}) {
  const r = readPrize(id), log = (s) => console.log(`  ${s}`);
  console.log(`■ ${id}${r.manifest?.name ? `（${r.manifest.name}）` : ''}`);
  for (const w of r.warns) log('△ ' + w);
  if (r.errors.length) { for (const e of r.errors) log('✗ ' + e); return false; }
  let ok = true;
  // 2. 外接箱の比較（collider.json に bounds があるとき = GLB から生成したとき）
  const b = r.entry.bounds;
  if (b) {
    const ext = (x) => x.max.map((v, k) => v - x.min[k]), em = ext(b.model), ec = ext(b.collider);
    const ratio = ec.map((v, k) => v / em[k]), txt = ratio.map((x) => x.toFixed(2)).join(' / ');
    if (ratio.some((x) => x > 1.3 || x < 0.4)) { log(`✗ 当たり判定と見た目の大きさが合いません（x/y/z 比 ${txt}）`); ok = false; }
    else if (ratio.some((x) => x < 0.7)) log(`△ 当たり判定が見た目より小さい軸があります（x/y/z 比 ${txt}）。細い部分は掴めません`);
    else log(`○ 当たり判定の大きさ 見た目比 ${txt}`);
  }
  // 3. 落下テスト（この景品だけを入れたパックで物理層を読み込む）
  const { RAPIER, CFG, MACHINES, applyMachine, createPhysics } = await loadSim({ pack: [r.entry] });
  for (const mid of Object.keys(MACHINES)) {
    if (r.entry.machines && !r.entry.machines.includes(mid)) continue;
    let alive = 0, asleep = 0, mass = 0, bad = '';
    for (let seed = 1; seed <= seeds; seed++) {
      applyMachine(mid);
      CFG.lineup = CFG.lineup.filter((l) => l.kind === id); delete CFG.prize.pick;
      let phys;
      try { phys = createPhysics(RAPIER, seed); } catch (e) { bad = e.message; break; }
      const p = phys.prizes[0];
      if (p.alive && p.curr.p.y > -0.05) { alive++; asleep += p.body.isSleeping(); mass = p.body.mass(); }
      phys.world.free();
    }
    if (bad) { log(`✗ ${mid}: 物理の生成に失敗 ${bad}`); ok = false; continue; }
    const msg = `${mid}: 落下テスト ${alive}/${seeds} 残った・${asleep}/${seeds} 静止 / 質量 ${mass.toFixed(2)}kg（×${CFG.prizeScale}倍）`;
    if (alive < seeds) { log('✗ ' + msg + ' ← 床を抜けたか取り出し口に落ちた'); ok = false; }
    else log((asleep < seeds ? '△ ' : '○ ') + msg);
  }
  return ok;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ids = process.argv.slice(2).length ? process.argv.slice(2) : listPrizeIds();
  if (!ids.length) console.log('prizes/ に景品がありません');
  let ok = true;
  for (const id of ids) ok = (await checkPrize(id)) && ok;
  console.log(ok ? '\nOK' : '\nNG');
  process.exit(ok ? 0 : 1);
}
