// Renders the app icon (app/icons/icon.svg: "Kit / chen" in two lines, Hanken Grotesk 800 as
// outlines, white on the app's red) to the PNG sizes iOS and Android want. Full-bleed squares:
// iOS rounds them itself. Android may cut the maskable one to a circle, so its word is smaller.
//   npm run icons
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';

const out = new URL('../app/icons/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', out), 'utf8');
const small = svg.replace(/(<rect [^>]*>)(.*)(<\/svg>)/s, '$1<g transform="translate(512 512) scale(.8) translate(-512 -512)">$2</g>$3');
for (const [name, size, source] of [['icon-180.png', 180, svg], ['icon-192.png', 192, svg], ['icon-512.png', 512, svg], ['icon-512-maskable.png', 512, small]]) {
  const png = new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(new URL(name, out), png);
  console.log(name, png.length, 'bytes');
}
