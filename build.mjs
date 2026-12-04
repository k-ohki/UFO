// src/template.html の /*SIM*/ を src/sim.js で置き換えて、単一ファイルの index.html を作る。
// 物理層(sim.js)を別ファイルに保つのは、Node.js からも同じコードをテストするため。
import fs from 'node:fs';
const t = fs.readFileSync('src/template.html', 'utf8'), s = fs.readFileSync('src/sim.js', 'utf8');
fs.writeFileSync('index.html', t.replace('/*SIM*/', () => s.trim()));
console.log('index.html を生成しました');
