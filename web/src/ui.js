{
const { T, CLUBS, PUTTER, CARRY, TOTAL, PUTT, LIE_NAME } = FL;
const $ = id => document.getElementById(id);
const cv = $('cv'), cx = cv.getContext('2d');
const mv = $('meter'), mx = mv.getContext('2d');
const SW = 320, SH = 224, PX = 2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const LIEF = [0.55, 0.86, 1, 1, 0.62, 1, 1, 1];
const TAU = Math.PI * 2;

// ---------- storage (one browser only) ----------
const KEY = 'fld.v1';
let save = { results: {}, ticket: null };
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.results) save = s; } catch (e) {}
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) {} };

// ---------- state ----------
const TODAY = FL.holeNumberFor(new Date());
let G = null; // { n, ranked, h, st, art }
let mode = 'home';
let aim = 0, club = 0, anim = null, follow = 0, hold = 0;
let meter = { phase: 'idle', p: 0, power: 0, t0: 0 };
let putt = { range: 10 };
let view = null, intro = null;
let toastTimer = 0;

// ---------- palette + art ----------
const PAL = {
  [T.TREES]: ['#24502c', '#1f4826'], [T.ROUGH]: ['#3f7b30', '#3a722c'], [T.FAIR]: ['#62ad41', '#58a23a'],
  [T.GREEN]: ['#86d35e', '#7fcb58'], [T.SAND]: ['#ecd9a0', '#dfc98a'], [T.WATER]: ['#3b7fd6', '#3575c9'],
  [T.TEE]: ['#6cb84a', '#66b045'], [T.FRINGE]: ['#6fbd4b', '#69b546'],
};
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const PALRGB = {}; for (const k in PAL) PALRGB[k] = PAL[k].map(hex);
const nz = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) & 255; };
const rgba32 = (r, g, b) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const HAZE = [178, 214, 226], HAZE32 = rgba32(...HAZE);
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function renderGround(h) {
  const w = h.W * PX, hh = h.H * PX;
  const c = document.createElement('canvas'); c.width = w; c.height = hh;
  const g = c.getContext('2d'), img = g.createImageData(w, hh), d = img.data;
  const at = (px, py) => h.grid[Math.floor(py / PX) * h.W + Math.floor(px / PX)];
  for (let py = 0; py < hh; py++) for (let px = 0; px < w; px++) {
    const t = at(px, py), n = nz(px, py);
    let col;
    if (t === T.FAIR || t === T.TEE) col = PALRGB[t][Math.floor(py / 16) % 2];
    else if (t === T.GREEN) col = PALRGB[t][(Math.floor(px / 6) + Math.floor(py / 6)) % 2];
    else col = PALRGB[t][n < 90 ? 1 : 0];
    let [r, gg, b] = col;
    if (t === T.ROUGH && n > 245) { r += 18; gg += 22; b += 8; }
    if (t === T.TREES && n > 230) { r -= 10; gg -= 14; b -= 8; }
    if (t === T.SAND && n > 236) { r -= 30; gg -= 34; b -= 30; }
    if (t === T.WATER && n > 248 && py % 4 === 0) { r = 170; gg = 210; b = 250; }
    if (py > 0) { const up = at(px, py - 1); if (up !== t) {
      if (t === T.SAND || t === T.WATER) { r *= 0.72; gg *= 0.72; b *= 0.72; }
      else if (up === T.SAND || up === T.WATER) { r = r * 0.9 + 20; gg = gg * 0.9 + 20; b = b * 0.9 + 10; }
    } }
    const i = (py * w + px) * 4; d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = new Uint32Array(img.data.buffer.slice(0));
  const trees = [];
  for (let ty = 2; ty < h.H - 2; ty += 4) for (let tx = 2; tx < h.W - 2; tx += 4) {
    const n = nz(tx * 7, ty * 13), x = tx + (n % 3) - 1 + 0.5, y = ty + ((n >> 2) % 3) - 1 + 0.5, rad = 2.2 + (n % 5) * 0.35;
    const ok = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].every(([a, b]) => FL.terrainAt(h, x + a, y + b) === T.TREES);
    if (ok && n % 9 !== 0) trees.push({ x, y, rad, kind: n % 5 === 0 ? 1 : 0, sz: 0.85 + (n % 7) * 0.06 });
  }
  const disc = (x0, y0, r, col) => { g.fillStyle = col; for (let y = -r; y <= r; y++) { const hw = Math.floor(Math.sqrt(r * r - y * y)); g.fillRect(Math.round(x0 - hw), Math.round(y0 + y), hw * 2 + 1, 1); } };
  for (const t of trees) disc(t.x * PX, t.y * PX, Math.round(t.rad * PX), '#2c6a33');
  return { map: c, tex, tw: w, th: hh, trees };
}

