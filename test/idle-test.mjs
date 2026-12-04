// 開店準備(settle)後に全景品が眠り、待機中の物理コストがほぼゼロになることを確認する。
import { loadSim } from './load-sim.mjs';

const { RAPIER, applyMachine, createPhysics, createWallet, createClaw, createLoop } = await loadSim();
const machine = process.argv[2] ?? 'big';
applyMachine(machine);
let ok = true;
for (let seed = 1; seed <= 10; seed++) {
  const phys = createPhysics(RAPIER, seed);
  const loop = createLoop(phys, createClaw(phys, createWallet()), { b1: false, b2: false });
  const t0 = performance.now();
  for (let i = 0; i < 120; i++) loop.stepOnce();
  const ms = (performance.now() - t0) / 120;
  const awake = phys.prizes.filter((p) => p.alive && !(p.soft ? p.soft.isSleeping() : p.body.isSleeping())).length;
  console.log(`seed ${seed}: 起きている景品=${awake} 1ステップ=${ms.toFixed(2)}ms`);
  if (awake) ok = false;
}
if (!ok) { console.error('NG: 眠っていない景品があります'); process.exit(1); }
console.log('OK');
