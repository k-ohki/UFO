// 行末コメントにコードが飲み込まれていないかの検査。
//   設定行の途中に「// 説明」を差し込むと、その後ろの `prizeScale: 3,` などが黙ってコメントになり、
//   既定値に戻ってしまう（実際に BIG 台の景品の倍率・配置方法がこれで無効になった）。
//   コメントの中に「名前: 値,」（値が数値・文字列・配列・オブジェクト・真偽値）が並んでいたら失敗にする。
import fs from 'node:fs';

const files = ['src/sim.js', 'src/template.html', 'build.mjs', ...fs.readdirSync('tools').filter((f) => f.endsWith('.mjs')).map((f) => 'tools/' + f)];
const re = /\/\/.*?\b[A-Za-z_$][\w$]*: *(?:-?\d|'|"|\[|\{|true\b|false\b)[^,]*,/;
let bad = 0;
for (const f of files) fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
  // 文字列中の "//"（URL など）は対象外: コメント開始より前に引用符が奇数個あれば文字列の中とみなす
  const at = line.indexOf('//'); if (at < 0) return;
  const before = line.slice(0, at);
  if ((before.match(/'/g) ?? []).length % 2 || (before.match(/"/g) ?? []).length % 2 || (before.match(/`/g) ?? []).length % 2) return;
  if (re.test(line.slice(at))) { console.log(`${f}:${i + 1}: コメントの中に設定値があります → ${line.trim().slice(0, 120)}`); bad++; }
});
console.log(bad ? `\nNG: ${bad} 件` : 'OK: コメントに飲み込まれた設定はありません');
process.exit(bad ? 1 : 0);