function sprite(w, h, fn) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); fn(g); return c; }
function blob(g, cx0, cy0, rx, ry, col) { g.fillStyle = col; for (let y = -ry; y <= ry; y++) { const hw = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry)))); g.fillRect(cx0 - hw, cy0 + y, hw * 2 + 1, 1); } }
function treeSprite(kind, tint) {
  return sprite(32, 48, g => {
    g.fillStyle = '#4a3020'; g.fillRect(14, 30, 4, 18); g.fillStyle = '#6a4a2e'; g.fillRect(14, 30, 2, 18);
    if (kind === 0) {
      blob(g, 16, 22, 15, 15, '#163a1d'); blob(g, 16, 21, 14, 14, '#2a6430');
      blob(g, 12, 16, 9, 8, '#3a8240'); blob(g, 10, 13, 4, 3, '#5aa75a');
      blob(g, 21, 26, 6, 4, '#245a2a');
    } else {
      for (let i = 0; i < 4; i++) { const y = 4 + i * 8, hw = 5 + i * 3; g.fillStyle = '#163a1d'; for (let r = 0; r < 12; r++) { const ww = Math.round(hw * r / 12) + 1; g.fillRect(16 - ww, y + r, ww * 2, 1); } g.fillStyle = '#2f6b3c'; for (let r = 1; r < 11; r++) { const ww = Math.round(hw * r / 12); g.fillRect(16 - ww, y + r, ww, 1); } }
    }
    if (tint) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(${HAZE},${tint})`; g.fillRect(0, 0, 32, 48); }
  });
}
const TREE_SPR = [[treeSprite(0, 0), treeSprite(0, 0.35), treeSprite(0, 0.65)], [treeSprite(1, 0), treeSprite(1, 0.35), treeSprite(1, 0.65)]];

const SKY = ['#3a6fc8', '#4a80d2', '#5b90da', '#6ea0e0', '#84b2e6', '#9cc4ea', '#b2d6ea'];
const HILLS_W = 1024;
const HILL_FAR = new Float32Array(HILLS_W), HILL_NEAR = new Float32Array(HILLS_W);
for (let i = 0; i < HILLS_W; i++) {
  const a = i / HILLS_W * TAU;
  HILL_FAR[i] = 10 + 5 * Math.sin(a * 3 + 1) + 3 * Math.sin(a * 7 + 2) + 2 * Math.sin(a * 13);
  HILL_NEAR[i] = 4 + 2 * Math.sin(a * 11 + 0.5) + 1.5 * Math.sin(a * 29) + ((nz(i, 3) & 3) === 0 ? 1 : 0);
}
const CLOUDS = Array.from({ length: 9 }, (_, i) => ({ u: nz(i, 1) / 256, y: 8 + (nz(i, 2) % 34), w: 18 + (nz(i, 3) % 30) }));

// ---------- helpers ----------
const distTo = (st, h) => { const dx = h.pin.x - st.x, dy = h.pin.y - st.y; return Math.sqrt(dx * dx + dy * dy); };
const yd = v => Math.round(v) + ' yd';
const lieF = () => club === PUTTER ? 1 : LIEF[G.st.lie] * (club === 0 && G.st.lie !== T.TEE ? 0.9 : 1);
function scoreName(s, par, holed) {
  if (!holed) return 'Picked up';
  if (s === 1) return 'Hole in one';
  const d = s - par;
  return ({ '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', '0': 'Par', '1': 'Bogey', '2': 'Double bogey', '3': 'Triple bogey' })[d] || ('+' + d);
}
function toast(msg, ms) {
  const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms || 2200);
}
function readBreak() {
  const { h, st } = G;
  const dx = h.pin.x - st.x, dy = h.pin.y - st.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / d, uy = dy / d;
  const along = h.slope.x * ux + h.slope.y * uy, cross = h.slope.x * -uy + h.slope.y * ux;
  const word = v => Math.abs(v) < 0.35 ? 'slight ' : 'strong ';
  const a = Math.abs(along) < 0.12 ? 'Flat' : word(along) + (along > 0 ? 'downhill' : 'uphill');
  const c = Math.abs(cross) < 0.12 ? 'straight' : word(cross) + 'break ' + (cross > 0 ? 'left to right' : 'right to left');
  return a.charAt(0).toUpperCase() + a.slice(1) + ', ' + c;
}
let hudKey = '';
function hud() {
  if (!G) return;
  const { h, st } = G;
  const onGreen = club === PUTTER && (st.lie === T.GREEN || st.lie === T.FRINGE);
  const key = [G.kind, G.idx, G.ranked, st.strokes, st.lie, club, putt.range, Math.round(st.x * 10), mode].join();
  if (key === hudKey) return; hudKey = key;
  $('h-hole').textContent = holeTitle();
  $('h-stroke').textContent = st.done ? 'Done' : 'Shot ' + (st.strokes + 1);
  $('h-mode').textContent = G.ranked ? 'Ranked' : 'Practice';
  $('h-mode').className = G.ranked ? 'tag rk' : 'tag';
  $('i-lie').textContent = LIE_NAME[st.lie];
  $('i-dist').textContent = onGreen ? yd(distTo(st, h)) + ' · ' + readBreak() : yd(distTo(st, h)) + ' to the pin';
  $('c-name').textContent = CLUBS[club].name;
  $('c-yd').textContent = club === PUTTER ? 'meter: ' + putt.range + ' yd' : yd(CARRY[club][100] * lieF()) + ' carry';
}

// ---------- shot setup ----------
function setupShot() {
  const { h, st } = G;
  const d = distTo(st, h);
  if (st.lie === T.GREEN || (st.lie === T.FRINGE && d < 14)) club = PUTTER;
  else {
    club = -1;
    for (let k = PUTTER - 1; k >= 0; k--) { if (k === 0 && st.lie !== T.TEE) continue; if (CARRY[k][100] * LIEF[st.lie] >= d - 4) { club = k; break; } }
    if (club < 0) club = st.lie === T.TEE ? 0 : st.lie === T.FAIR ? 1 : 3;
    if (st.lie === T.SAND && d < 60) club = 7;
  }
  pickPuttRange();
  aim = defaultAim();
  meter = { phase: 'idle', p: 0, power: 0, t0: 0 };
  follow = 0; hudKey = '';
  hud(); drawMeter();
}
function pickPuttRange() {
  const d = distTo(G.st, G.h);
  putt.range = [4, 8, 12, 20, 30].find(r => r >= d * 1.35) || 30;
}
function defaultAim() {
  const { h, st } = G;
  const dx = h.pin.x - st.x, dy = h.pin.y - st.y, d = Math.sqrt(dx * dx + dy * dy);
  if (club === PUTTER) return FL.iatan2(dx, dy);
  const reach = TOTAL[club][100] * lieF();
  if (reach >= d - 10) return FL.iatan2(dx, dy);
  let ty = Math.max(h.greenY, st.y - reach);
  for (let i = 0; i < 8; i++) { const ddx = h.centerX(ty) - st.x, ddy = ty - st.y; if (Math.sqrt(ddx * ddx + ddy * ddy) > reach) ty += 8; }
  return FL.iatan2(h.centerX(ty) - st.x, ty - st.y);
}
// putting meter value (0..110 on screen) -> stored putter power (tenths of a percent)
const puttP = m => Math.max(1, Math.min(1100, Math.round(m / 100 * putt.range / PUTT[1000] * 1000)));
function suggestedMeter() {
  const { h, st } = G, d = distTo(st, h);
  if (club === PUTTER) return Math.min(110, (d + 0.4) / putt.range * 100);
  const lf = lieF(), full = CARRY[club][100] * lf;
  if (full < d - 4) return null;
  return FL.powerFor(CARRY[club], (d - 3) / lf);
}

// ---------- rounds ----------
// G = { kind: 'daily' | 'practice' | 'back18', ranked, list: [{n, slot}], idx, cards: [], h, st, art, challenge }
const dayList = n => [{ n, slot: 1 }, { n, slot: 2 }];
const back18List = start => { const l = []; for (let d = start - 8; d <= start; d++) l.push(...dayList(d)); return l; };
function holeTitle() {
  if (!G) return '';
  if (G.kind === 'back18') return 'Back 18 · Hole ' + (G.idx + 1);
  const pre = G.ranked ? 'Day #' : G.list[0].n === TODAY - 1 ? 'Yesterday #' : 'Practice #';
  return pre + G.list[0].n + ' · Hole ' + (G.idx + 1) + ' of 2';
}
function startRound(kind, list, ranked, extra) {
  G = Object.assign({ kind, ranked, list, idx: 0, cards: [] }, extra || {});
  if (ranked) {
    const n = list[0].n;
    if (save.ticket && save.ticket.n === n && save.ticket.v === FL.PHYS_VERSION && save.ticket.holes) {
      // resume: replay what was already played
      for (let i = 0; i < save.ticket.holes.length; i++) {
        const st = FL.replayRound(list[i].n, save.ticket.holes[i], list[i].slot);
        if (st.done) G.cards.push(cardOf(FL.getHole(list[i].n, list[i].slot), st)); else break;
      }
      G.idx = G.cards.length;
    } else { save.ticket = { n, v: FL.PHYS_VERSION, holes: [], at: Date.now() }; persist(); } // the ticket is used up at the tee
  }
  hideOverlay();
  if (G.idx >= list.length) return finishRound();
  loadHole(G.idx);
}
function loadHole(i) {
  const { n, slot } = G.list[i];
  const h = FL.getHole(n, slot);
  let st = FL.newRound(h);
  if (G.ranked && save.ticket.holes[i]) st = FL.replayRound(n, save.ticket.holes[i], slot);
  G.idx = i; G.h = h; G.st = st; G.art = renderGround(h);
  mode = 'play'; view = null; hideOverlay();
  if (st.done) return finishHole();
  setupShot();
  intro = reduced || st.strokes > 0 ? null : { t: 0 };
}
function cardOf(h, st) { return { n: h.n, slot: h.slot, par: h.par, s: st.strokes, holed: st.holed, pen: st.pen, hd: Math.round(st.holedDist * 10) / 10, ends: st.ends.slice(), shots: st.shots.slice() }; }
function takeShot(power, e) {
  const shot = { c: club, a: FL.wrapA(aim), p: power, e };
  const { h, st } = G;
  const from = { x: st.x, y: st.y, lie: st.lie };
  const shotView = addressView(st.x, st.y, aim, club === PUTTER);
  const res = FL.applyShot(h, st, shot, true);
  if (G.ranked) { save.ticket.holes[G.idx] = st.shots.slice(); persist(); }
  sound(club === PUTTER ? 'putt' : 'hit');
  mode = 'anim';
  anim = { res, i: 0, speed: club === PUTTER ? 1 : 2, from, view: shotView, trail: [], putt: club === PUTTER, aim };
  follow = 0.001; hold = 0;
  drawMeter();
}
function endAnim() {
  const { res } = anim; anim = null;
  const { h, st } = G;
  const d = distTo(st, h);
  if (res.out === 'holed') { sound('cup'); toast('In the hole!', 1800); }
  else if (res.out === 'water') toast('Splash. One-stroke penalty, dropped by the water.', 2600);
  else if (res.out === 'ob') toast('Out of bounds. Stroke and distance.', 2600);
  else if (res.lie === T.GREEN) toast('On the green, ' + yd(d) + ' to go');
  else toast(LIE_NAME[res.lie] + ', ' + yd(d) + ' to go');
  if (st.done) { mode = 'wait'; setTimeout(finishHole, 1300); return; }
  mode = 'play'; view = null;
  setupShot();
}
function finishHole() {
  G.cards[G.idx] = cardOf(G.h, G.st);
  if (G.idx < G.list.length - 1) return showBetween();
  finishRound();
}
function finishRound() {
  mode = 'result';
  const tot = G.cards.reduce((a, c) => a + c.s, 0), par = G.cards.reduce((a, c) => a + c.par, 0);
  if (G.kind === 'daily' && G.ranked) {
    const n = G.list[0].n;
    const holes = G.cards.map(c => Object.assign({}, c, { ok: FL.replayRound(c.n, c.shots, c.slot).strokes === c.s }));
    save.results[n] = { s: tot, par, holes, v: FL.PHYS_VERSION };
    save.ticket = null; persist();
    showResult(n);
  } else if (G.kind === 'back18') showBack18End(tot, par);
  else showPracticeEnd(tot, par);
}

// ---------- stats ----------
const resHoles = r => r.holes || [r];
function streaks() {
  const has = k => !!save.results[k];
  let cur = 0, k = has(TODAY) ? TODAY : TODAY - 1;
  while (has(k)) { cur++; k--; }
  let best = 0, run = 0, prev = null;
  const keys = Object.keys(save.results).map(Number).sort((a, b) => a - b);
  for (const k2 of keys) { run = prev !== null && k2 === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = k2; }
  return { cur, best, played: keys.length, avg: keys.length ? keys.reduce((a, k3) => a + (save.results[k3].s - save.results[k3].par), 0) / keys.length : null };
}
function week() {
  const wd = FL.weekdayOf(TODAY), mon = TODAY - (wd === 0 ? 6 : wd - 1);
  const days = [];
  let tot = 0, played = 0;
  for (let i = 0; i < 7; i++) {
    const n = mon + i, r = save.results[n];
    if (r) { tot += r.s - r.par; played++; }
    days.push({ n, r, future: n > TODAY || n < 1, today: n === TODAY });
  }
  return { days, tot, played };
}
const vp = d => d === 0 ? 'E' : (d > 0 ? '+' : '−') + Math.abs(d);
const SQ = { [T.FAIR]: '🟩', [T.GREEN]: '🟩', [T.FRINGE]: '🟩', [T.TEE]: '🟩', [T.ROUGH]: '🟨', [T.TREES]: '🟨', [T.SAND]: '🟫', water: '🟦', ob: '⬜', holed: '⛳' };
function squares(c) { let s = c.ends.map(e => SQ[e]).join(''); if (!c.holed) s += '❌'; return s; }
const capS = c => c.holed ? c.s : FL.MAX_STROKES + 1;
function dayField(n) {
  const a = FL.getHole(n, 1).field, b = FL.getHole(n, 2).field;
  return a.map((v, i) => Math.min(v, FL.MAX_STROKES + 1) + Math.min(b[i], FL.MAX_STROKES + 1));
}
function fieldTop(f, s) {
  let better = 0, ties = 0;
  for (const v of f) { if (v < s) better++; else if (v === s) ties++; }
  return Math.max(1, Math.round(100 * (better + ties / 2) / f.length));
}
function spreadRows(f, par, mine) {
  const cats = [['3 under or better', d => d <= -3], ['2 under', d => d === -2], ['1 under', d => d === -1], ['Level par', d => d === 0], ['1 over', d => d === 1], ['2 over', d => d === 2], ['3 over or worse', d => d >= 3]];
  const md = mine - par;
  return cats.map(([name, fn]) => {
    const c = f.filter(v => fn(v - par)).length, pct = Math.round(100 * c / f.length), me = fn(md);
    return `<div class="bar${me ? ' me' : ''}"><span>${name}</span><i style="width:${Math.max(pct, 1)}%"></i><b>${pct}%</b></div>`;
  }).join('');
}
function scoreCls(c) { if (!c) return ''; const d = c.s - c.par; return !c.holed ? 'x' : d <= -2 ? 'eg' : d === -1 ? 'bd' : d === 0 ? '' : d === 1 ? 'bg' : 'db'; }
// a golf scorecard, in rows of nine
function scorecard(list, cards, other) {
  const rows = [];
  for (let s = 0; s < list.length; s += 9) {
    const part = list.slice(s, s + 9), cs = part.map((_, i) => cards[s + i]);
    const pTot = part.reduce((a, l) => a + FL.getHole(l.n, l.slot).par, 0);
    const sTot = cs.every(Boolean) ? cs.reduce((a, c) => a + c.s, 0) : '';
    const oTot = other ? part.reduce((a, _, i) => a + (other[s + i] || 0), 0) : '';
    rows.push(`<table class="sc"><tr><th>Hole</th>${part.map((_, i) => `<th>${s + i + 1}</th>`).join('')}<th>${list.length > 9 ? (s ? 'In' : 'Out') : 'Tot'}</th></tr>
      <tr><td>Par</td>${part.map(l => `<td>${FL.getHole(l.n, l.slot).par}</td>`).join('')}<td>${pTot}</td></tr>
      <tr class="me"><td>You</td>${cs.map(c => `<td class="${scoreCls(c)}">${c ? (c.holed ? c.s : 'X') : ''}</td>`).join('')}<td>${sTot}</td></tr>
      ${other ? `<tr><td>${esc(G.challenge.name)}</td>${part.map((_, i) => `<td>${other[s + i] || ''}</td>`).join('')}<td>${oTot || ''}</td></tr>` : ''}</table>`);
  }
  return rows.join('');
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- overlays ----------
function placeOverlay() { const st = document.querySelector('.stage'); $('ov').style.top = (st.offsetTop + st.offsetHeight + 6) + 'px'; }
addEventListener('resize', placeOverlay);
function showOverlay(html) { $('ov').innerHTML = html; $('ov').hidden = false; placeOverlay(); $('ov').scrollTop = 0; $('h-hole').textContent = 'Fairway Legend Daily'; $('h-stroke').textContent = ''; $('h-mode').hidden = true; }
function hideOverlay() { $('ov').hidden = true; $('h-mode').hidden = false; hudKey = ''; }
function countdown() {
  const now = new Date(), mid = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  let s = Math.max(0, Math.floor((mid - now) / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60); s %= 60;
  return hh + ':' + String(mm).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
let homeHole = null;
function home() {
  mode = 'home'; anim = null; intro = null;
  const h1 = FL.getHole(TODAY, 1), h2 = FL.getHole(TODAY, 2);
  if (!homeHole || homeHole.h !== h1) homeHole = { h: h1, st: FL.newRound(h1), art: renderGround(h1) };
  G = { kind: 'home', list: dayList(TODAY), idx: 0, cards: [], h: homeHole.h, st: homeHole.st, art: homeHole.art };
  const r = save.results[TODAY], tk = save.ticket && save.ticket.n === TODAY && save.ticket.v === FL.PHYS_VERSION && save.ticket.holes;
  const sk = streaks(), wk = week();
  const main = r ? `<button class="big" data-act="result">See today's result</button>`
    : tk ? `<button class="big" data-act="ranked">Resume your ranked round</button>`
    : `<button class="big" data-act="ranked">Tee off: ranked round</button>`;
  showOverlay(`
    <div class="card home">
      <p class="kick">Fairway Legend Daily</p>
      <h1>Day #${TODAY}</h1>
      <p class="facts"><b>Two holes · Par ${h1.par + h2.par}</b><br>Hole 1: par ${h1.par}, ${h1.len} yd · Hole 2: par ${h2.par}, ${h2.len} yd</p>
      ${main}
      <p class="note">${r ? 'You have played today\'s ranked round.' : tk ? 'Your ranked round is in progress. It counts once you tee off.' : 'One ranked attempt at both holes. It counts as soon as you tee off.'}</p>
      <div class="two">
        <button data-act="yday">Warm up on yesterday's holes</button>
        ${r ? `<button data-act="again">Practise today's holes</button>` : ''}
      </div>
      <h2>This week <span class="wk">${wk.played ? vp(wk.tot) + ' over ' + wk.played + (wk.played === 1 ? ' day' : ' days') : ''}</span></h2>
      <div class="week">${wk.days.map((d, i) => `<span class="${d.today ? 'on' : ''}" style="--h:${6 + i * 3}px"><i></i>${DAYS[i]}<b>${d.r ? vp(d.r.s - d.r.par) : d.future ? '' : '–'}</b></span>`).join('')}</div>
      <p class="note">The difficulty builds through the week. A shared weekly leaderboard needs the server; for now this is your own week.</p>
      <dl class="stats">
        <div><dt>Played</dt><dd>${sk.played}</dd></div>
        <div><dt>Streak</dt><dd>${sk.cur}</dd></div>
        <div><dt>Best</dt><dd>${sk.best}</dd></div>
        <div><dt>Avg</dt><dd>${sk.avg === null ? '–' : (sk.avg > 0 ? '+' : '') + sk.avg.toFixed(1)}</dd></div>
      </dl>
      <p class="note">Next day in <span class="cd">${countdown()}</span></p>
      <section class="b18">
        <h2>The Back 18 <span class="pro">Pro</span></h2>
        <p class="note">Play the last 18 daily holes as one round, then send a friend a code to play the same 18. Free while in testing.</p>
        <label class="fld">Your name for challenges <input id="nm" maxlength="12" value="${esc(save.name || '')}" autocomplete="nickname"></label>
        <button data-act="b18">Play the Back 18 (days #${TODAY - 9} to #${TODAY - 1})</button>
        <label class="fld">Got a challenge code? <input id="code" placeholder="FL18-…" autocomplete="off"></label>
        <button data-act="code">Take the challenge</button>
        <p class="note" id="code-msg" role="status"></p>
      </section>
      <details><summary>How to play</summary>
        <ol>
          <li>Each day has two holes. Your ranked score is the total for both.</li>
          <li>Aim with the arrow buttons, the arrow keys, or by dragging left and right on the view. The map in the corner shows the whole hole. Tap the view to skip the fly-in.</li>
          <li>Pick a club. The yellow marker sits where a full swing lands with no wind.</li>
          <li>Swing in three clicks (Space, the Swing button, or tap the meter): start, set power, then stop the marker on the white line on its way back. Early pulls left, late slices right. Past 100% goes further but the timing is twice as strict.</li>
          <li>On the green, the grid shows the slope and the yellow dots roll downhill. Putting is two clicks. The meter scales to the putt, and the blue tick is the power for the distance on flat ground.</li>
          <li>Water costs a stroke and you drop beside it. Out of bounds costs a stroke and you play again.</li>
        </ol>
      </details>
    </div>`);
}
function shareText(n, r) {
  const hs = resHoles(r), sk = streaks(), wk = week();
  const f = dayField(n), mine = hs.reduce((a, c) => a + capS(c), 0);
  return `Fairway Legend #${n}  Par ${r.par}\n${vp(r.s - r.par)} (${r.s})  ·  Top ${fieldTop(f, mine)}% vs bots\n` +
    hs.map((c, i) => `${i + 1}  ${squares(c)}`).join('\n') + `\nStreak ${sk.cur}  ·  Week ${vp(wk.tot)}`;
}
function showResult(n) {
  const r = save.results[n], hs = resHoles(r), sk = streaks();
  const f = hs.length === 2 ? dayField(n) : FL.getHole(n, 1).field;
  const mine = hs.reduce((a, c) => a + capS(c), 0);
  const okAll = hs.every(c => c.ok);
  G.challenge = null;
  showOverlay(`
    <div class="card result">
      <p class="kick">Day #${n} · Par ${r.par}</p>
      <h1>${r.s - r.par === 0 ? 'Level par' : vp(r.s - r.par)}</h1>
      <p class="facts">${r.s} strokes · ${hs.map((c, i) => `hole ${i + 1}: ${scoreName(c.s, c.par, c.holed).toLowerCase()}`).join(', ')}</p>
      <pre id="share">${shareText(n, r)}</pre>
      <button class="big" data-act="copy">Copy result</button>
      <h2>Today's field</h2>
      <div class="spread">${spreadRows(f, r.par, mine)}</div>
      <p class="note">The field is ${f.length} simulated golfers who play every hole before it goes live. Real players join it once the leaderboard server is built.</p>
      <dl class="stats">
        <div><dt>Streak</dt><dd>${sk.cur}</dd></div><div><dt>Best</dt><dd>${sk.best}</dd></div><div><dt>Week</dt><dd>${vp(week().tot)}</dd></div>
      </dl>
      <p class="note">Replay check: ${okAll ? 'passed' : 'failed'} (${hs.reduce((a, c) => a + c.shots.length, 0)} shots re-simulated, physics ${r.v}). <button class="link" data-act="replay">Copy replay data</button></p>
      <p class="note">Next day in <span class="cd">${countdown()}</span></p>
      <div class="two"><button data-act="again">Practise these holes</button><button data-act="home">Home</button></div>
    </div>`);
}
function showBetween() {
  mode = 'between';
  const c = G.cards[G.idx], nx = G.list[G.idx + 1], h = FL.getHole(nx.n, nx.slot);
  const tot = G.cards.reduce((a, k) => a + k.s - k.par, 0);
  showOverlay(`
    <div class="card result">
      <p class="kick">${holeTitle()} · Par ${c.par}</p>
      <h1>${scoreName(c.s, c.par, c.holed)}</h1>
      <p class="facts">${c.holed ? c.s + ' strokes' : 'Picked up'} · ${vp(tot)} for the round</p>
      ${G.kind === 'back18' ? scorecard(G.list, G.cards, G.challenge && G.challenge.cards) : ''}
      <button class="big" data-act="next">Next: hole ${G.idx + 2}, par ${h.par}, ${h.len} yd</button>
    </div>`);
}
function showPracticeEnd(tot, par) {
  showOverlay(`
    <div class="card result">
      <p class="kick">Practice · Day #${G.list[0].n}</p>
      <h1>${tot - par === 0 ? 'Level par' : vp(tot - par)}</h1>
      <p class="facts">${tot} strokes over two holes, par ${par}. This one doesn't count.</p>
      <div class="two"><button class="big" data-act="prac-again">Play them again</button><button data-act="home">Home</button></div>
    </div>`);
}
function showBack18End(tot, par) {
  const start = G.list[G.list.length - 1].n;
  const name = (save.name || 'Golfer').replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'Golfer';
  const code = `FL18-${start}-${G.cards.map(c => c.holed ? c.s : 'X').join('.')}-${name}`;
  const ch = G.challenge;
  let verdict = '';
  if (ch) { const theirs = ch.cards.reduce((a, v) => a + (v === 'X' ? FL.MAX_STROKES + 1 : v), 0); verdict = tot < theirs ? `You beat ${esc(ch.name)} by ${theirs - tot}.` : tot > theirs ? `${esc(ch.name)} wins by ${tot - theirs}.` : `All square with ${esc(ch.name)}.`; }
  showOverlay(`
    <div class="card result">
      <p class="kick">The Back 18 · days #${start - 8} to #${start}</p>
      <h1>${tot} <small>(${vp(tot - par)})</small></h1>
      ${verdict ? `<p class="facts"><b>${verdict}</b></p>` : ''}
      ${scorecard(G.list, G.cards, ch && ch.cards)}
      <h2>Challenge a friend</h2>
      <p class="note">Send this code. They enter it under The Back 18 and play the same holes against your card.</p>
      <pre id="share">${esc(code)}</pre>
      <button class="big" data-act="copy">Copy challenge code</button>
      <div class="two"><button data-act="b18">Play the Back 18 again</button><button data-act="home">Home</button></div>
    </div>`);
}
function parseCode(s) {
  const m = /^FL18-(-?\d+)-((?:\d+|X)(?:\.(?:\d+|X)){17})-([A-Za-z0-9]{1,12})$/i.exec(s.trim());
  if (!m) return null;
  return { start: Number(m[1]), cards: m[2].split('.').map(v => v.toUpperCase() === 'X' ? 'X' : Number(v)), name: m[3] };
}
$('ov').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  const a = b.dataset.act;
  const nm = $('nm'); if (nm) { save.name = nm.value.trim().slice(0, 12); persist(); }
  if (a === 'ranked') startRound('daily', dayList(TODAY), true);
  else if (a === 'result') showResult(TODAY);
  else if (a === 'yday') startRound('practice', dayList(TODAY - 1), false);
  else if (a === 'again') startRound('practice', dayList(G && G.kind === 'daily' ? G.list[0].n : TODAY), false);
  else if (a === 'prac-again') startRound('practice', G.list, false);
  else if (a === 'next') loadHole(G.idx + 1);
  else if (a === 'b18') startRound('back18', back18List(TODAY - 1), false);
  else if (a === 'code') {
    const c = parseCode($('code').value);
    if (!c) { $('code-msg').textContent = 'That code doesn\'t look right. It starts with FL18-.'; return; }
    startRound('back18', back18List(c.start), false, { challenge: c });
  }
  else if (a === 'home') home();
  else if (a === 'copy') copy($('share').textContent, b, 'Copied');
  else if (a === 'replay') { const n = G.list[0].n, r = save.results[n]; copy(JSON.stringify({ day: n, physics: r.v, holes: resHoles(r).map(c => ({ slot: c.slot || 1, shots: c.shots })) }), b, 'Copied'); }
});
function copy(text, btn, ok) {
  const done = () => { const o = btn.textContent; btn.textContent = ok; setTimeout(() => btn.textContent = o, 1500); };
  try { navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done)); } catch (e) { fallbackCopy(text, done); }
}
function fallbackCopy(text, done) {
  const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
  try { document.execCommand('copy'); done(); } catch (e) {} t.remove();
}

