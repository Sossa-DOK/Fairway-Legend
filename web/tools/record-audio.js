// Renders the game's sounds offline (no speakers needed) into short demo clips.
// Usage: node web/tools/record-audio.js [outDir]   (needs Playwright's Chromium and ffmpeg for MP3; WAV otherwise)
// Each clip is made by AU.render in the built page, so it is exactly what the game plays.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../media/audio'));
fs.mkdirSync(out, { recursive: true });

// [name, seconds, page script: (api, ctx) => schedule sounds]
const CLIPS = [
  ['strikes-by-club', 7.5, `const t = [0.2, 1.4, 2.6, 3.8, 5.0, 6.2];
    [[0,'tee'],[1,'fair'],[3,'fair'],[5,'fair'],[7,'fair']].forEach(([c, lie], i) => api.FX.hit(t[i], { c, q: 0, p: 100, lie }));
    api.FX.putt(t[5], { p: 500 });`],
  ['strike-quality-driver', 5.2, `[0, 0.15, 0.5, 1.2].forEach((q, i) => api.FX.hit(0.2 + i * 1.2, { c: 0, q, p: 100, lie: 'tee' }));`],
  ['strike-spin-and-lie', 7.4, `api.FX.hit(0.2, { c: 4, q: 0, sy: -3, p: 95, lie: 'fair' }); api.FX.hit(1.4, { c: 4, q: 0, sy: 3, p: 95, lie: 'fair' });
    api.FX.hit(2.6, { c: 4, q: 0.1, p: 95, lie: 'rough' }); api.FX.hit(3.8, { c: 7, q: 0.1, p: 80, lie: 'sand' }); api.FX.hit(5.0, { c: 0, q: 0.3, p: 108, lie: 'tee' }); api.FX.hit(6.2, { c: 6, q: 0, p: 70, lie: 'fair' });`],
  ['landings', 7.2, `api.FX.land(0.2, { k: 1, s: 'fair' }); api.FX.land(0.75, { k: 0.6, s: 'fair' }); api.FX.land(1.6, { k: 0.8, s: 'green' }); api.FX.land(2.4, { k: 0.8, s: 'rough' });
    api.FX.sand(3.2); api.FX.trees(4.2); api.FX.splash(5.6);`],
  ['putt-roll-cup', 4.2, `api.FX.putt(0.2, { p: 400 });
    // the roll: a loop that slows down, as the game drives it from the ball's speed
    const src = ctx.createBufferSource(); src.buffer = api.B.roll(); src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; const g = ctx.createGain(); src.connect(f); f.connect(g); g.connect(api.sfxBus);
    for (let i = 0; i <= 50; i++) { const t = 0.22 + i * 0.05, sp = Math.max(0, 1 - i / 52) * 0.7; g.gain.setValueAtTime(0.3 * (0.12 + 0.88 * sp), t); f.frequency.setValueAtTime(650 * (0.6 + 0.6 * sp), t); src.playbackRate.setValueAtTime(0.55 + 0.75 * sp, t); }
    g.gain.setValueAtTime(0.0001, 2.75); src.start(0.22); src.stop(2.8);
    api.FX.cup(2.75);`],
  ['crowd', 11, `api.FX.applause(0.2, { n: 0.4 }); api.FX.ooh(3.6); api.FX.groan(5.4); api.FX.fanfare(7.2, { big: true }); api.FX.applause(7.4, { n: 1 });`],
  ['menu-and-meter', 3, `api.FX.blip(0.2); api.FX.blip(0.4); api.FX.select(0.7); api.FX.back(1.1); api.FX.tick(1.6, { n: 1 }); api.FX.tick(2.0, { n: 2 }); api.FX.error(2.4);`],
  ['music', 30, `let s = 0; for (let t = 0.1; t < 29.5; t += api.step) api.scheduleStep(s++, t);`],
  ['music-second-pass', 15, `let s = 128; for (let t = 0.1; t < 14.5; t += api.step) api.scheduleStep(s++, t);`],
  ['course-ambience', 16, `const n = api.windBed(0, 14); [3, 8, 12].forEach(t => api.gust(n, t)); n.s.stop(16); n.m.stop(16);
    [[1.5, 0], [4.5, 1], [7.5, 2], [10, 0], [13, 1]].forEach(([t, k]) => api.bird(t, k));
    api.buf(api.B.far(), 9, 0.18, { bus: api.ambBus, lp: 1400, send: 0 });`],
];

function wav(chs, sr) {
  const n = chs[0].length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(chs[c][i] * 32767))), 44 + i * 4 + c * 2);
  return b;
}
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('file://' + path.resolve(__dirname, '../index.html'));
  const ffmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
  for (const [name, secs, src] of CLIPS) {
    const r = await page.evaluate(async ([secs, src]) => {
      const b = await AU.render(secs, new Function('api', 'ctx', src));
      const a = b.getChannelData(0), c = b.getChannelData(1); let pk = 0, ss = 0;
      for (let i = 0; i < a.length; i++) { pk = Math.max(pk, Math.abs(a[i])); ss += a[i] * a[i]; }
      return { l: Array.from(a), r: Array.from(c), peak: pk, rms: Math.sqrt(ss / a.length), sr: b.sampleRate };
    }, [secs, src]);
    const w = path.join(out, name + '.wav');
    fs.writeFileSync(w, wav([r.l, r.r], r.sr));
    let file = w;
    if (ffmpeg) { file = w.replace(/\.wav$/, '.mp3'); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', w, '-ac', '1', '-b:a', '64k', file]); fs.unlinkSync(w); }
    console.log(name.padEnd(24), 'peak', r.peak.toFixed(2), 'rms', r.rms.toFixed(3), path.relative(process.cwd(), file));
  }
  await browser.close();
})();
