// 景品のプレビュー画像: 正面・横・上から見たシルエット（景品の色）に、当たり判定（赤線）を重ねる。
// PR のレビューで「見た目と当たり判定がズレていないか」を一目で確かめるためのもの。GPU 不要の素朴なラスタライザ。
import sharp from 'sharp';

export async function renderPreview({ pos, idx, parts, out, color = '#c9ced6', W = 300 }) {
  // [横軸, 縦軸, 横軸の向き]: 正面(+zから) / 横(+xから) / 上(+yから、手前が下)
  const views = [[0, 1, 1], [2, 1, -1], [0, 2, 1]];
  const img = Buffer.alloc(W * 3 * W * 4, 255);
  let ext = 0; for (const v of pos) ext = Math.max(ext, Math.abs(v));
  const k = (W * 0.42) / (ext || 1), hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const fill = hex(color).map((c) => Math.round(c * 0.75 + 255 * 0.25));
  const put = (px, py, rgb, panel, a = 1) => {
    if (px < 0 || py < 0 || px >= W || py >= W) return;
    const i = ((py | 0) * W * 3 + panel * W + (px | 0)) * 4;
    for (let c = 0; c < 3; c++) img[i + c] = Math.round(img[i + c] * (1 - a) + rgb[c] * a);
  };
  const line = (x0, y0, x1, y1, rgb, panel, a = 1) => {
    const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
    for (let i = 0; i <= n; i++) put(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, rgb, panel, a);
  };
  views.forEach(([u, v, su], panel) => {
    const P = (p) => [W / 2 + su * p[u] * k, panel === 2 ? W / 2 + p[v] * k : W / 2 - p[v] * k];
    // メッシュのシルエット: 三角形を塗りつぶす（重なりは同じ色なので奥行き判定は不要）
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => P(pos.slice(idx[t + j] * 3, idx[t + j] * 3 + 3)));
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(W - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(d) < 1e-9) continue;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const w1 = ((x + 0.5 - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y + 0.5 - a[1])) / d;
        const w2 = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (x + 0.5 - a[0]) * (b[1] - a[1])) / d;
        if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) put(x, y, fill, panel);
      }
    }
    // 当たり判定（赤）
    const red = [226, 30, 60];
    for (const [shape, dims, at, opt] of parts) {
      if (opt?.deco) continue;
      if (shape === 'ball') {
        const [cx, cy] = P(at), r = dims[0] * k;
        for (let i = 0; i < 180; i++) { const t0 = (i / 180) * 2 * Math.PI, t1 = ((i + 1) / 180) * 2 * Math.PI;
          line(cx + r * Math.cos(t0), cy + r * Math.sin(t0), cx + r * Math.cos(t1), cy + r * Math.sin(t1), red, panel); }
      } else if (shape === 'hull') {
        const ix = opt.idx, q = (i) => P([dims[i * 3] + at[0], dims[i * 3 + 1] + at[1], dims[i * 3 + 2] + at[2]]);
        for (let t = 0; t < ix.length; t += 3) for (let j = 0; j < 3; j++) { const p0 = q(ix[t + j]), p1 = q(ix[t + (j + 1) % 3]); line(...p0, ...p1, red, panel, 0.35); }
      }
    }
    line(panel ? 0 : -1, 0, 0, W - 1, [220, 220, 220], panel);
  });
  const label = Buffer.from(`<svg width="${W * 3}" height="${W}" xmlns="http://www.w3.org/2000/svg" font-family="sans-serif" font-size="14" fill="#555">
    ${['front (x→ y↑)', 'side (-z→ y↑)', 'top (x→ z↓)'].map((t, i) => `<text x="${i * W + 8}" y="18">${t}</text>`).join('')}
    <text x="8" y="${W - 8}" fill="#e21e3c">red = collider</text></svg>`);
  await sharp(img, { raw: { width: W * 3, height: W, channels: 4 } }).composite([{ input: label }]).png().toFile(out.pathname ?? out);
}