// ---------- swing meter ----------
const MLO = -15, MHI = 110, SPEED = 100 / 0.95; // % per second
const mpx = p => 18 + (p - MLO) / (MHI - MLO) * 324;
function swingClick() {
  if (intro) { intro = null; return; }
  if (mode !== 'play') return;
  const now = performance.now();
  if (meter.phase === 'idle') { meter = { phase: 'up', p: 0, power: 0, t0: now }; sound('tick'); }
  else if (meter.phase === 'up') {
    meter.power = Math.max(1, Math.min(110, Math.round(meter.p)));
    if (club === PUTTER) { meter.phase = 'idle'; takeShot(puttP(meter.p), 0); return; }
    meter.phase = 'down'; meter.t0 = now; sound('tick');
  } else if (meter.phase === 'down') {
    const p = meter.p;
    let e = Math.abs(p) < 0.8 ? 0 : Math.round(-p * 100 / 12);
    e = Math.max(-100, Math.min(100, e));
    meter.phase = 'idle';
    if (e === 0) toast('Perfect strike', 900);
    takeShot(meter.power, e);
  }
}
function tickMeter(now) {
  const sp = club === PUTTER ? SPEED * 0.8 : SPEED;
  if (meter.phase === 'up') {
    meter.p = (now - meter.t0) / 1000 * sp;
    if (meter.p >= 110) { meter.p = 110; meter.power = 110; if (club === PUTTER) { meter.phase = 'idle'; takeShot(puttP(110), 0); return; } meter.phase = 'down'; meter.t0 = now; }
  } else if (meter.phase === 'down') {
    meter.p = meter.power - (now - meter.t0) / 1000 * sp;
    if (meter.p <= MLO) { meter.phase = 'idle'; takeShot(meter.power, 100); toast('Mistimed. Big slice.', 1400); }
  }
}
function drawMeter() {
  const g = mx; g.clearRect(0, 0, 360, 40);
  const isPutt = club === PUTTER;
  g.fillStyle = '#0a2418'; g.fillRect(14, 8, 332, 22);
  g.fillStyle = '#3d6b52'; g.fillRect(mpx(MLO), 11, mpx(0) - mpx(MLO), 16);
  g.fillStyle = '#ff4d3d'; g.fillRect(mpx(100), 11, mpx(110) - mpx(100), 16);
  const fill = meter.phase === 'down' ? meter.power : meter.phase === 'up' ? meter.p : 0;
  g.fillStyle = meter.phase === 'down' ? '#e8a41f' : '#ffd23f'; g.fillRect(mpx(0), 11, mpx(Math.min(100, fill)) - mpx(0), 16);
  g.fillStyle = '#0a2418';
  for (let p = 25; p < 110; p += 25) g.fillRect(Math.round(mpx(p)), 11, 1, 16);
  g.font = '10px "Pixelify Sans", monospace'; g.textAlign = 'center'; g.fillStyle = '#cfe3d4';
  if (isPutt) for (const f of [0.25, 0.5, 0.75, 1]) { const v = putt.range * f; g.fillText((v % 1 ? v.toFixed(1) : v) + ' yd', mpx(f * 100), 40); }
  else for (const p of [50, 100]) g.fillText(p + '%', mpx(p), 40);
  g.fillStyle = '#fff'; g.fillRect(Math.round(mpx(0)) - 1, 6, 3, 26);
  const sp = mode === 'play' && G ? suggestedMeter() : null;
  if (sp !== null) { g.fillStyle = '#5ec8ff'; const x = Math.round(mpx(sp)); g.fillRect(x - 3, 0, 7, 2); g.fillRect(x - 2, 2, 5, 2); g.fillRect(x - 1, 4, 3, 3); }
  if (meter.phase === 'down') { g.fillStyle = '#fff'; g.fillRect(Math.round(mpx(meter.power)), 8, 2, 22); }
  if (meter.phase !== 'idle') { g.fillStyle = '#111'; const x = Math.round(mpx(meter.p)); g.fillRect(x - 2, 4, 5, 30); g.fillStyle = '#fff'; g.fillRect(x - 1, 5, 3, 28); }
  const lab = meter.phase === 'idle' ? (isPutt ? 'Putt' : 'Swing') : meter.phase === 'up' ? 'Set power' : 'Snap!';
  if ($('swing').textContent !== lab) $('swing').textContent = lab;
}

