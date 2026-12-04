// src/sim.js（§0〜§4: 描画に依存しない層）を Node.js で読み込むヘルパー。
// ブラウザでは index.html に埋め込まれる同じコードを、ここでは関数として評価して取り出す。
import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';

export async function loadSim() {
  await RAPIER.init();
  const src = fs.readFileSync(new URL('../src/sim.js', import.meta.url), 'utf8');
  const sim = new Function('performance', `${src}
return { CFG, MACHINES, applyMachine, createPhysics, createWallet, createClaw, createLoop };`)(performance);
  return { RAPIER, ...sim };
}
