// ヘッドレス把持テスト: 一番高い位置の景品の真上へ①②を押す時間を計算して「正確に狙った」1プレイを
// seed ごとに再現し、持ち上がったか・獲得できたかを集計する。物理パラメータ調整の回帰テスト用。
//   使い方: node test/grab-test.mjs [機種=big] [試行数=8] [掴む力] [保持率] [アーム本数=2]
//   ONLY=<景品id> を付けると prizes/ のその景品だけを3個並べて測る（新しい景品の掴みやすさ確認）
import { loadSim } from './load-sim.mjs';

const { RAPIER, CFG, applyMachine, createPhysics, createWallet, createClaw, createLoop } = await loadSim();
const [machine = 'big', triesArg = '8', gripArg, holdArg, armsArg] = process.argv.slice(2);
applyMachine(machine, armsArg ? { claw: { fingers: +armsArg } } : {});
const only = process.env.ONLY;
if (only) { CFG.lineup = [{ kind: only, n: 3, scale: CFG.prizeScale }]; delete CFG.prize.pick; }
if (gripArg) CFG.play.grip = +gripArg;
if (holdArg) CFG.play.hold = +holdArg;

const res = { tries: 0, lifted: 0, won: 0 }, cost = {};
for (let seed = 1; seed <= +triesArg; seed++) {
  const phys = createPhysics(RAPIER, seed);
  const input = { b1: false, b2: false }, wallet = createWallet();
  const ctrl = createClaw(phys, wallet), loop = createLoop(phys, ctrl, input);
  const k = CFG.claw;
  const target = phys.prizes
    .filter((p) => p.alive && p.curr.p.x > k.home.x + 0.05 && p.curr.p.z < k.home.z - 0.05)
    .sort((a, b) => b.curr.p.y - a.curr.p.y)[0];
  if (!target) continue;
  wallet.insert();
  const tx = (target.curr.p.x - k.home.x) / k.speedXZ, tz = (k.home.z - target.curr.p.z) / k.speedXZ;
  let t = 0, lifted = false, seen = new Set();
  for (let i = 0; i < 25 / CFG.dt; i++, t += CFG.dt) {
    input.b1 = t < tx;
    input.b2 = t > tx + 0.2 && t < tx + 0.2 + tz;
    const t0 = performance.now(); loop.stepOnce();
    (cost[ctrl.state] ??= []).push(performance.now() - t0);
    seen.add(ctrl.state);
    if ((ctrl.state === 'LIFT' || ctrl.state === 'WEAKEN') && phys.prizes.some((p) => p.alive && p.curr.p.y > 0.8)) lifted = true;
    if (ctrl.state === 'IDLE' && seen.has('RELEASE')) break;
  }
  res.tries++; res.lifted += lifted; res.won += loop.score;
  console.log(`seed ${seed}: ${target.name} 持ち上げ=${lifted ? '○' : '×'} 獲得=${loop.score}`);
}
console.log(`\n${machine} アーム${CFG.claw.fingers}本 掴む力=${CFG.play.grip} 保持率=${CFG.play.hold}`, res);
console.log('1ステップの平均[ms]:', Object.fromEntries(Object.entries(cost).map(([s, a]) => [s, +(a.reduce((x, y) => x + y) / a.length).toFixed(2)])));