// ---------- 3D view ----------
// camera: position (x,y), height z (yards), yaw a (angle units), focal length f (px), horizon row hy
function addressView(x, y, a, isPutt) {
  const fx = FL.isin(a), fy = -FL.icos(a);
  if (isPutt) return { x: x - fx * 4.2, y: y - fy * 4.2, z: 2.6, a, f: 250, hy: 46 };
  return { x: x - fx * 4.6, y: y - fy * 4.6, z: 2.1, a, f: 170, hy: 76 };
}
const floorImg = cx.createImageData(SW, SH), floor32 = new Uint32Array(floorImg.data.buffer);
const SKY32 = []; { const rows = 120; for (let y = 0; y < rows; y++) SKY32.push(rgba32(...hex(SKY[Math.min(SKY.length - 1, Math.floor(y / 76 * SKY.length))]))); }
const TREE32 = rgba32(...PALRGB[T.TREES][0]);
function project(v, x, y, z) {
  const yaw = v.a / 1024 * TAU, fx = Math.sin(yaw), fy = -Math.cos(yaw), rx = -fy, ry = fx;
  const dx = x - v.x, dy = y - v.y, d = dx * fx + dy * fy;
  if (d < 0.3) return null;
  const lat = dx * rx + dy * ry, k = v.f / d;
  return { sx: SW / 2 + lat * k, sy: v.hy + (v.z - z) * k, k, d };
}
function render(now) {
  const v = view, art = G.art, h = G.h;
  const yaw = v.a / 1024 * TAU, fx = Math.sin(yaw), fy = -Math.cos(yaw), rx = -fy, ry = fx;
  const tex = art.tex, tw = art.tw, th = art.th;
  for (let y = 0; y < v.hy && y < SH; y++) floor32.fill(SKY32[Math.max(0, Math.min(SKY32.length - 1, y + (76 - v.hy)))], y * SW, y * SW + SW);
  // ground, mode-7 style: one texture sample per pixel
  const FOG0 = 170, FOG1 = 430;
  for (let y = Math.max(0, v.hy + 1); y < SH; y++) {
    const dist = v.z * v.f / (y - v.hy), row = y * SW;
    if (dist > FOG1) { floor32.fill(HAZE32, row, row + SW); continue; }
    const step = dist / v.f;
    const wx = v.x + fx * dist - rx * (SW / 2) * step, wy = v.y + fy * dist - ry * (SW / 2) * step;
    const sx = rx * step * PX, sy = ry * step * PX;
    let tx = wx * PX, ty = wy * PX;
    const fogN = dist > FOG0 ? (dist - FOG0) / (FOG1 - FOG0) * 16 : -1;
    const by = (y & 3) * 4;
    for (let x = 0; x < SW; x++) {
      const ix = tx | 0, iy = ty | 0;
      let c = (tx < 0 || ty < 0 || ix >= tw || iy >= th) ? TREE32 : tex[iy * tw + ix];
      if (fogN >= 0 && BAYER[by + (x & 3)] < fogN) c = HAZE32;
      floor32[row + x] = c;
      tx += sx; ty += sy;
    }
  }
  cx.putImageData(floorImg, 0, 0);
  // hills and tree line on the horizon, sliding as the camera turns
  const shift = yaw / TAU * HILLS_W * 3.4, sc = v.hy / 76;
  for (let x = 0; x < SW; x++) {
    const i = ((Math.floor(x + shift) % HILLS_W) + HILLS_W) % HILLS_W;
    const hf = Math.round(HILL_FAR[i] * sc), hn = Math.round(HILL_NEAR[(i * 2) % HILLS_W] * sc);
    cx.fillStyle = '#86aab6'; cx.fillRect(x, v.hy - hf, 1, hf);
    cx.fillStyle = '#56826e'; cx.fillRect(x, v.hy - hn, 1, hn + 1);
  }
  cx.fillStyle = '#eef6fb';
  const CW = HILLS_W * 1.3;
  for (const c of CLOUDS) {
    const x = ((c.u * CW - shift * 0.6 + (reduced ? 0 : now / 900)) % CW + CW) % CW - 40;
    if (x > SW + 40) continue;
    const y = Math.round(c.y * sc), X = Math.round(x);
    cx.fillRect(X, y, c.w, 3); cx.fillRect(X + 4, y - 2, c.w - 10, 2); cx.fillRect(X + 8, y - 4, Math.round(c.w / 3), 2);
  }
  // sprites, far to near
  const spr = [];
  const ball = anim ? frameAt(anim) : { x: G.st.x, y: G.st.y, z: 0 };
  for (const t of art.trees) {
    const dx = t.x - v.x, dy = t.y - v.y, d = dx * fx + dy * fy;
    if (d < 1.5 || d > 330) continue;
    const lat = dx * rx + dy * ry; if (Math.abs(lat) > d * 1.1 + 10) continue;
    spr.push({ d, t, lat });
  }
  const pinP = project(v, h.pin.x, h.pin.y, 0);
  if (pinP) spr.push({ d: pinP.d, fn: () => drawFlag(pinP, now) });
  if (mode === 'play' || anim) {
    const gx = anim ? anim.from.x : G.st.x, gy = anim ? anim.from.y : G.st.y;
    const ga = anim ? anim.aim : aim, gfx = FL.isin(ga), gfy = -FL.icos(ga);
    const isPutt = anim ? anim.putt : club === PUTTER;
    const off = isPutt ? 0.6 : 0.95;
    const gp = project(v, gx + gfy * off, gy - gfx * off, 0);
    if (gp) spr.push({ d: gp.d + 0.05, fn: () => drawGolfer(gp, isPutt) });
  }
  if (!(G.st.holed && !anim)) {
    const bp = project(v, ball.x, ball.y, ball.z), sp = project(v, ball.x, ball.y, 0);
    if (bp) spr.push({ d: bp.d, fn: () => drawBall(bp, sp) });
  }
  if (mode === 'play' && club !== PUTTER) {
    const lf = lieF(), smv = suggestedMeter();
    const L = smv !== null ? CARRY[club][Math.round(smv)] * lf : CARRY[club][100] * lf;
    const ax = FL.isin(aim), ay = -FL.icos(aim);
    const mp = project(v, G.st.x + ax * L, G.st.y + ay * L, 0);
    if (mp) spr.push({ d: mp.d, fn: () => drawMarker(mp, now) });
  }
  spr.sort((a, b) => b.d - a.d);
  const greenD = project(v, h.green.x, h.green.y, 0);
  let gridDone = !(club === PUTTER && (mode === 'play' || (anim && anim.putt)));
  for (const s of spr) {
    if (!gridDone && greenD && s.d < greenD.d - h.green.ry - 3) { drawGreenGrid(v, now); gridDone = true; }
    if (s.fn) { s.fn(); continue; }
    const t = s.t, k = v.f / s.d, hgt = t.rad * 3.6 * t.sz * k, w = hgt * 32 / 48;
    const sxp = SW / 2 + s.lat * k, gy = v.hy + v.z * k;
    if (sxp + w / 2 < 0 || sxp - w / 2 > SW) continue;
    cx.drawImage(TREE_SPR[t.kind][s.d > 250 ? 2 : s.d > 170 ? 1 : 0], Math.round(sxp - w / 2), Math.round(gy - hgt), Math.max(1, Math.round(w)), Math.max(1, Math.round(hgt)));
  }
  if (!gridDone) drawGreenGrid(v, now);
  if (anim && !anim.putt) {
    cx.fillStyle = 'rgba(255,255,255,0.6)';
    for (const p of anim.trail) { const q = project(v, p[0], p[1], p[2]); if (q) cx.fillRect(Math.round(q.sx), Math.round(q.sy), 1, 1); }
  }
  drawMinimap(ball);
  drawInfo();
}
function frameAt(a) { const f = a.res.frames, i = Math.min(a.i, f.length / 3 - 1) * 3; return { x: f[i], y: f[i + 1], z: f[i + 2] }; }
function drawFlag(p, now) {
  const k = p.k, pole = Math.max(5, 2.6 * k), x = Math.round(p.sx), y = Math.round(p.sy);
  const cw = Math.max(1, Math.round(0.14 * k));
  cx.fillStyle = '#0d1f12'; cx.fillRect(x - cw, y - Math.max(1, Math.round(cw / 2)), cw * 2 + 1, Math.max(1, cw));
  cx.fillStyle = '#f4f4f4'; cx.fillRect(x, Math.round(y - pole), Math.max(1, Math.round(k * 0.03)), Math.round(pole));
  const fw = Math.max(3, Math.round(0.75 * k)), fh = Math.max(2, Math.round(0.5 * k));
  const wave = reduced ? 0 : Math.round((now / 160) % 2);
  cx.fillStyle = '#ff4d3d';
  for (let i = 0; i < fh; i++) { const w = Math.max(1, Math.round(fw * (1 - i / fh / 1.5))); cx.fillRect(x + 1, Math.round(y - pole) + i + (i > fh / 2 ? wave : 0), w, 1); }
}
function drawBall(bp, sp) {
  const r = Math.max(1, Math.min(4, Math.round(0.11 * bp.k)));
  if (sp) { cx.fillStyle = 'rgba(0,0,0,0.35)'; cx.fillRect(Math.round(sp.sx - r / 2), Math.round(sp.sy - r / 4), r + 1, Math.max(1, Math.round(r / 2))); }
  const x = Math.round(bp.sx - r / 2), y = Math.round(bp.sy - r);
  if (r <= 1) { cx.fillStyle = '#20302a'; cx.fillRect(x - 1, y, 3, 1); cx.fillRect(x, y - 1, 1, 3); }
  cx.fillStyle = '#ffffff'; cx.fillRect(x, y, r, r);
  if (r > 2) { cx.fillStyle = '#c9d2cc'; cx.fillRect(x + r - 1, y + 1, 1, r - 1); }
}
function drawMarker(p, now) {
  const s = Math.max(3, Math.round(0.9 * p.k)), x = Math.round(p.sx), y = Math.round(p.sy);
  cx.fillStyle = (reduced || Math.floor(now / 300) % 2) ? '#ffd23f' : '#fff3b0';
  cx.fillRect(x - s, y, s * 2 + 1, 1); cx.fillRect(x, y - Math.ceil(s / 2), 1, s + 1);
  cx.fillRect(x - s, y - 1, 1, 3); cx.fillRect(x + s, y - 1, 1, 3);
}
function pline(x0, y0, x1, y1, w, col) {
  cx.fillStyle = col;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let i = 0; i <= n; i++) { const t = i / n; cx.fillRect(Math.round(x0 + (x1 - x0) * t - w / 2), Math.round(y0 + (y1 - y0) * t - w / 2), w, w); }
}
// golfer seen side-on, facing the ball on his right
function drawGolfer(p, isPutt) {
  const k = p.k, X = p.sx, Y = p.sy;
  const P = (x, y) => [X + x * k, Y - y * k];
  let frac = 0, thru = 0;
  if (anim && follow > 0) thru = Math.min(1, follow);
  else if (meter.phase === 'up') frac = Math.min(1.1, meter.p / 100);
  else if (meter.phase === 'down') frac = Math.max(0, meter.p / Math.max(1, meter.power)) * Math.min(1.1, meter.power / 100);
  let th, dl;
  const armL = 0.62, clubL = isPutt ? 0.78 : 0.98;
  if (isPutt) { th = -1.45 - frac * 0.45 + thru * 0.45; dl = -0.05; }
  else if (thru > 0) { th = -1.2 + thru * 3.0; dl = 0.25 + thru * 0.5; }
  else { th = -1.2 - frac * 2.75; dl = 0.25 - frac * 1.2; }
  const lean = isPutt ? 0.22 : 0.16;
  const hip = P(0.02, 0.92), sh = P(lean, 1.42), head = P(lean + 0.12, 1.6);
  const lw = Math.max(2, Math.round(0.13 * k));
  pline(...P(-0.12, 0), ...P(-0.02, 0.48), lw, '#23304f'); pline(...P(-0.02, 0.48), ...hip, lw, '#23304f');
  pline(...P(0.16, 0), ...P(0.12, 0.48), lw, '#2b3a60'); pline(...P(0.12, 0.48), ...hip, lw, '#2b3a60');
  cx.fillStyle = '#f4f4f4'; const sz = Math.max(2, Math.round(0.12 * k));
  cx.fillRect(Math.round(P(-0.12, 0)[0] - sz / 2), Math.round(Y - sz / 2), sz + 1, Math.max(1, Math.round(sz / 2)));
  cx.fillRect(Math.round(P(0.16, 0)[0] - sz / 2), Math.round(Y - sz / 2), sz + 1, Math.max(1, Math.round(sz / 2)));
  pline(...hip, ...sh, Math.max(3, Math.round(0.24 * k)), '#d8343a');
  const hands = [sh[0] + Math.cos(th) * armL * k, sh[1] - Math.sin(th) * armL * k];
  const ca = th + dl, ch = [hands[0] + Math.cos(ca) * clubL * k, hands[1] - Math.sin(ca) * clubL * k];
  pline(...hands, ...ch, Math.max(1, Math.round(0.03 * k)), '#cfd6d8');
  cx.fillStyle = '#3a3f44'; cx.fillRect(Math.round(ch[0] - 1), Math.round(ch[1] - 1), Math.max(2, Math.round(0.08 * k)), Math.max(2, Math.round(0.05 * k)));
  pline(...sh, ...hands, Math.max(2, Math.round(0.1 * k)), '#e0464c');
  cx.fillStyle = '#f0b88a'; cx.fillRect(Math.round(hands[0] - 1), Math.round(hands[1] - 1), Math.max(2, Math.round(0.08 * k)), Math.max(2, Math.round(0.08 * k)));
  const hr = Math.max(2, Math.round(0.11 * k)), hx = Math.round(head[0]), hy = Math.round(head[1]);
  blob(cx, hx, hy, hr, hr, '#f0b88a');
  cx.fillStyle = '#f7f7f2'; cx.fillRect(hx - hr, hy - hr, hr * 2 + 1, Math.max(1, Math.round(hr * 0.8)));
  cx.fillRect(hx + hr - 1, hy - Math.round(hr * 0.3), Math.max(2, Math.round(hr * 0.9)), Math.max(1, Math.round(hr * 0.3)));
  cx.fillStyle = '#5a3b26'; cx.fillRect(hx - hr, hy - Math.round(hr * 0.2), Math.max(1, Math.round(hr * 0.5)), Math.max(1, Math.round(hr * 0.8)));
}
// slope grid on the green: the grid tilts with the slope and dots roll downhill
function drawGreenGrid(v, now) {
  const h = G.h, gr = h.green, s = h.slope;
  const hgt = (x, y) => -((x - gr.x) * s.x + (y - gr.y) * s.y) * 0.18;
  const inG = (x, y) => { const t = FL.terrainAt(h, x, y); return t === T.GREEN || t === T.FRINGE; };
  const x0 = Math.floor(gr.x - gr.rx - 3), x1 = Math.ceil(gr.x + gr.rx + 3), y0 = Math.floor(gr.y - gr.ry - 3), y1 = Math.ceil(gr.y + gr.ry + 3);
  cx.fillStyle = 'rgba(255,255,255,0.4)';
  const seg = (ax, ay, bx, by) => {
    if (!inG(ax, ay) || !inG(bx, by)) return;
    const p = project(v, ax, ay, hgt(ax, ay)), q = project(v, bx, by, hgt(bx, by));
    if (!p || !q || p.d < 1 || q.d < 1) return;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(q.sx - p.sx), Math.abs(q.sy - p.sy))));
    for (let i = 0; i <= n; i++) cx.fillRect(Math.round(p.sx + (q.sx - p.sx) * i / n), Math.round(p.sy + (q.sy - p.sy) * i / n), 1, 1);
  };
  for (let gx = x0; gx <= x1; gx += 1.5) for (let gy = y0; gy < y1; gy += 0.75) seg(gx, gy, gx, gy + 0.75);
  for (let gy = y0; gy <= y1; gy += 1.5) for (let gx = x0; gx < x1; gx += 0.75) seg(gx, gy, gx + 0.75, gy);
  const ph = reduced ? 0.5 : (now / 1400) % 1, m = s.mag || 1, ux = s.x / m, uy = s.y / m;
  cx.fillStyle = '#ffe14d';
  for (let gx = x0; gx <= x1; gx += 1.5) for (let gy = y0; gy <= y1; gy += 1.5) {
    const px = gx + ux * ph * 1.5, py = gy + uy * ph * 1.5;
    if (!inG(px, py)) continue;
    const p = project(v, px, py, hgt(px, py)); if (!p) continue;
    const r = p.k > 30 ? 2 : 1; cx.fillRect(Math.round(p.sx), Math.round(p.sy) - r + 1, r, r);
  }
  if (mode === 'play') {
    const ax = FL.isin(aim), ay = -FL.icos(aim), L = Math.min(putt.range, distTo(G.st, h) + 3);
    cx.fillStyle = '#ffffff';
    for (let d = 0.6, i = 0; d < L; d += 0.4, i++) {
      if (i % 2) continue;
      const wx = G.st.x + ax * d, wy = G.st.y + ay * d, p = project(v, wx, wy, hgt(wx, wy));
      if (p) cx.fillRect(Math.round(p.sx), Math.round(p.sy), 2, 1);
    }
  }
}
function drawMinimap(ball) {
  const h = G.h, W = 44, sc = W / h.W, Hh = Math.round(Math.min(150, h.H * sc)), s2 = Hh / h.H, x0 = SW - W - 5, y0 = 5;
  cx.fillStyle = '#0a2418'; cx.fillRect(x0 - 2, y0 - 2, W + 4, Hh + 4);
  cx.imageSmoothingEnabled = true; cx.drawImage(G.art.map, x0, y0, W, Hh); cx.imageSmoothingEnabled = false;
  const mp = (x, y) => [Math.round(x0 + x * sc), Math.round(y0 + y * s2)];
  const [px, py] = mp(h.pin.x, h.pin.y); cx.fillStyle = '#ff4d3d'; cx.fillRect(px - 1, py - 1, 3, 3);
  if (mode === 'play') {
    const ax = FL.isin(aim), ay = -FL.icos(aim), L = club === PUTTER ? 10 : CARRY[club][100] * lieF();
    cx.fillStyle = '#ffd23f';
    for (let d = 0; d < L; d += 6) { const [qx, qy] = mp(G.st.x + ax * d, G.st.y + ay * d); cx.fillRect(qx, qy, 1, 1); }
  }
  const [bx, by] = mp(ball.x, ball.y); cx.fillStyle = '#fff'; cx.fillRect(bx - 1, by - 1, 3, 3);
}
function box(x, y, w, h) { cx.fillStyle = 'rgba(10,36,24,0.85)'; cx.fillRect(x, y, w, h); cx.fillStyle = '#2d6b49'; cx.fillRect(x, y, w, 1); cx.fillRect(x, y + h - 1, w, 1); cx.fillRect(x, y, 1, h); cx.fillRect(x + w - 1, y, 1, h); }
function drawInfo() {
  const h = G.h, st = G.st;
  cx.font = '10px "Pixelify Sans", monospace'; cx.textAlign = 'left'; cx.textBaseline = 'top';
  box(5, 5, 104, 39);
  cx.fillStyle = '#ffd23f'; cx.fillText((G.kind === 'back18' ? 'HOLE ' + (G.idx + 1) + ' OF 18' : 'HOLE ' + (G.idx + 1) + ' OF 2') + '   PAR ' + h.par, 10, 8);
  cx.fillStyle = '#f2f7ee'; cx.fillText(h.len + ' YDS', 10, 19);
  cx.fillText(mode === 'home' || mode === 'result' || mode === 'between' || intro ? 'FLYOVER' : anim || mode === 'wait' ? 'SHOT ' + st.shots.length : 'SHOT ' + (st.strokes + 1) + '   ' + Math.round(distTo(st, h)) + ' TO PIN', 10, 30);
  box(5, SH - 30, 60, 25);
  cx.fillStyle = '#f2f7ee'; cx.fillText(h.wind.mph ? h.wind.mph + ' MPH' : 'CALM', 28, SH - 23);
  if (h.wind.mph) {
    const rel = ((h.wind.dir * 64 - view.a) / 1024) * TAU, X = 16, Y = SH - 18;
    const dx = Math.sin(rel), dy = -Math.cos(rel);
    pline(X - dx * 6, Y - dy * 6, X + dx * 6, Y + dy * 6, 2, '#5ec8ff');
    pline(X + dx * 6, Y + dy * 6, X + dx * 2 - dy * 4, Y + dy * 2 + dx * 4, 2, '#5ec8ff');
    pline(X + dx * 6, Y + dy * 6, X + dx * 2 + dy * 4, Y + dy * 2 - dx * 4, 2, '#5ec8ff');
  }
}

