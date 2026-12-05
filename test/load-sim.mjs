// src/sim.js（§0〜§4: 描画に依存しない層）を Node.js で読み込むヘルパー。
// ブラウザでは index.html に埋め込まれる同じコードを、ここでは関数として評価して取り出す。
// pack: 景品パック（省略時は prizes/ から読む。build.mjs と同じデータ）
import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { loadPrizePack } from '../tools/prize-pack.mjs';

export async function loadSim({ pack = loadPrizePack({ quiet: true }) } = {}) {
  await RAPIER.init();
  const src = fs.readFileSync(new URL('../src/sim.js', import.meta.url), 'utf8');
  const sim = new Function('performance', 'PRIZE_PACK', `${src}
return { CFG, MACHINES, applyMachine, createPhysics, createWallet, createClaw, createLoop };`)(performance, pack);
  return { RAPIER, ...sim };
}
