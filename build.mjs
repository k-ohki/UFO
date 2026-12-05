// src/template.html の /*SIM*/ を「景品パック + src/sim.js」で置き換えて、単一ファイルの index.html を作る。
// 物理層(sim.js)を別ファイルに保つのは、Node.js からも同じコードをテストするため。
// 景品パック: prizes/<id>/ の当たり判定データ（JSON）。GLB 本体は埋め込まず、実行時に prizes/ から読む。
import fs from 'node:fs';
import { loadPrizePack } from './tools/prize-pack.mjs';
const pack = loadPrizePack();
const t = fs.readFileSync('src/template.html', 'utf8'), s = fs.readFileSync('src/sim.js', 'utf8');
const sim = `// 景品パック（tools/prize-pack.mjs が prizes/ から生成）\nconst PRIZE_PACK = ${JSON.stringify(pack)};\n\n${s.trim()}`;
fs.writeFileSync('index.html', t.replace('/*SIM*/', () => sim));
console.log(`index.html を生成しました（prizes/ の景品 ${pack.length} 個）`);