// ---------- cameras ----------
function flyView(h, u) {
  const span = h.teeY - h.greenY;
  const y = h.teeY + 10 - Math.min(1, u) * (span - 20), x = h.centerX(Math.min(Math.max(y, h.greenY), h.teeY));
  const ahead = Math.max(h.greenY, y - 60);
  const a = u >= 1 ? FL.iatan2(h.pin.x - x, h.pin.y - y) : FL.iatan2(h.centerX(ahead) - x, ahead - y);
  return { x, y: y + 30, z: 16, a, f: 170, hy: 70 };
}
function homeView(now) { return flyView(G.h, (now / 7000) % 1.3); }
function lerpA(a, b, k) { const d = ((b - a) % 1024 + 1536) % 1024 - 512; return a + d * k; }

// ---------- loop ----------
let last = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
  tickMeter(now);
  if (G) {
    if (mode === 'home' || mode === 'result' || mode === 'between') view = homeView(now);
    else if (intro && mode === 'play') {
      intro.t += dt / 3;
      view = flyView(G.h, intro.t * 1.15);
      if (intro.t >= 1) { intro = null; view = null; }
      hud();
    }
    else if (anim) {
      const f = anim.res.frames;
      if (follow > 0) follow = Math.min(1.2, follow + dt * 3.2);
      anim.i += anim.speed;
      const b = frameAt(anim);
      if (!anim.putt && anim.i % 4 === 0) { anim.trail.push([b.x, b.y, b.z]); if (anim.trail.length > 80) anim.trail.shift(); }
      view = anim.view;
      if (anim.i >= f.length / 3) { hold += dt; if (hold > 0.9) endAnim(); }
    } else if (mode === 'play') {
      const target = addressView(G.st.x, G.st.y, aim, club === PUTTER);
      if (!view || view.f !== target.f) view = target;
      else { const k = reduced ? 1 : 1 - Math.pow(0.0005, dt); view = { ...target, a: lerpA(view.a, target.a, k), x: view.x + (target.x - view.x) * k, y: view.y + (target.y - view.y) * k }; }
      hud();
    }
    if (view) render(now);
  }
  if (mode === 'play' || meter.phase !== 'idle') drawMeter();
  if (mode === 'home' || mode === 'result') { const c = document.querySelector('#ov .cd'); if (c && now % 1000 < 40) c.textContent = countdown(); }
  requestAnimationFrame(loop);
}

