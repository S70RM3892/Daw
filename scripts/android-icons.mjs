// Regenerates the Android launcher icons and splash images from the logo. Needs Playwright:
//   node scripts/android-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const res = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../android/app/src/main/res');
const BG = '#14161a';
// The five level bars of the logo, on a 64 x 64 grid.
const BARS = [[10, 26, 12], [20, 16, 32], [30, 22, 20], [40, 10, 44], [50, 24, 16]]
  .map(([x, y, h]) => `<rect x="${x}" y="${y}" width="6" height="${h}" rx="3"/>`).join('');
/** scale: share of the canvas the logo occupies. shape: rect | circle | none (transparent). */
const svg = (w, h, scale, shape) => {
  const s = (Math.min(w, h) * scale) / 64;
  const bg = shape === 'circle' ? `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2}" fill="${BG}"/>`
    : shape === 'rect' ? `<rect width="${w}" height="${h}" rx="${shape === 'rect' && w === h ? w * 0.2 : 0}" fill="${BG}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bg}<g fill="#5b9cff" transform="translate(${w / 2 - 32 * s} ${h / 2 - 32 * s}) scale(${s})">${BARS}</g></svg>`;
};

const browser = await chromium.launch();
const page = await browser.newPage();
const shot = async (file, w, h, markup, opaque) => {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<body style="margin:0;background:${opaque ? BG : 'transparent'}">${markup}</body>`);
  await page.screenshot({ path: path.join(res, file), omitBackground: !opaque });
};
for (const [dpi, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  await shot(`mipmap-${dpi}/ic_launcher.png`, 48 * k, 48 * k, svg(48 * k, 48 * k, 0.9, 'rect'));
  await shot(`mipmap-${dpi}/ic_launcher_round.png`, 48 * k, 48 * k, svg(48 * k, 48 * k, 0.72, 'circle'));
  await shot(`mipmap-${dpi}/ic_launcher_foreground.png`, 108 * k, 108 * k, svg(108 * k, 108 * k, 0.5, 'none')); // inside the adaptive-icon safe zone
}
for (const dir of fs.readdirSync(res).filter((d) => d.startsWith('drawable'))) {
  const file = path.join(res, dir, 'splash.png');
  if (!fs.existsSync(file)) continue;
  const b = fs.readFileSync(file);
  const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)]; // PNG IHDR
  await shot(`${dir}/splash.png`, w, h, svg(w, h, 0.3, 'none'), true);
}
await browser.close();
console.log('icons written');
