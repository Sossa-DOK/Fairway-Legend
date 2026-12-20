#!/usr/bin/env node
// Checks every hole of a course: warnings, length, and how a field of 160 bots scores on it.
// Optional: --png out.png draws all the holes side by side (top-down, 2 px a yard).
//   node web/tools/course-check.js tidewater [--png /tmp/course.png] [--hole 3]
const FL = require('../src/core.js');
require('../src/courses.js');
const zlib = require('zlib'), fs = require('fs');
const args = process.argv.slice(2), id = args[0] || 'tidewater';
const c = FL.COURSES[id]; if (!c) { console.error('No course ' + id + '. Have: ' + Object.keys(FL.COURSES).join(', ')); process.exit(1); }
const only = args.indexOf('--hole') >= 0 ? Number(args[args.indexOf('--hole') + 1]) : 0;
let par = 0, len = 0, bad = 0;
const holes = [];
c.holes.forEach((spec, i) => {
  if (only && only !== i + 1) return;
  const h = FL.getHole(FL.courseKey(id, i), 1); holes.push(h);
  const f = FL.botRounds(h, 160, FL.hashStr(spec.id + ':bot'));
  let sum = 0, holed = 0; for (const v of f) { sum += Math.min(v, FL.MAX_STROKES); if (v <= FL.MAX_STROKES) holed++; }
  const avg = sum / f.length, warn = FL.checkHole(h);
  const ok = avg >= h.par - 0.3 && avg <= h.par + 1.4 && holed / f.length > 0.95 && !warn.length;
  if (!ok) bad++;
  par += h.par; len += h.len;
  console.log(`${String(i + 1).padStart(2)} ${(spec.name || '').padEnd(16)} par ${h.par} ${String(h.len).padStart(3)} yd  wind ${String(h.wind.mph).padStart(2)}  bots ${avg.toFixed(2)} (${Math.round(100 * holed / f.length)}% holed) ${ok ? '' : ' <-- check'} ${warn.join(' ')}`);
});
console.log(`Par ${par}, ${len} yd. ${bad ? bad + ' hole(s) to check.' : 'All holes pass.'}`);
// fingerprint of the painted grids and a bot round on each hole: compare across machines and browsers
let fp = 2166136261 >>> 0;
for (const h of holes) {
  for (let i = 0; i < h.grid.length; i++) fp = Math.imul(fp ^ h.grid[i], 16777619) >>> 0;
  for (const v of FL.botRounds(h, 5, 7)) fp = Math.imul(fp ^ v, 16777619) >>> 0;
}
console.log('Fingerprint', FL.PHYS_VERSION, fp.toString(16));
const pi = args.indexOf('--png');
if (pi >= 0) {
  const PX = 2, gap = 6, PAL = { 0: [36, 80, 44], 1: [63, 123, 48], 2: [98, 173, 65], 3: [134, 211, 94], 4: [236, 217, 160], 5: [59, 127, 214], 6: [108, 184, 74], 7: [111, 189, 75], 9: [150, 140, 120] };
  const Wt = holes.reduce((a, h) => a + h.W * PX + gap, 0), Ht = Math.max(...holes.map(h => h.H)) * PX;
  const img = Buffer.alloc(Wt * Ht * 3, 20);
  let ox = 0;
  for (const h of holes) {
    for (let y = 0; y < h.H * PX; y++) for (let x = 0; x < h.W * PX; x++) {
      let col = PAL[h.grid[Math.floor(y / PX) * h.W + Math.floor(x / PX)]];
      const gx = x / PX, gy = y / PX;
      if (Math.abs(gx - h.pin.x) < 1.2 && Math.abs(gy - h.pin.y) < 1.2) col = [255, 60, 50];
      if (Math.abs(gx - h.centerX(gy)) < 0.5 && gy < h.teeY && gy > h.greenY) col = [255, 255, 255];
      const i = (y * Wt + ox + x) * 3; img[i] = col[0]; img[i + 1] = col[1]; img[i + 2] = col[2];
    }
    ox += h.W * PX + gap;
  }
  const raw = Buffer.alloc((Wt * 3 + 1) * Ht);
  for (let y = 0; y < Ht; y++) { raw[y * (Wt * 3 + 1)] = 0; img.copy(raw, y * (Wt * 3 + 1) + 1, y * Wt * 3, (y + 1) * Wt * 3); }
  const crc = b => { let c2 = ~0; for (const v of b) { c2 ^= v; for (let k = 0; k < 8; k++) c2 = (c2 >>> 1) ^ (0xEDB88320 & -(c2 & 1)); } return ~c2 >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([l, td, cr]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(Wt, 0); ihdr.writeUInt32BE(Ht, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(args[pi + 1], Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  console.log('Wrote ' + args[pi + 1]);
}
process.exit(bad ? 2 : 0);