// ---------- input ----------
$('swing').addEventListener('pointerdown', e => { e.preventDefault(); swingClick(); });
mv.addEventListener('pointerdown', e => { e.preventDefault(); swingClick(); });
const clubStep = d => { if (mode !== 'play' || meter.phase !== 'idle') return; club = Math.max(0, Math.min(PUTTER, club + d)); if (club === 0 && G.st.lie !== T.TEE) club = 1; pickPuttRange(); hudKey = ''; hud(); drawMeter(); };
$('c-prev').addEventListener('click', () => clubStep(-1));
$('c-next').addEventListener('click', () => clubStep(1));
let aimHold = null;
const aimStep = d => { if (mode === 'play' && meter.phase === 'idle') aim = FL.wrapA(aim + d); };
for (const [id, d] of [['a-left', -1], ['a-right', 1]]) {
  const b = $(id);
  b.addEventListener('pointerdown', e => { e.preventDefault(); aimStep(d); let n = 0; clearInterval(aimHold); aimHold = setInterval(() => { n++; aimStep(d * (n > 12 ? 3 : 1)); }, 45); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearInterval(aimHold));
}
let drag = null;
cv.addEventListener('pointerdown', e => { if (intro) { intro = null; return; } if (mode !== 'play') return; drag = { x: e.clientX, a: aim }; try { cv.setPointerCapture(e.pointerId); } catch (er) {} });
cv.addEventListener('pointermove', e => {
  if (!drag || meter.phase !== 'idle') return;
  const r = cv.getBoundingClientRect(), dpx = (e.clientX - drag.x) / r.width * SW;
  aim = FL.wrapA(Math.round(drag.a + dpx * (club === PUTTER ? 0.2 : 0.5)));
});
addEventListener('pointerup', () => { drag = null; });
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('summary,a')) return;
  if (e.code === 'Space') { if (mode === 'play' || mode === 'anim') { e.preventDefault(); swingClick(); } }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); aimStep(e.shiftKey ? -1 : -3); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); aimStep(e.shiftKey ? 1 : 3); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); clubStep(-1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); clubStep(1); }
});
$('h-menu').addEventListener('click', () => { if (mode === 'anim') return; meter.phase = 'idle'; intro = null; home(); });

// ---------- tiny sounds ----------
let ac = null;
function sound(kind) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), v = ac.createGain(), t = ac.currentTime;
    const f = { hit: [520, 0.07], putt: [330, 0.06], tick: [880, 0.03], cup: [660, 0.25] }[kind];
    o.type = kind === 'cup' ? 'triangle' : 'square'; o.frequency.setValueAtTime(f[0], t);
    if (kind === 'cup') o.frequency.setValueAtTime(990, t + 0.1);
    v.gain.setValueAtTime(0.05, t); v.gain.exponentialRampToValueAtTime(0.0001, t + f[1]);
    o.connect(v); v.connect(ac.destination); o.start(t); o.stop(t + f[1] + 0.02);
  } catch (e) {}
}

cx.imageSmoothingEnabled = false;
home();
requestAnimationFrame(loop);
window.__FLD = { get intro() { return !!intro; }, get G() { return G; }, get mode() { return mode; }, get aim() { return aim; }, get club() { return club; }, get putt() { return putt; }, get meter() { return meter; }, takeShot: (p, e) => takeShot(p, e), setAim: a => { aim = a; }, setClub: c => { club = c; } };
}
