{
const { T, CLUBS, PUTTER, CARRY, TOTAL, PUTT, LIE_NAME } = FL;
const $ = id => document.getElementById(id);
const cv = $('cv'), cx = cv.getContext('2d');
const mv = $('meter'), mx = mv.getContext('2d');
const sv = $('spin'), sxg = sv.getContext('2d'); // striking-point ball
const SW = 320, SH = 224, PX = 2;
const osReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let reduced = osReduced; // set from Settings below; defaults to the system setting
let FF = '"FL Digits", "Pixelify Sans", monospace'; // canvas font; "Plain text" swaps it
const LIEF = [0.55, 0.86, 1, 1, 0.62, 1, 1, 1];
const TAU = Math.PI * 2;
const BUILD = '2026-12-16';

// ---------- storage (one browser only) ----------
const KEY = 'fld.v1';
let save = { results: {}, ticket: null };
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.results) save = s; } catch (e) {}
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) {} };
const DEFAULTS = { sfx: 0.8, music: 0.5, amb: 0.6, fly: true, hint: true, haptics: true, muted: false, calm: osReduced, assist: false, shapes: true, plain: false, saver: false };
const S = save.settings = Object.assign({}, DEFAULTS, save.settings || {});
// accessibility and battery settings that change the page itself
function applyA11y() {
  reduced = !!S.calm;
  FF = S.plain ? 'system-ui, sans-serif' : '"FL Digits", "Pixelify Sans", monospace';
  const c = document.body.classList;
  c.toggle('calm', reduced); c.toggle('plain', !!S.plain); c.toggle('noshapes', !S.shapes);
}
applyA11y();
// timing assist: a slower meter and a wider snap window, in practice rounds only (never ranked or Back 18)
const assistOn = () => !!(S.assist && G && G.kind === 'practice' && !G.ranked);
const applyAudio = () => AU.setVolumes(S.muted ? { sfx: 0, music: 0, amb: 0 } : { sfx: S.sfx, music: S.music, amb: S.amb });
applyAudio();
const buzz = ms => { if (S.haptics && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) {} };

// ---------- optional online play (server/API.md) ----------
// Off unless a server URL is set: ?server=https://… in the page address, or Settings.
// With no server, or when it can't be reached, everything works offline as before.
const NET = { on: false, status: 'Offline (no server set)', board: {}, week: null, health: null, pro: false };
// Pro: one switch for the Back 18, the extra 12 hours and the character creator. The server decides
// (proRequired and the player's pro flag). Offline, or when the server doesn't require it, Pro is free
// while in testing. ?pro=0 or ?pro=1 previews locked or unlocked for this page load only.
const PRO_TEST = new URLSearchParams(location.search).get('pro');
const hasPro = () => PRO_TEST === '0' ? false : PRO_TEST === '1' ? true : !(NET.on && NET.health && NET.health.proRequired && !NET.pro);
const syncPro = () => LOOKS.setPro(hasPro());
syncPro();
{
  const q = new URLSearchParams(location.search).get('server');
  if (q !== null) { S.server = q.trim().replace(/\/+$/, ''); persist(); }
  if (!S.server) S.server = '';
}
save.net = save.net || {};
async function api(method, path, body) {
  const ctrl = new AbortController(), tm = setTimeout(() => ctrl.abort(), 7000);
  try {
    const headers = { 'Content-Type': 'application/json', 'X-FL-TZ': String(-new Date().getTimezoneOffset()) };
    if (save.net.token) headers.Authorization = 'Bearer ' + save.net.token;
    const r = await fetch(S.server + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.message || 'HTTP ' + r.status); e.status = r.status; e.code = j.error; e.body = j; throw e; }
    return j;
  } finally { clearTimeout(tm); }
}
async function netInit() {
  NET.on = false; NET.board = {}; NET.week = null; NET.pro = false;
  if (!S.server) { NET.status = 'Offline (no server set)'; return; }
  NET.status = 'Connecting…';
  try {
    NET.health = await api('GET', '/v1/health');
    if (NET.health.physics !== FL.PHYS_VERSION) { NET.status = `Offline: the server runs physics ${NET.health.physics}, this game ${FL.PHYS_VERSION}`; return; }
    if (save.net.server !== S.server) save.net = { server: S.server }; // a token only works on the server that made it
    if (!save.net.token) {
      const nm = (save.name || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
      const p = await api('POST', '/v1/players', nm ? { name: nm } : {});
      Object.assign(save.net, { playerId: p.playerId, token: p.token, name: p.name }); persist();
    }
    try { NET.pro = !!(await api('GET', '/v1/players/me')).pro; } catch (e) {}
    NET.on = true; NET.status = 'Online as ' + (save.net.name || 'Golfer');
  } catch (e) {
    if (e.status === 401) { save.net = { server: S.server }; persist(); }
    NET.status = 'Offline: ' + (e.name === 'AbortError' ? 'the server did not answer' : e.message || 'cannot reach the server');
  }
}
// ranked start: returns true to go on (online or not), or false if the round is already in
async function netStart(n) {
  if (!NET.on) return true;
  try {
    const t = await api('POST', `/v1/daily/${n}/start`);
    save.ticket.id = t.ticketId;
    const local = save.ticket.holes || [], count = hs => hs.reduce((a, h) => a + (h ? h.length : 0), 0);
    if (t.progress && count(t.progress) > count(local)) save.ticket.holes = t.progress.map(h => h.slice()); // played further on another device
    persist();
    return true;
  } catch (e) {
    if (e.code === 'already_played') {
      try { const me = await api('GET', `/v1/daily/${n}/me`); storeServerResult(n, me); save.ticket = null; persist(); return false; } catch (e2) {}
    }
    toast('Leaderboard unavailable (' + (e.code || e.message) + '). Playing offline.', 2600);
    return true;
  }
}
function storeServerResult(n, me) {
  const prev = save.results[n];
  save.results[n] = prev ? Object.assign(prev, { s: me.total, online: me }) : {
    s: me.total, par: me.par, v: me.physics, online: me,
    holes: me.holes.map(h => ({ n: h.n, slot: h.slot, par: h.par, s: h.score, holed: h.holed, pen: h.penalties, ends: [], shots: [], ok: true })),
  };
}
function netProgress() {
  if (!NET.on || !save.ticket || !save.ticket.id) return;
  const n = save.ticket.n;
  api('PUT', `/v1/daily/${n}/progress`, { ticketId: save.ticket.id, holes: save.ticket.holes }).catch(e => {
    if (e.code === 'progress_mismatch' || e.code === 'progress_rewound') toast('The server has a different record of this round.', 2400);
  });
}
async function netSubmit(n, ticketId) {
  if (!NET.on || !ticketId) return;
  const r = save.results[n];
  try {
    const me = await api('POST', `/v1/daily/${n}/submit`, { ticketId, physics: r.v, holes: resHoles(r).map(c => ({ slot: c.slot || 1, shots: c.shots })) });
    storeServerResult(n, me);
  } catch (e) {
    if (e.code === 'already_played' && e.body && e.body.round) storeServerResult(n, e.body.round);
    else { r.onlineError = e.code || e.message; persist(); if (screen === 'result') showResult(n); return; }
  }
  persist();
  await netBoard(n);
  if (screen === 'result') showResult(n);
}
async function netBoard(n) {
  if (!NET.on) return;
  try { NET.board[n] = await api('GET', `/v1/daily/${n}/leaderboard?limit=10`); } catch (e) {}
}
async function netWeek() {
  if (!NET.on) return;
  try { NET.week = await api('GET', `/v1/weekly/${TODAY}/leaderboard?limit=10`); } catch (e) {}
}
async function netBack18(tot) {
  if (!NET.on) return null;
  const holes = G.cards.map(c => ({ n: c.n, slot: c.slot, shots: c.shots }));
  try {
    if (G.challenge && G.challenge.code) return await api('POST', `/v1/back18/${G.challenge.code}/rounds`, { physics: FL.PHYS_VERSION, holes });
    return await api('POST', '/v1/back18', { start: G.list[G.list.length - 1].n, physics: FL.PHYS_VERSION, holes });
  } catch (e) { return { error: e.code || e.message }; }
}
function boardHtml(n) {
  const b = NET.board[n];
  if (!b || !b.entries || !b.entries.length) return '';
  const me = b.me;
  const rows = b.entries.map(e => `<li class="${e.you ? 'me' : ''}"><span>${e.rank}</span><span>${esc(e.name)}</span><b>${e.total} (${vp(e.toPar)})</b></li>`).join('');
  const mine = me && !b.entries.some(e => e.you) ? `<li class="me"><span>${me.rank}</span><span>You</span><b>${me.total} (${vp(me.toPar)})</b></li>` : '';
  return `<h2>Leaderboard <span class="wk">${b.players} ${b.players === 1 ? 'player' : 'players'}</span></h2><ol class="hist lb">${rows}${mine}</ol>`;
}

// ---------- state ----------
let TODAY = FL.holeNumberFor(new Date());
let G = null; // { n, ranked, h, st, art }
let mode = 'home';
let aim = 0, club = 0, anim = null, follow = 0, hold = 0;
let strike = { x: 0, y: 0 }; // striking point on the ball, -3..3 each way (x: - draw, + fade; y: - backspin, + topspin)
let meter = { phase: 'idle', p: 0, power: 0, t0: 0 };
let putt = { range: 10 };
let view = null, intro = null, introEnd = 0;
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
const yd = v => (v < 5 ? (Math.round(v * 10) / 10).toFixed(1) : Math.round(v)) + ' yd'; // short putts read 0.6 yd, not 0 yd
const lieF = () => club === PUTTER ? 1 : LIEF[G.st.lie] * (club === 0 && G.st.lie !== T.TEE ? 0.9 : 1);
function scoreName(s, par, holed) {
  if (!holed) return 'Picked up';
  if (s === 1) return 'Hole in one';
  const d = s - par;
  return ({ '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', '0': 'Par', '1': 'Bogey', '2': 'Double bogey', '3': 'Triple bogey' })[d] || ('+' + d);
}
function toast(msg, ms) {
  const t = $('toast'), was = !t.hidden && !t.classList.contains('out');
  t.textContent = msg; t.hidden = false; t.classList.remove('out'); clearTimeout(toastTimer);
  if (!was) { t.classList.remove('in'); void t.offsetWidth; t.classList.add('in'); }
  toastTimer = setTimeout(() => { t.classList.add('out'); toastTimer = setTimeout(() => { t.hidden = true; t.classList.remove('out'); }, reduced ? 0 : 180); }, ms || 2200);
}
function readBreak() {
  const { h, st } = G;
  const dx = h.pin.x - st.x, dy = h.pin.y - st.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / d, uy = dy / d;
  const along = h.slope.x * ux + h.slope.y * uy, cross = h.slope.x * -uy + h.slope.y * ux;
  const word = v => Math.abs(v) < 0.35 ? 'slight ' : 'strong ';
  const a = Math.abs(along) < 0.12 ? 'Level' : word(along) + (along > 0 ? 'downhill' : 'uphill');
  const c = Math.abs(cross) < 0.12 ? 'straight' : word(cross) + 'break ' + (cross > 0 ? 'left to right' : 'right to left');
  return a.charAt(0).toUpperCase() + a.slice(1) + ', ' + c;
}
let hudKey = '';
function hud() {
  if (!G) return;
  const { h, st } = G;
  const onGreen = club === PUTTER && (st.lie === T.GREEN || st.lie === T.FRINGE);
  const key = [G.kind, G.idx, G.ranked, st.strokes, st.lie, club, putt.range, Math.round(st.x * 10), mode, assistOn()].join();
  if (key === hudKey) return; hudKey = key;
  // the bar shows the short form; the day/practice prefix hides on narrow phones
  const ht = holeTitle(), cut = ht.lastIndexOf(' · ');
  $('h-hole').innerHTML = cut > 0 ? `<span class="hd">${esc(ht.slice(0, cut))} · </span>${esc(ht.slice(cut + 3))}` : esc(ht);
  $('h-stroke').textContent = st.done ? 'Done' : 'Shot ' + (st.strokes + 1);
  $('h-mode').textContent = G.ranked ? 'Ranked' : assistOn() ? 'Practice · Assist' : 'Practice';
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
  G.escape = st.lie === T.TREES ? treeEscape() : null;
  if (G.escape) club = G.escape.d > 14 ? 5 : 6; // deep in the trees: a 9 iron hit hard climbs over them; near the edge, a wedge punch
  pickPuttRange();
  aim = G.escape ? G.escape.a : defaultAim();
  meter = { phase: 'idle', p: 0, power: 0, t0: 0 };
  strike = { x: 0, y: 0 };
  follow = 0; hudKey = '';
  hud(); drawMeter(); drawSpin();
}
function pickPuttRange() {
  const d = puttLen(G.st, G.h, distTo(G.st, G.h));
  putt.range = [4, 8, 12, 20, 30].find(r => r >= d * 1.35) || 30;
}
// In the trees, a shot at the pin through the forest gets knocked down every 15 yards. Find the
// shortest way back out to open ground, leaning toward the hole. Null when the way to the pin is open.
function treeEscape() {
  const { h, st } = G, d0 = distTo(st, h);
  const out = a => { const ux = FL.isin(a), uy = -FL.icos(a); for (let r = 1; r <= 80; r++) { const t = FL.terrainAt(h, st.x + ux * r, st.y + uy * r); if (t === T.OB) return null; if (t !== T.TREES) return { r, x: st.x + ux * r, y: st.y + uy * r }; } return null; };
  const toPin = FL.iatan2(h.pin.x - st.x, h.pin.y - st.y), straight = out(toPin);
  if (straight && straight.r <= 12) return null;
  let best = null;
  for (let a = 0; a < 1024; a += 8) {
    const o = out(a); if (!o) continue;
    const dx = h.pin.x - o.x, dy = h.pin.y - o.y, gain = Math.sqrt(dx * dx + dy * dy) - d0;
    const cost = o.r + 0.3 * Math.max(0, gain);
    if (!best || cost < best.cost) best = { a, d: o.r, cost };
  }
  return best;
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
// yards of flat green that a putt of distance d is worth: the fringe slows the ball about 2.7 times as much
function puttLen(st, h, d) {
  let fr = 0; const steps = Math.ceil(d / 0.25);
  for (let i = 0; i < steps; i++) { const k = (i + 0.5) / steps; if (FL.terrainAt(h, st.x + (h.pin.x - st.x) * k, st.y + (h.pin.y - st.y) * k) === T.FRINGE) fr += d / steps; }
  return d + fr * (4.5 / 1.65 - 1);
}
// putting meter value (0..110 on screen) -> stored putter power (tenths of a percent)
const puttP = m => Math.max(1, Math.min(1100, Math.round(m / 100 * putt.range / PUTT[1000] * 1000)));
function suggestedMeter() {
  const { h, st } = G, d = distTo(st, h);
  if (club === PUTTER) return Math.min(110, (puttLen(st, h, d) + 0.4) / putt.range * 100);
  const lf = lieF(), full = CARRY[club][100] * lf;
  if (G.escape && Math.abs(((aim - G.escape.a) % 1024 + 1536) % 1024 - 512) < 24) return G.escape.d > 14 ? 100 : FL.powerFor(CARRY[club], (G.escape.d + 8) / lf);
  if (full < d - 4) return null;
  return FL.powerFor(CARRY[club], (d - 3) / lf);
}

// ---------- rounds ----------
// G = { kind: 'daily' | 'practice' | 'back18', ranked, list: [{n, slot}], idx, cards: [], h, st, art, challenge }
const dayList = n => [{ n, slot: 1 }, { n, slot: 2 }];
const back18List = start => { const l = []; for (let d = start - 8; d <= start; d++) l.push(...dayList(d)); return l; };
// First visit: one click on the title puts the player on a practice tee (yesterday's first hole),
// with tips on screen. Their ranked round stays untouched for when they're ready.
function warmUp() { startRound('practice', [{ n: TODAY - 1, slot: 1 }], false, { warmup: true }); }
let coachTip = '';
function coach() {
  const el = $('toast');
  if (!G || !G.warmup || mode !== 'play' || paused || intro) { if (coachTip && el.textContent === coachTip) el.hidden = true; coachTip = ''; return; }
  if (!el.hidden && el.textContent !== coachTip) return; // let shot news show first
  const touch = matchMedia('(hover: none)').matches, sw = touch ? 'Tap Swing' : 'Press Space';
  const t = meter.phase === 'up' ? (club === PUTTER ? 'Again to set the putt\'s power: the blue tick is the distance' : 'Again to set the power. The blue tick is the distance to the pin')
    : meter.phase === 'down' ? 'Again as the marker crosses the white line'
    : club === PUTTER ? 'Putting: ' + sw.toLowerCase() + ' to start, again to set power'
    : G.st.strokes === 0 ? 'Warm-up hole. ' + sw + ' to start your swing'
    : (touch ? '◀ ▶ aim, − + change club. ' : '← → aim, ↑ ↓ change club. ') + 'Then swing';
  if (t !== coachTip || el.hidden) { coachTip = t; toast(t, 60000); }
}
function holeTitle() {
  if (!G) return '';
  if (G.warmup) return 'Warm-up hole';
  if (G.kind === 'back18') return 'Back 18 · Hole ' + (G.idx + 1);
  const n = G.list[0].n;
  const pre = G.ranked ? dayLabel(n) : n === TODAY - 1 ? 'Yesterday' : 'Practice ' + (n >= 1 ? '#' + n : dateLabel(n));
  return pre + ' · Hole ' + (G.idx + 1) + ' of 2';
}
function startRound(kind, list, ranked, extra) {
  if (ranked && save.results[list[0].n]) return showResult(list[0].n); // one ranked round a day
  if (ranked && NET.on && !(extra && extra.netChecked)) {
    const n = list[0].n;
    if (!(save.ticket && save.ticket.n === n && save.ticket.v === FL.PHYS_VERSION && save.ticket.holes)) { save.ticket = { n, v: FL.PHYS_VERSION, holes: [], at: Date.now() }; persist(); }
    showOverlay(`<div class="card"><p class="kick">${dayLabel(n)}</p><h1>Checking in…</h1><p class="note">Booking your ranked round on the leaderboard. If the server doesn't answer, you play offline.</p></div>`, 'wait');
    netStart(n).then(go => { if (!go) return showResult(n); if (screen === 'wait') startRound(kind, list, ranked, Object.assign({}, extra, { netChecked: true })); });
    return;
  }
  G = Object.assign({ kind, ranked, list, idx: 0, cards: [] }, extra || {});
  paused = false; banner = null; confetti = [];
  AU.music(null);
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
  mode = 'play'; view = null; glide = null; veil = 0; paused = false; banner = null; hideOverlay();
  AU.music(null); AU.ambience(true, h.wind.mph);
  if (st.done) return finishHole();
  setupShot();
  intro = reduced || !S.fly || G.warmup || st.strokes > 0 ? null : { t: 0 };
  if (!intro) banner = { text: G.warmup ? 'WARM-UP' : 'HOLE ' + (i + 1), sub: 'PAR ' + h.par + ' · ' + h.len + ' YDS', t: performance.now(), ms: 1600 };
}
function cardOf(h, st) { return { n: h.n, slot: h.slot, par: h.par, s: st.strokes, holed: st.holed, pen: st.pen, hd: Math.round(st.holedDist * 10) / 10, ends: st.ends.slice(), shots: st.shots.slice() }; }
const LIE_SND = { [T.TEE]: 'tee', [T.ROUGH]: 'rough', [T.TREES]: 'rough', [T.SAND]: 'sand' };
function takeShot(power, e) {
  const shot = { c: club, a: FL.wrapA(aim), p: power, e };
  if (club !== PUTTER) { if (strike.x) shot.sx = strike.x; if (strike.y) shot.sy = strike.y; }
  const { h, st } = G;
  const from = { x: st.x, y: st.y, lie: st.lie };
  const shotView = addressView(st.x, st.y, aim, club === PUTTER);
  const res = FL.applyShot(h, st, shot, true);
  if (G.ranked) { save.ticket.holes[G.idx] = st.shots.slice(); persist(); netProgress(); }
  // the strike sound follows the club, the lie, how far off the timing was (with the overswing pull) and the striking point
  const cue = club === PUTTER ? { p: power } : { c: club, q: Math.abs(FL.strikeError({ p: power, e })) / 100, sx: shot.sx || 0, sy: shot.sy || 0, p: power, lie: LIE_SND[from.lie] || 'fair' };
  AU.play(club === PUTTER ? 'putt' : 'hit', cue);
  buzz(club === PUTTER ? 15 : 35);
  mode = 'anim';
  anim = { res, i: 0, speed: club === PUTTER ? 1 : 2, from, view: shotView, trail: [], putt: club === PUTTER, aim, lastZ: 0, rustled: false, cue };
  follow = 0.001; hold = 0;
  drawMeter();
}
function endAnim() {
  const { res } = anim, wasPutt = anim.putt, fromD = distTo(anim.from, G.h); anim = null;
  AU.roll(0);
  const { h, st } = G;
  const d = distTo(st, h);
  const now = performance.now();
  if (res.out === 'holed') {
    const diff = st.strokes - h.par, name = scoreName(st.strokes, h.par, true);
    toast('In the hole! ' + name + '.', 2200);
    if (diff <= -1 || st.strokes === 1) { AU.play('fanfare', { big: diff <= -2 || st.strokes === 1 }, 0.3); AU.play('applause', { n: diff <= -2 ? 1 : 0.8 }, 0.2); burst(diff <= -2 ? 120 : 70); if (!G.warmup) PORTAL.happy(); }
    else if (diff === 0) AU.play('applause', { n: 0.4 }, 0.2);
    else if (diff >= 2) AU.play('groan', null, 0.2);
    banner = { text: name.toUpperCase() + '!', t: now, ms: 2200, gold: diff <= 0 };
    buzz([20, 60, 20]);
  }
  else if (res.out === 'water') { toast('Splash. One-stroke penalty, dropped by the water.', 2600); AU.play('groan', null, 0.1); banner = { text: 'WATER HAZARD', sub: '+1 STROKE', t: now, ms: 1500 }; }
  else if (res.out === 'ob') { toast('Out of bounds. Stroke and distance.', 2600); AU.play('groan'); banner = { text: 'OUT OF BOUNDS', sub: '+1 STROKE', t: now, ms: 1500 }; }
  else if (res.lie === T.GREEN) { toast('On the green, ' + yd(d) + ' to go'); if (wasPutt && d < 0.7 && fromD > 2.5) AU.play('ooh', null, 0.05); }
  else toast(LIE_NAME[res.lie] + ', ' + yd(d) + ' to go');
  if (!wasPutt && res.out === 'stop' && res.lie === T.SAND) banner = { text: 'BUNKER', t: now, ms: 1100 };
  if (!st.done && !wasPutt && res.out === 'stop' && res.lie === T.GREEN) banner = { text: 'ON THE GREEN', t: now, ms: 1200 };
  if (st.done && !st.holed) { toast('Picked up after ' + FL.MAX_STROKES + ' strokes. Scores ' + (FL.MAX_STROKES + 1) + '.', 2600); banner = { text: 'PICKED UP', t: now, ms: 1600 }; }
  if (st.done) { mode = 'wait'; const tok = G; setTimeout(() => { if (mode === 'wait' && G === tok) finishHole(); }, st.holed ? 2200 : 1600); return; }
  mode = 'play'; startGlide(900);
  setupShot();
}
function finishHole() {
  G.cards[G.idx] = cardOf(G.h, G.st);
  if (G.idx < G.list.length - 1) return showBetween();
  finishRound();
}
function finishRound() {
  mode = 'result'; AU.ambience(false); AU.music('title');
  const tot = G.cards.reduce((a, c) => a + c.s, 0), par = G.cards.reduce((a, c) => a + c.par, 0);
  if (G.kind === 'daily' && G.ranked) {
    const n = G.list[0].n;
    const holes = G.cards.map(c => Object.assign({}, c, { ok: FL.replayRound(c.n, c.shots, c.slot).strokes === c.s }));
    save.results[n] = { s: tot, par, holes, v: FL.PHYS_VERSION };
    const tid = save.ticket && save.ticket.id;
    save.ticket = null; persist();
    showResult(n);
    netSubmit(n, tid);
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
      <tr class="me"><td>You</td>${cs.map(c => `<td class="${scoreCls(c)}"${c ? ` aria-label="${c.holed ? c.s + ', ' + scoreName(c.s, c.par, true) : 'picked up'}"` : ''}><span>${c ? (c.holed ? c.s : 'X') : ''}</span></td>`).join('')}<td>${sTot}</td></tr>
      ${other ? `<tr><td>${esc(G.challenge.name)}</td>${part.map((_, i) => `<td>${other[s + i] || ''}</td>`).join('')}<td>${oTot || ''}</td></tr>` : ''}</table>`);
  }
  return rows.join('');
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- overlays and menus ----------
// The overlay sits below the view in portrait, and beside it in landscape, so the
// course keeps flying past behind every menu.
const landscape = matchMedia('(orientation: landscape) and (max-height: 560px), (min-width: 900px) and (min-height: 561px) and (orientation: landscape)');
function placeOverlay() {
  const st = document.querySelector('.stage'), ov = $('ov');
  if (landscape.matches) { ov.style.top = st.offsetTop + 'px'; ov.style.left = (st.offsetLeft + st.offsetWidth + 10) + 'px'; }
  else { ov.style.top = (st.offsetTop + st.offsetHeight + 6) + 'px'; ov.style.left = '0px'; }
}
addEventListener('resize', placeOverlay);
landscape.addEventListener && landscape.addEventListener('change', () => setTimeout(placeOverlay, 50));
let screen = '';
function showOverlay(html, name) {
  const fresh = (name || '') !== screen || $('ov').hidden;
  screen = name || '';
  $('ov').innerHTML = html; $('ov').hidden = false;
  if (fresh) { const o = $('ov'); o.classList.remove('enter'); void o.offsetWidth; o.classList.add('enter'); } // a new screen slides in; a refresh of the same one doesn't
  placeOverlay(); if (fresh) $('ov').scrollTop = 0;
  document.body.dataset.screen = screen;
  if (!paused) { $('h-hole').textContent = 'Fairway Legend Daily'; $('h-stroke').textContent = ''; $('h-mode').hidden = true; }
  $('h-menu').hidden = screen === 'title' || screen === 'home';
  const f = $('ov').querySelector('[autofocus]'); if (f && !matchMedia('(hover: none)').matches) f.focus({ preventScroll: true });
}
function hideOverlay() { if ($('ov').contains(document.activeElement)) document.activeElement.blur(); $('ov').hidden = true; $('h-mode').hidden = false; $('h-menu').hidden = false; hudKey = ''; screen = ''; document.body.dataset.screen = 'play'; }
function countdown() {
  const now = new Date(), mid = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  let s = Math.max(0, Math.floor((mid - now) / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60); s %= 60;
  return hh + ':' + String(mm).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dateLabel = n => FL.dateForHole(n).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const dayLabel = n => n >= 1 ? 'Day #' + n : dateLabel(n);
const backBtn = (act, label) => `<button class="back" data-act="${act || 'home'}">◀ ${label || 'Back'}</button>`;
function menuMode() {
  // the flyover behind the menus always shows today's first hole
  paused = false; anim = null; intro = null; meter.phase = 'idle'; banner = null; confetti = []; glide = null; veil = 0;
  const h1 = FL.getHole(TODAY, 1);
  if (!homeHole || homeHole.h !== h1) homeHole = { h: h1, st: FL.newRound(h1), art: renderGround(h1) };
  G = { kind: 'home', list: dayList(TODAY), idx: 0, cards: [], h: homeHole.h, st: homeHole.st, art: homeHole.art };
  AU.ambience(false); AU.music('title');
}
let homeHole = null;

function titleScreen() {
  mode = 'title'; menuMode(); AU.music(null);
  showOverlay(`
    <div class="card title">
      <button class="big" data-act="start" autofocus>Press start</button>
      <p class="note center">A new pair of holes every day. One ranked round. Share your card.</p>
      <p class="note center dim">Tap the button, or press Enter. Sound starts after you press start.</p>
    </div>`, 'title');
}
function home() {
  syncPro();
  TODAY = FL.holeNumberFor(new Date());
  mode = 'home'; menuMode();
  const h1 = FL.getHole(TODAY, 1), h2 = FL.getHole(TODAY, 2);
  const r = save.results[TODAY], tk = save.ticket && save.ticket.n === TODAY && save.ticket.v === FL.PHYS_VERSION && save.ticket.holes;
  const wk = week();
  const main = r ? `<button class="big" data-act="result" autofocus>See today's result</button>`
    : tk ? `<button class="big" data-act="ranked" autofocus>Resume your ranked round</button>`
    : `<button class="big" data-act="ranked" autofocus>Tee off: ranked round</button>`;
  showOverlay(`
    <div class="card home">
      <p class="kick">${dayLabel(TODAY)} · ${FL.DAY_NAMES[FL.weekdayOf(TODAY)]}</p>
      <h1>Today's two holes</h1>
      <p class="facts"><b>Par ${h1.par + h2.par}</b> · hole 1: par ${h1.par}, ${h1.len} yd · hole 2: par ${h2.par}, ${h2.len} yd</p>
      ${main}
      <p class="note">${r ? `You shot ${r.s} (${vp(r.s - r.par)}). New holes in <span class="cd">${countdown()}</span>.` : tk ? 'Your ranked round is in progress. Pick up where you left off.' : 'One ranked attempt at both holes. It counts as soon as you tee off.'}</p>
      <p class="wklab"><span>This week</span><b>${wk.played ? vp(wk.tot) : ''}</b></p>
      <div class="week" aria-label="This week">${wk.days.map((d, i) => `<span class="${d.today ? 'on' : ''}" style="--h:${6 + i * 3}px"><i></i>${DAYS[i]}<b>${d.r ? vp(d.r.s - d.r.par) : d.future ? '' : '–'}</b></span>`).join('')}</div>
      <nav class="menu">
        <button data-act="practice">Practice<small>Yesterday and the archive</small></button>
        <button data-act="b18s"><span>The Back 18<span class="pro">Pro</span></span><small>18 holes, challenge a friend</small></button>
        <button data-act="stats">Stats<small>Streaks and history</small></button>
        <button data-act="help">How to play<small>Swing, putting, scoring</small></button>
        <button data-act="golfer" class="gbtn"><span>Golfer<small>${esc(LOOKS.cur().name)}</small></span><canvas class="gico" width="42" height="60" data-gid="cur" data-scene="0" aria-hidden="true"></canvas></button>
        <button data-act="settings">Settings<small>Sound, music, controls</small></button>
      </nav>
      ${r ? '' : `<p class="note">Next day in <span class="cd">${countdown()}</span></p>`}
    </div>`, 'home');
  paintGolfers();
}
let archiveDay = null;
function practiceScreen() {
  mode = 'home'; menuMode();
  const played = !!save.results[TODAY];
  const maxDay = played ? TODAY : TODAY - 1, minDay = TODAY - 365;
  if (archiveDay === null || archiveDay > maxDay || archiveDay < minDay) archiveDay = TODAY - 1;
  const ah1 = FL.getHole(archiveDay, 1), ah2 = FL.getHole(archiveDay, 2), ar = save.results[archiveDay];
  showOverlay(`
    <div class="card">
      ${backBtn()}
      <h1>Practice</h1>
      <p class="note">Practice rounds never count toward your stats or streak.</p>
      <button class="big" data-act="yday" autofocus>Yesterday's holes</button>
      ${played ? `<button data-act="again">Today's holes again</button>` : `<p class="note">Today's holes open for practice after your ranked round.</p>`}
      <h2>Course archive</h2>
      <div class="stepper">
        <button data-act="arc-prev" aria-label="Earlier day" ${archiveDay <= minDay ? 'disabled' : ''}>◀</button>
        <div><b>${dayLabel(archiveDay)}</b><small>${dateLabel(archiveDay)} · par ${ah1.par + ah2.par}${ar ? ' · you shot ' + vp(ar.s - ar.par) : ''}</small></div>
        <button data-act="arc-next" aria-label="Later day" ${archiveDay >= maxDay ? 'disabled' : ''}>▶</button>
      </div>
      <div class="two"><button data-act="arc-play">Play this day</button><button data-act="arc-rand">Random day</button></div>
    </div>`, 'practice');
}
function back18Screen() {
  mode = 'home'; menuMode();
  const s = TODAY - 9, e = TODAY - 1;
  showOverlay(`
    <div class="card">
      ${backBtn()}
      <h1>The Back 18 <span class="pro">Pro</span></h1>
      <p class="note">Play the last 18 daily holes (${dateLabel(s)} to ${dateLabel(e)}) as one round, then send a friend a code so they can play the same 18 against your card. Free while in testing.</p>
      <label class="fld">Your name for challenges <input id="nm" maxlength="12" value="${esc(save.name || '')}" autocomplete="nickname"></label>
      <button class="big" data-act="b18">Play the Back 18</button>
      <h2>Got a challenge code?</h2>
      <label class="fld">Challenge code <input id="code" placeholder="FL18-…" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
      <button data-act="code">Take the challenge</button>
      <p class="note" id="code-msg" role="status"></p>
    </div>`, 'b18');
}
// ---------- golfers: six presets, and the Pro character creator (see golfer.js) ----------
let draft = null, draftPart = 'shirt', draftBase = 0;
const lookFor = id => id === 'cur' ? LOOKS.cur() : id === 'draft' ? draft : id === 'custom' ? LOOKS.custom : LOOKS.byId(id);
function paintGolfers(now) {
  for (const c of $('ov').querySelectorAll('canvas[data-gid]')) { const l = lookFor(c.dataset.gid); if (l) LOOKS.paint(c, l, c.id === 'gprev' ? now || 0 : 0, c.dataset.scene !== '0'); }
}
// the big preview breathes and blinks; repaint only when its frame changes
let gAnimOn = false;
function golferAnim() {
  if (gAnimOn) return; gAnimOn = true; let last = '';
  const step = now => {
    const c = $('gprev'); if (!c || $('ov').hidden) { gAnimOn = false; return; }
    const f = reduced ? '0' : Math.floor(now / 700) % 2 + '|' + (now % 4200 > 4050);
    if (f !== last) { last = f; const l = lookFor(c.dataset.gid); if (l) LOOKS.paint(c, l, reduced ? 0 : now); }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function golferScreen() {
  mode = 'home'; menuMode(); syncPro();
  const L = LOOKS.cur(), pro = hasPro(), cu = LOOKS.custom;
  const list = LOOKS.PRESETS.concat(cu ? [cu] : []);
  const on = id => id === (LOOKS.sel === 'custom' && !pro ? 'ace' : LOOKS.sel) && (id !== 'custom' || pro);
  showOverlay(`
    <div class="card golfer">
      ${backBtn()}
      <h1>Golfer</h1>
      <div class="gstage"><canvas id="gprev" width="264" height="216" data-gid="cur" role="img" aria-label="${esc(L.name)}"></canvas>
        <p><b>${esc(L.name)}</b><small>${esc(L.blurb || 'Your own design')}</small></p></div>
      <div class="glist" role="radiogroup" aria-label="Choose your golfer">
        ${list.map(l => `<button class="gpick" role="radio" aria-checked="${on(l.id)}" data-act="gsel" data-id="${l.id}" ${l.id === 'custom' && !pro ? 'disabled' : ''} ${on(l.id) ? 'autofocus' : ''}><canvas width="88" height="132" data-gid="${l.id}" aria-hidden="true"></canvas><span>${esc(l.name)}${l.id === 'custom' ? '<span class="pro">Pro</span>' : ''}</span></button>`).join('')}
      </div>
      <p class="note">Looks only. Every golfer hits the ball the same way.</p>
      <div class="b18">
        <h2>Character creator <span class="pro">Pro</span></h2>
        <p class="note">${pro ? 'Design your own golfer: skin, hair, shirt, trousers, hat and shoe colours, plus hair style, hat and build.' : 'Pro unlocks the creator. Try it now; using your design needs Pro.'}</p>
        <button data-act="gmake">${cu ? 'Edit your golfer' : 'Create your own'}</button>
      </div>
    </div>`, 'golfer');
  paintGolfers(); golferAnim();
}
function makerScreen() {
  mode = 'home'; menuMode(); syncPro();
  const pro = hasPro(), d = draft, cols = LOOKS.SWATCH[draftPart], val = d[draftPart].toLowerCase();
  const seg = (k, opts, label) => `<div class="seg" role="radiogroup" aria-label="${label}"><span>${label}</span><div>${opts.map(([v, n]) => `<button role="radio" aria-checked="${d[k] === v}" data-act="gopt" data-k="${k}" data-v="${v}">${n}</button>`).join('')}</div></div>`;
  const rp = LOOKS.ramp(d[draftPart]);
  showOverlay(`
    <div class="card maker">
      ${backBtn('golfer', 'Golfers')}
      <h1>Creator <span class="pro">Pro</span></h1>
      <div class="gstage mk"><canvas id="gprev" width="264" height="216" data-gid="draft" role="img" aria-label="Your golfer"></canvas></div>
      <div class="two"><button data-act="grand">Randomise</button><button data-act="gbase">Preset: ${esc(LOOKS.PRESETS[draftBase].name)} ▶</button></div>
      <label class="fld">Name <input id="gname" maxlength="12" value="${esc(d.name)}" autocomplete="off"></label>
      <h2>Shape</h2>
      ${seg('build', LOOKS.BUILDS, 'Build')}${seg('hairStyle', LOOKS.HAIRS, 'Hair')}${seg('hat', LOOKS.HATS, 'Hat')}
      <h2>Colours</h2>
      <div class="parts" role="tablist" aria-label="Part to colour">${LOOKS.PARTS.map(p => `<button role="tab" aria-selected="${p === draftPart}" data-act="gpart" data-p="${p}"><i style="background:${d[p]}"></i>${LOOKS.PART_NAMES[p]}</button>`).join('')}</div>
      <div class="sw" role="radiogroup" aria-label="${LOOKS.PART_NAMES[draftPart]} colour">${cols.map(c => `<button role="radio" aria-checked="${c === val}" aria-label="${c}" data-act="gcol" data-c="${c}" style="--c:${c}"></button>`).join('')}</div>
      <div class="ramp"><span>Shading</span>${[0, 1, 2].map(t => `<i style="background:${rp[t]}" title="${['Shade', 'Base', 'Light'][t]}"></i>`).join('')}
        <label>Any colour <input type="color" id="gany" value="${val}" aria-label="Any ${LOOKS.PART_NAMES[draftPart].toLowerCase()} colour"></label></div>
      ${pro ? `<button class="big" data-act="gsave">Use this golfer</button>` : `<button class="big" data-act="gpro">Unlock with Pro</button><p class="note center">Pro also unlocks the Back 18 and 12 extra hours to finish a daily round.</p>`}
    </div>`, 'maker');
  paintGolfers(); golferAnim();
}
// keep focus on the same control after a refresh, so keyboard players don't lose their place
function refocus(b) {
  const sel = ['act', 'k', 'v', 'c', 'p', 'id'].filter(k => b.dataset[k]).map(k => `[data-${k}="${b.dataset[k]}"]`).join('');
  const n = sel && $('ov').querySelector('button' + sel); if (n) n.focus({ preventScroll: true });
}
const GACTS = new Set(['golfer', 'gsel', 'gmake', 'gopt', 'gpart', 'gcol', 'grand', 'gbase', 'gsave', 'gpro']);
function golferAct(a, b) {
  if (a === 'golfer') golferScreen();
  else if (a === 'gsel') { LOOKS.select(b.dataset.id); golferScreen(); refocus(b); }
  else if (a === 'gmake') { draft = LOOKS.clean(LOOKS.custom || Object.assign({}, LOOKS.cur(), { name: save.name || 'You' })); draftPart = 'shirt'; draftBase = Math.max(0, LOOKS.PRESETS.findIndex(p => p.id === LOOKS.cur().id)); makerScreen(); }
  else if (a === 'gopt') { draft[b.dataset.k] = b.dataset.v; makerScreen(); refocus(b); }
  else if (a === 'gpart') { draftPart = b.dataset.p; makerScreen(); refocus(b); }
  else if (a === 'gcol') { draft[draftPart] = b.dataset.c; makerScreen(); refocus(b); }
  else if (a === 'grand') { draft = LOOKS.random({ name: draft.name }); makerScreen(); refocus(b); }
  else if (a === 'gbase') { draftBase = (draftBase + 1) % LOOKS.PRESETS.length; draft = LOOKS.clean(Object.assign({}, LOOKS.PRESETS[draftBase], { name: draft.name })); makerScreen(); refocus(b); }
  else if (a === 'gsave') { if (!hasPro()) return; LOOKS.saveCustom(draft); toast('Saved. ' + LOOKS.custom.name + ' tees off next.', 1800); golferScreen(); }
  else if (a === 'gpro') { toast('Pro isn\'t on sale yet. Your design is kept until you leave this screen.', 2600); AU.play('error'); }
}
function statsScreen() {
  mode = 'home'; menuMode();
  if (NET.on && !statsScreen.asked) { statsScreen.asked = true; netWeek().then(() => { if (screen === 'stats') statsScreen(); setTimeout(() => { statsScreen.asked = false; }, 30000); }); }
  const sk = streaks(), wk = week();
  const keys = Object.keys(save.results).map(Number).sort((a, b) => b - a);
  const buckets = [['−3 or better', d => d <= -3], ['−2', d => d === -2], ['−1', d => d === -1], ['Level', d => d === 0], ['+1', d => d === 1], ['+2', d => d === 2], ['+3 or worse', d => d >= 3]];
  const counts = buckets.map(([, fn]) => keys.filter(k => fn(save.results[k].s - save.results[k].par)).length), top = Math.max(1, ...counts);
  const last = save.results[TODAY] ? save.results[TODAY].s - save.results[TODAY].par : null;
  showOverlay(`
    <div class="card">
      ${backBtn()}
      <h1>Stats</h1>
      <dl class="stats">
        <div><dt>Played</dt><dd>${sk.played}</dd></div>
        <div><dt>Streak</dt><dd>${sk.cur}</dd></div>
        <div><dt>Best</dt><dd>${sk.best}</dd></div>
        <div><dt>Avg</dt><dd>${sk.avg === null ? '–' : (sk.avg > 0 ? '+' : '') + sk.avg.toFixed(1)}</dd></div>
      </dl>
      <h2>This week <span class="wk">${wk.played ? vp(wk.tot) + ' over ' + wk.played + (wk.played === 1 ? ' day' : ' days') : ''}</span></h2>
      <div class="week">${wk.days.map((d, i) => `<span class="${d.today ? 'on' : ''}" style="--h:${6 + i * 3}px"><i></i>${DAYS[i]}<b>${d.r ? vp(d.r.s - d.r.par) : d.future ? '' : '–'}</b></span>`).join('')}</div>
      ${NET.week && NET.week.entries && NET.week.entries.length ? `<h2>Weekly leaderboard <span class="wk">${NET.week.players} players</span></h2><ol class="hist lb">${NET.week.entries.map(e => `<li class="${e.you ? 'me' : ''}"><span>${e.rank}</span><span>${esc(e.name)}</span><b>${vp(e.score)}</b></li>`).join('')}</ol><p class="note">A missed day counts +${NET.week.missedDayPenalty}.</p>` : `<p class="note">Holes get harder through the week.${NET.on ? '' : ' A shared weekly leaderboard needs the online server.'}</p>`}
      <h2>Score spread</h2>
      ${keys.length ? `<div class="spread">${buckets.map(([name, fn], i) => `<div class="bar${last !== null && fn(last) ? ' me' : ''}"><span>${name}</span><i style="width:${Math.max(2, counts[i] / top * 100)}%"></i><b>${counts[i]}</b></div>`).join('')}</div>` : '<p class="note">Play a ranked round to start your record.</p>'}
      ${keys.length ? `<h2>Recent rounds</h2><ol class="hist">${keys.slice(0, 14).map(k => { const r = save.results[k]; return `<li><span>${dayLabel(k)}</span><span class="dim">${dateLabel(k)}</span><b>${r.s} (${vp(r.s - r.par)})</b></li>`; }).join('')}</ol>` : ''}
    </div>`, 'stats');
}
let settingsFrom = 'home', resetArmed = false;
const sl = (key, label) => `<label><span>${label}</span><input type="range" min="0" max="10" step="1" value="${Math.round(S[key] * 10)}" data-set="${key}" aria-label="${label} volume"><output>${Math.round(S[key] * 10)}</output></label>`;
function settingsScreen(from) {
  if (from) settingsFrom = from;
  if (!paused) { mode = 'home'; menuMode(); }
  const tg = (key, label, hint) => `<div class="tog"><span>${label}<small>${hint}</small></span><button data-tog="${key}" aria-pressed="${!!S[key]}">${S[key] ? 'On' : 'Off'}</button></div>`;
  showOverlay(`
    <div class="card">
      ${backBtn(settingsFrom === 'pause' ? 'pause' : 'home')}
      <h1>Settings</h1>
      <h2>Sound</h2>
      <div class="set">
        ${tg('muted', 'Mute everything', 'Same as the speaker button at the top')}
        ${sl('sfx', 'Effects')}${sl('music', 'Music')}${sl('amb', 'Ambience')}
      </div>
      <h2>Play</h2>
      <div class="set">
        ${tg('fly', 'Hole flyover', 'Fly down each hole before you tee off')}
        ${tg('hint', 'Power hint', 'Blue tick on the meter for the distance')}
        ${tg('haptics', 'Vibration', 'Buzz on each swing click (Android)')}
      </div>
      <h2>Accessibility</h2>
      <div class="set">
        ${tg('assist', 'Timing assist', 'Slower meter and a wider snap window. Practice only: never in ranked rounds or the Back 18')}
        ${tg('calm', 'Reduce motion', 'No flyover, flashing, confetti or camera glide')}
        ${tg('shapes', 'Score shapes', 'Circles and squares on scorecards, as well as colour')}
        ${tg('plain', 'Plain text', 'A clearer, non-pixel font')}
        ${tg('saver', 'Battery saver', '30 frames a second and a shorter view distance')}
      </div>
      <h2>Online leaderboard</h2>
      <p class="note">Leave this empty to play offline. With a server, ranked rounds are checked and ranked against everyone.</p>
      <label class="fld">Server address <input id="srv" value="${esc(S.server)}" placeholder="https://…" inputmode="url" autocomplete="off" spellcheck="false"></label>
      <button data-act="srv">Save and connect</button>
      <p class="note" role="status">${esc(NET.status)}</p>
      <h2>Data</h2>
      <p class="note">Your results, streak and settings live in this browser only.</p>
      <button data-act="reset" class="${resetArmed ? 'danger' : ''}">${resetArmed ? 'Tap again to erase everything' : 'Reset stats and streak'}</button>
      <p class="note dim">Physics ${FL.PHYS_VERSION} · build ${BUILD}</p>
    </div>`, 'settings');
}
const HELP = [
  ['The daily round', `<p>Every day brings two new holes. Everyone in the world gets the same two.</p><p>You get <b>one ranked round</b>. Your score is the total for both holes, and it counts as soon as you tee off. If you leave mid-round you can pick it up again later today.</p><p>Finish to get a share card, a streak and your place in the field. Practice the holes as often as you like afterwards.</p>`],
  ['Aim and club', `<p><b>Aim</b> with the ◀ ▶ buttons, the arrow keys, or by dragging sideways on the view. The map in the corner shows the whole hole and your aim line.</p><p><b>Clubs</b>: − and + (or ↑ ↓). The flashing marker on the course is where the ball lands with no wind. The best club is picked for you each shot.</p><p>Watch the <b>wind</b> box in the bottom corner: the arrow shows where it blows.</p>`],
  ['The swing', `<div class="diag" aria-hidden="true"><i class="z0"></i><i class="z1"></i><i class="z2"></i><i class="z3"></i><em style="left:16%">1</em><em style="left:70%">2</em><em style="left:16.5%;top:62%">3</em></div><p>Three clicks: Space, the Swing button, or tap the meter.</p><ol><li><b>Start</b> the swing. The marker runs right.</li><li><b>Set power</b> where you want it. Past 100% goes further but is harder to time.</li><li><b>Snap</b>: stop the marker on the white line as it comes back. Early hooks left, late slices right, and a miss costs distance too.</li></ol><p>Past 100% the ball goes further, but the swing pulls left, the marker comes back faster and there's no perfect window: any miss is bigger.</p><p><b>Striking point</b>: tap the ball beside the Swing button (or W A S D, X to centre). Left of centre draws the ball (starts right, curves left), right fades it. Top gives topspin: lower and more roll. Bottom gives backspin: higher, it stops quickly and can spin back on the green. It resets after each shot.</p>`],
  ['Putting', `<p>Putting is two clicks: start, then set the power.</p><p>The meter scales to the putt. Its labels are yards on a flat green, and the blue tick is the power for the distance to the hole.</p><p>The grid shows the slope, and the yellow dots roll downhill. The info line under the view reads the break for you.</p>`],
  ['Hazards and scoring', `<p><b>Water</b> costs a stroke and you drop beside it. <b>Out of bounds</b> costs a stroke and you play again from the same spot.</p><p>Bunkers and trees cut your power. The Sand Wedge is the best club out of sand.</p><p>After ten strokes on a hole you pick up and score 11. Birdies and better get a cheer.</p>`],
  ['Controls', `<table class="keys"><tr><th>Swing</th><td>Space · Swing button · tap meter</td></tr><tr><th>Aim</th><td>← → (Shift for fine) · ◀ ▶ · drag the view</td></tr><tr><th>Club</th><td>↑ ↓ · − +</td></tr><tr><th>Pause</th><td>Esc or P · Menu button</td></tr><tr><th>Skip flyover</th><td>Tap the view · Space</td></tr></table><p>On a phone, turn it sideways for a bigger view with the controls beside it.</p>`],
];
let helpPage = 0, helpFrom = 'home';
function helpScreen(page, from) {
  if (from) helpFrom = from;
  helpPage = Math.max(0, Math.min(HELP.length - 1, page || 0));
  if (!paused) { mode = 'home'; menuMode(); }
  const [t, body] = HELP[helpPage], lastPage = helpPage === HELP.length - 1;
  showOverlay(`
    <div class="card help">
      ${backBtn(helpFrom === 'pause' ? 'pause' : 'home', helpFrom === 'first' ? 'Skip' : 'Back')}
      <p class="kick">How to play · ${helpPage + 1} of ${HELP.length}</p>
      <h1>${t}</h1>
      <div class="body">${body}</div>
      <div class="dots">${HELP.map((_, i) => `<i class="${i === helpPage ? 'on' : ''}"></i>`).join('')}</div>
      <div class="two">
        <button data-act="help-prev" ${helpPage === 0 ? 'disabled' : ''}>◀ Previous</button>
        <button class="${lastPage ? 'big' : ''}" data-act="${lastPage ? (helpFrom === 'pause' ? 'pause' : 'home') : 'help-next'}" autofocus>${lastPage ? (helpFrom === 'pause' ? 'Back to the game' : 'Got it') : 'Next ▶'}</button>
      </div>
    </div>`, 'help');
}
let paused = false, pausedAt = 0;
function pause() {
  if (paused || !(mode === 'play' || mode === 'anim')) return;
  if (mode === 'anim') return; // wait for the ball to stop
  paused = true; pausedAt = performance.now();
  AU.play('back');
  pauseScreen();
}
function pauseScreen() {
  const ranked = G.ranked;
  showOverlay(`
    <div class="card">
      <p class="kick">${holeTitle()} · Par ${G.h.par}</p>
      <h1>Paused</h1>
      <p class="facts">Shot ${G.st.strokes + 1} · ${yd(distTo(G.st, G.h))} to the pin${G.cards.length ? ' · ' + vp(G.cards.reduce((a, c) => a + c.s - c.par, 0)) + ' before this hole' : ''}</p>
      <button class="big" data-act="resume" autofocus>Resume</button>
      <div class="set vol">${sl('sfx', 'Effects')}${sl('music', 'Music')}</div>
      <div class="two"><button data-act="help-p">How to play</button><button data-act="settings-p">Settings</button></div>
      ${ranked ? '' : `<button data-act="restart">Restart this hole</button>`}
      <button data-act="quit">Quit to menu</button>
      <p class="note">${ranked ? 'Your ranked round is saved shot by shot. Resume it from the menu any time today.' : 'Practice rounds are not saved.'}</p>
    </div>`, 'pause');
}
function resume() {
  if (!paused) return;
  paused = false;
  if (meter.phase !== 'idle') meter.t0 += performance.now() - pausedAt;
  hideOverlay(); AU.play('select'); hud();
}
function shareText(n, r) {
  const hs = resHoles(r), sk = streaks(), wk = week();
  const f = dayField(n), mine = hs.reduce((a, c) => a + capS(c), 0);
  const o = r.online, top = fieldTop(f, mine), place = o && o.players >= 30 ? `Top ${o.topPercent}% of ${o.players}` : top <= 50 ? `Top ${top}% vs bots` : `Beat ${100 - top}% of bots`;
  return `Fairway Legend #${n}  Par ${r.par}\n${vp(r.s - r.par)} (${r.s})  ·  ${place}\n` +
    hs.map((c, i) => `${i + 1}  ${squares(c)}`).join('\n') + `\nStreak ${sk.cur}  ·  Week ${vp(wk.tot)}`;
}
function showResult(n) {
  const r = save.results[n], hs = resHoles(r), sk = streaks();
  const board = NET.board[n], real = board && board.players >= 30 && board.spread;
  const f = real ? Object.entries(board.spread).flatMap(([t, c]) => Array(c).fill(Number(t))) : hs.length === 2 ? dayField(n) : FL.getHole(n, 1).field;
  if (NET.on && r.online && !board && !showResult.asked) { showResult.asked = true; netBoard(n).then(() => { showResult.asked = false; if (screen === 'result') showResult(n); }); }
  const mine = hs.reduce((a, c) => a + capS(c), 0);
  const okAll = hs.every(c => c.ok);
  if (G) G.challenge = null;
  if (mode !== 'result') { mode = 'home'; menuMode(); }
  showOverlay(`
    <div class="card result">
      ${backBtn('home', 'Menu')}
      <p class="kick">${dayLabel(n)} · Par ${r.par}</p>
      <h1>${r.s - r.par === 0 ? 'Level par' : vp(r.s - r.par)}</h1>
      <p class="facts">${r.s} strokes · ${hs.map((c, i) => `hole ${i + 1}: ${scoreName(c.s, c.par, c.holed).toLowerCase()}`).join(', ')}</p>
      <pre id="share">${shareText(n, r)}</pre>
      <button class="big" data-act="copy" autofocus>${navigator.share && matchMedia('(hover: none)').matches ? 'Share result' : 'Copy result'}</button>
      ${r.online ? `<p class="facts"><b>Rank ${r.online.rank} of ${r.online.players}</b> · top ${r.online.topPercent}% of real players</p>` : r.onlineError ? `<p class="note">Not on the leaderboard: ${esc(r.onlineError)}.</p>` : ''}
      ${boardHtml(n)}
      <h2>${real ? 'Score spread' : "Today's field"}</h2>
      <div class="spread">${spreadRows(f, r.par, mine)}</div>
      <p class="note">${real ? `How all ${board.players} players scored today.` : `The field is ${f.length} simulated golfers who play every hole before it goes live.${NET.on ? ' Real scores replace it once 30 players are in.' : ''}`}</p>
      <dl class="stats">
        <div><dt>Streak</dt><dd>${sk.cur}</dd></div><div><dt>Best</dt><dd>${sk.best}</dd></div><div><dt>Week</dt><dd>${vp(week().tot)}</dd></div>
      </dl>
      <p class="note">Replay check: ${okAll ? 'passed' : 'failed'} (${hs.reduce((a, c) => a + c.shots.length, 0)} shots re-simulated, physics ${r.v}). <button class="link" data-act="replay">Copy replay data</button></p>
      <p class="note">Next day in <span class="cd">${countdown()}</span></p>
      <div class="two"><button data-act="again">Practise these holes</button><button data-act="home">Menu</button></div>
    </div>`, 'result');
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
      <button class="big" data-act="next" autofocus>Next: hole ${G.idx + 2}, par ${h.par}, ${h.len} yd</button>
      ${G.ranked ? '<p class="note">Your round is saved. You can leave and finish it later today.</p>' : ''}
    </div>`, 'between');
}
function showPracticeEnd(tot, par) {
  if (G.warmup) return showOverlay(`
    <div class="card result">
      <p class="kick">Warm-up · par ${par}</p>
      <h1>${scoreName(tot, par, G.cards[0].holed)}</h1>
      <p class="facts">That one didn't count. Today's two holes are ready: one ranked try, and your score is the total.</p>
      <button class="big" data-act="ranked" autofocus>Tee off: ranked round</button>
      <div class="two"><button data-act="warmup">Another warm-up</button><button data-act="help">How to play</button></div>
      <button data-act="home">Menu</button>
    </div>`, 'result');
  showOverlay(`
    <div class="card result">
      <p class="kick">Practice · ${dayLabel(G.list[0].n)}</p>
      <h1>${tot - par === 0 ? 'Level par' : vp(tot - par)}</h1>
      <p class="facts">${tot} strokes over two holes, par ${par}. This one doesn't count.</p>
      <div class="two"><button class="big" data-act="prac-again" autofocus>Play them again</button><button data-act="home">Menu</button></div>
    </div>`, 'result');
}
function showBack18End(tot, par) {
  const start = G.list[G.list.length - 1].n;
  const name = (save.name || 'Golfer').replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'Golfer';
  const code = `FL18-${start}-${G.cards.map(c => c.holed ? c.s : 'X').join('.')}-${name}`;
  const ch = G.challenge;
  let verdict = '';
  if (NET.on) netBack18(tot).then(res => {
    const el = $('b18-online'); if (!el || !res) return;
    if (res.error) { el.textContent = 'Online challenge not saved (' + res.error + '). The code above still works.'; return; }
    if (res.code) { $('share').textContent = res.code + '\n' + code; el.textContent = 'Share either code. The B18 code also shows everyone who took the challenge.'; }
  });
  if (ch) { const theirs = ch.cards.reduce((a, v) => a + (v === 'X' ? FL.MAX_STROKES + 1 : v), 0); verdict = tot < theirs ? `You beat ${esc(ch.name)} by ${theirs - tot}.` : tot > theirs ? `${esc(ch.name)} wins by ${tot - theirs}.` : `All square with ${esc(ch.name)}.`; }
  showOverlay(`
    <div class="card result">
      <p class="kick">The Back 18 · ${dateLabel(start - 8)} to ${dateLabel(start)}</p>
      <h1>${tot} <small>(${vp(tot - par)})</small></h1>
      ${verdict ? `<p class="facts"><b>${verdict}</b></p>` : ''}
      ${scorecard(G.list, G.cards, ch && ch.cards)}
      <h2>Challenge a friend</h2>
      <p class="note">Send this code. They enter it under The Back 18 and play the same holes against your card.</p>
      <pre id="share">${esc(code)}</pre>
      <button class="big" data-act="copy" autofocus>Copy challenge code</button>
      <p class="note" id="b18-online" role="status">${NET.on ? 'Posting your card to the server…' : ''}</p>
      <div class="two"><button data-act="b18">Play the Back 18 again</button><button data-act="home">Menu</button></div>
    </div>`, 'result');
}
function parseCode(s) {
  const m = /^FL18-(-?\d+)-((?:\d+|X)(?:\.(?:\d+|X)){17})-([A-Za-z0-9]{1,12})$/i.exec(s.trim());
  if (!m) return null;
  const cards = m[2].split('.').map(v => v.toUpperCase() === 'X' ? 'X' : Number(v));
  if (cards.some(v => v !== 'X' && (v < 1 || v > FL.MAX_STROKES))) return null;
  return { start: Number(m[1]), cards, name: m[3] };
}
$('ov').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-act],button[data-tog]'); if (!b || b.disabled) return;
  AU.unlock();
  const nm = $('nm'); if (nm) {
    save.name = nm.value.trim().slice(0, 12); persist();
    const clean = save.name.replace(/[^A-Za-z0-9]/g, '');
    if (NET.on && clean && clean !== save.net.name) api('PATCH', '/v1/players/me', { name: clean }).then(p => { save.net.name = p.name; persist(); }, () => {});
  }
  if (b.dataset.tog) {
    const k = b.dataset.tog; S[k] = !S[k]; persist(); applyAudio(); syncMute(); applyA11y(); hudKey = '';
    if (k === 'muted' && !S.muted) AU.music(paused ? null : 'title');
    AU.play('blip'); settingsScreen(); return;
  }
  const a = b.dataset.act;
  if (a !== 'reset') resetArmed = false;
  const quiet = ['copy', 'replay', 'start'];
  if (quiet.indexOf(a) < 0) AU.play(a === 'home' || a === 'pause' ? 'back' : 'select');
  if (a === 'start') { AU.play('start'); AU.music('title'); if (!save.seenHelp) { save.seenHelp = true; persist(); warmUp(); } else home(); }
  else if (a === 'warmup') warmUp();
  else if (a === 'ranked') startRound('daily', dayList(TODAY), true);
  else if (a === 'result') showResult(TODAY);
  else if (a === 'practice') practiceScreen();
  else if (a === 'yday') startRound('practice', dayList(TODAY - 1), false);
  else if (a === 'again') startRound('practice', dayList(G && G.kind === 'daily' ? G.list[0].n : TODAY), false);
  else if (a === 'prac-again') startRound('practice', G.list, false);
  else if (a === 'arc-prev') { archiveDay--; practiceScreen(); }
  else if (a === 'arc-next') { archiveDay++; practiceScreen(); }
  else if (a === 'arc-rand') { const maxDay = save.results[TODAY] ? TODAY : TODAY - 1; archiveDay = maxDay - Math.floor(Math.random() * 120); practiceScreen(); }
  else if (a === 'arc-play') startRound('practice', dayList(archiveDay), false);
  else if (a === 'next') loadHole(G.idx + 1);
  else if (a === 'b18s') back18Screen();
  else if (a === 'b18') startRound('back18', back18List(TODAY - 1), false);
  else if (a === 'code') {
    const raw = $('code').value.trim();
    if (/^B18-/i.test(raw)) {
      if (!NET.on) { $('code-msg').textContent = 'B18 codes need the online server. Ask your friend for their FL18 code.'; AU.play('error'); return; }
      $('code-msg').textContent = 'Looking up the challenge…';
      api('GET', '/v1/back18/' + encodeURIComponent(raw)).then(ch => {
        const owner = ch.entries.find(e => e.owner) || ch.entries[0];
        startRound('back18', back18List(ch.start), false, { challenge: { start: ch.start, code: ch.code, name: owner ? owner.name : ch.owner, cards: owner ? owner.holes.map(v => v > FL.MAX_STROKES ? 'X' : v) : [] } });
      }, e => { const m = $('code-msg'); if (m) m.textContent = e.code === 'no_challenge' || e.status === 404 ? 'No challenge has that code.' : 'Could not reach the server.'; AU.play('error'); });
      return;
    }
    const c = parseCode(raw);
    if (!c) { $('code-msg').textContent = 'That code doesn\'t look right. It starts with FL18- and has 18 scores.'; AU.play('error'); return; }
    // a friend ahead of you in time can send holes you haven't had yet: no previews of a ranked day
    if (c.start > TODAY || (c.start === TODAY && !save.results[TODAY])) { $('code-msg').textContent = c.start > TODAY ? 'That challenge includes holes from a day you haven\'t reached yet. Try it tomorrow.' : 'That challenge includes today\'s holes. Play your ranked round first, then take it.'; AU.play('error'); return; }
    startRound('back18', back18List(c.start), false, { challenge: c });
  }
  else if (GACTS.has(a)) golferAct(a, b);
  else if (a === 'stats') statsScreen();
  else if (a === 'settings') settingsScreen('home');
  else if (a === 'settings-p') settingsScreen('pause');
  else if (a === 'help') helpScreen(0, 'home');
  else if (a === 'help-p') helpScreen(0, 'pause');
  else if (a === 'help-prev') helpScreen(helpPage - 1);
  else if (a === 'help-next') helpScreen(helpPage + 1);
  else if (a === 'pause') { if (paused) pauseScreen(); else home(); }
  else if (a === 'resume') resume();
  else if (a === 'restart') { paused = false; loadHole(G.idx); }
  else if (a === 'quit') { paused = false; home(); }
  else if (a === 'home') home();
  else if (a === 'srv') { S.server = $('srv').value.trim().replace(/\/+$/, ''); persist(); NET.status = 'Connecting…'; settingsScreen(); netInit().then(() => { syncPro(); if (screen === 'settings') settingsScreen(); }); }
  else if (a === 'reset') {
    if (!resetArmed) { resetArmed = true; settingsScreen(); return; }
    resetArmed = false; save.results = {}; save.ticket = null; save.seenHelp = true; persist(); AU.play('back'); settingsScreen();
  }
  else if (a === 'copy') share($('share').textContent, b);
  else if (a === 'replay') { const n = G.list[0].n, r = save.results[n]; copy(JSON.stringify({ day: n, physics: r.v, holes: resHoles(r).map(c => ({ slot: c.slot || 1, shots: c.shots })) }), b, 'Copied'); }
});
$('ov').addEventListener('input', ev => {
  if (screen === 'maker' && draft) {
    if (ev.target.id === 'gname') { draft.name = ev.target.value; return; }
    if (ev.target.id === 'gany') { // live while dragging; the swatches catch up when the picker closes
      draft[draftPart] = ev.target.value.toLowerCase(); const c = $('gprev'); if (c) LOOKS.paint(c, draft, 0);
      const i = $('ov').querySelector(`[data-p="${draftPart}"] i`); if (i) i.style.background = draft[draftPart];
      return;
    }
  }
  const k = ev.target.dataset && ev.target.dataset.set; if (!k) return;
  S[k] = Number(ev.target.value) / 10; ev.target.nextElementSibling.textContent = ev.target.value;
  if (S[k] > 0 && S.muted) { S.muted = false; syncMute(); }
  persist(); applyAudio();
  if (k === 'music' && S.music > 0 && !paused) AU.music('title');
});
$('ov').addEventListener('change', ev => { if (ev.target.id === 'gany' && screen === 'maker') { makerScreen(); return; } const k = ev.target.dataset && ev.target.dataset.set; if (k === 'sfx' || k === 'amb') AU.play(k === 'sfx' ? 'hit' : 'blip', k === 'sfx' ? { c: 4, q: 0, p: 90, lie: 'fair' } : null); });
function share(text, btn) {
  if (navigator.share && matchMedia('(hover: none)').matches) { navigator.share({ text }).catch(() => copy(text, btn, 'Copied')); return; }
  copy(text, btn, 'Copied');
}
function copy(text, btn, ok) {
  const done = () => { const o = btn.textContent; btn.textContent = ok; AU.play('select'); setTimeout(() => btn.textContent = o, 1500); };
  try { navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done)); } catch (e) { fallbackCopy(text, done); }
}
function fallbackCopy(text, done) {
  const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
  try { document.execCommand('copy'); done(); } catch (e) {} t.remove();
}

// ---------- swing meter ----------
const MLO = -15, MHI = 110, SPEED = 100 / 0.95; // % per second
const mpx = p => 18 + (p - MLO) / (MHI - MLO) * 324;
let assistToldFor = false;
function swingClick() {
  if (intro) { intro = null; introEnd = performance.now(); startGlide(700); return; }
  if (S.assist && mode === 'play' && G && !assistOn() && !assistToldFor) { assistToldFor = true; toast(G.ranked ? 'Timing assist is off in ranked rounds' : 'Timing assist is off in the Back 18', 1800); }
  if (mode !== 'play' || paused) return;
  AU.unlock();
  const now = performance.now();
  if (meter.phase === 'idle' && now - introEnd < 350) return; // a press meant to skip the flyover as it ends shouldn't start a swing
  if (meter.phase === 'idle') { meter = { phase: 'up', p: 0, power: 0, t0: now }; AU.play('tick', { n: 1 }); buzz(8); }
  else if (meter.phase === 'up') {
    meter.power = Math.max(1, Math.min(110, Math.round(meter.p)));
    if (club === PUTTER) { meter.phase = 'idle'; meter.flash = { p: meter.p, t: now }; takeShot(puttP(meter.p), 0); return; }
    meter.phase = 'down'; meter.t0 = now; meter.flash = { p: meter.power, t: now }; AU.play('tick', { n: 2 }); buzz(8);
  } else if (meter.phase === 'down') {
    const p = meter.p;
    const e = snapError(p);
    meter.phase = 'idle'; meter.flash = { p, t: now, perfect: e === 0 };
    strikeToast(meter.power, e);
    takeShot(meter.power, e);
  }
}
// The snap: where the marker was when the third click came, as a timing error for the shot.
// Early (marker still above the line) hooks left, late slices right. A miss of 10% of the meter
// (about 0.1 s) is the worst. Past 100% the perfect window shrinks to nothing and the marker comes
// back faster, and core.js adds a pull and widens any miss on top (see strikeError there).
const over = () => Math.max(0, meter.power - 100);
function snapError(p) {
  const win = assistOn() ? 2.4 : Math.max(0, 0.8 - over() * 0.08); // assist: a wider perfect window (practice only)
  const e = Math.abs(p) <= win ? 0 : Math.round(-p * 100 / (assistOn() ? 20 : 10));
  return Math.max(-100, Math.min(100, e));
}
function strikeToast(power, e) {
  const ef = FL.strikeError({ p: power, e }), m = Math.abs(ef);
  if (ef === 0) toast('Perfect strike', 900);
  else if (power > 100 && m >= 20) toast(ef < 0 ? 'Overswing! Hooked left' : 'Overswing! Sliced right', 1300);
  else if (m >= 45) toast(ef < 0 ? 'Hooked left' : 'Sliced right', 1200);
  else if (m >= 15) toast(ef < 0 ? 'Pulled a little left' : 'Pushed a little right', 1000);
}
function tickMeter(now) {
  if (paused) return;
  const sp = (club === PUTTER ? SPEED * 0.8 : SPEED) * (assistOn() ? 0.55 : 1) * (meter.phase === 'down' ? 1 + over() * 0.04 : 1);
  if (meter.phase === 'up') {
    meter.p = (now - meter.t0) / 1000 * sp;
    if (meter.p >= 110) { meter.p = 110; meter.power = 110; if (club === PUTTER) { meter.phase = 'idle'; takeShot(puttP(110), 0); return; } meter.phase = 'down'; meter.t0 = now; }
  } else if (meter.phase === 'down') {
    meter.p = meter.power - (now - meter.t0) / 1000 * sp;
    if (meter.p <= MLO) { meter.phase = 'idle'; takeShot(meter.power, 100); toast('Missed the snap. Big slice.', 1400); }
  }
}
function drawMeter() {
  const g = mx; g.clearRect(0, 0, 360, 40);
  const isPutt = club === PUTTER;
  g.fillStyle = '#0a2418'; g.fillRect(14, 8, 332, 22);
  g.fillStyle = '#3d6b52'; g.fillRect(mpx(MLO), 11, mpx(0) - mpx(MLO), 16);
  g.fillStyle = '#ff4d3d'; g.fillRect(mpx(100), 11, mpx(110) - mpx(100), 16);
  // stripes mark the overpower zone by pattern as well as colour
  g.fillStyle = '#0a2418'; for (let x = Math.ceil(mpx(100)) + 1; x < mpx(110); x += 4) for (let y = 0; y < 16; y += 2) g.fillRect(x + (y >> 1) % 4 - 1, 11 + y, 1, 2);
  const fill = meter.phase === 'down' ? meter.power : meter.phase === 'up' ? meter.p : 0;
  g.fillStyle = meter.phase === 'down' ? '#e8a41f' : '#ffd23f'; g.fillRect(mpx(0), 11, mpx(Math.min(100, fill)) - mpx(0), 16);
  g.fillStyle = '#0a2418';
  for (let p = 25; p < 110; p += 25) g.fillRect(Math.round(mpx(p)), 11, 1, 16);
  g.font = '10px ' + FF; g.textAlign = 'center'; g.fillStyle = '#cfe3d4';
  if (isPutt) for (const f of [0.25, 0.5, 0.75, 1]) { const v = putt.range * f; g.fillText((v % 1 ? v.toFixed(1) : v) + ' yd', mpx(f * 100), 40); }
  else for (const p of [50, 100]) g.fillText(p + '%', mpx(p), 40);
  if (assistOn() && club !== PUTTER) { g.fillStyle = '#ffffff55'; g.fillRect(Math.round(mpx(-2.4)), 8, Math.round(mpx(2.4) - mpx(-2.4)), 22); }
  g.fillStyle = '#fff'; g.fillRect(Math.round(mpx(0)) - 1, 6, 3, 26);
  const sp = mode === 'play' && G && S.hint ? suggestedMeter() : null;
  if (sp !== null) { g.fillStyle = '#5ec8ff'; const x = Math.round(mpx(sp)); g.fillRect(x - 3, 0, 7, 2); g.fillRect(x - 2, 2, 5, 2); g.fillRect(x - 1, 4, 3, 3); }
  if (meter.phase === 'down') { g.fillStyle = '#fff'; g.fillRect(Math.round(mpx(meter.power)), 8, 2, 22); }
  const fl = meter.flash, fa = fl && !reduced ? 1 - (performance.now() - fl.t) / 320 : 0;
  if (fa > 0) { const x = Math.round(mpx(fl.p)), w = 2 + Math.round((1 - fa) * 8); g.fillStyle = fl.perfect ? 'rgba(255,210,63,' + fa.toFixed(2) + ')' : 'rgba(255,255,255,' + (fa * 0.8).toFixed(2) + ')'; g.fillRect(x - w, 6, w * 2 + 1, 26); }
  if (meter.phase !== 'idle') { g.fillStyle = '#111'; const x = Math.round(mpx(meter.p)); g.fillRect(x - 2, 4, 5, 30); g.fillStyle = '#fff'; g.fillRect(x - 1, 5, 3, 28); }
  const busy = mode !== 'play' || paused || !!intro;
  const lab = busy ? (intro ? 'Skip flyover' : mode === 'anim' || mode === 'wait' ? '…' : isPutt ? 'Putt' : 'Swing')
    : meter.phase === 'idle' ? (isPutt ? 'Putt' : 'Swing') : meter.phase === 'up' ? 'Set power' : 'Snap!';
  if ($('swing').textContent !== lab) $('swing').textContent = lab;
  const ctl = document.querySelector('.ctrl');
  ctl.classList.toggle('lock', (busy && !intro) || meter.phase !== 'idle'); // aim and club can't change now
  ctl.classList.toggle('busy', busy && !intro);
}

// ---------- striking point (PGA '96 style ball) ----------
// Tap a spot on the ball, or W A S D to move it and X to centre it. Left of centre draws, right fades,
// above gives topspin (lower, more roll), below backspin (higher, checks up). Not used for putts.
const SPIN_LABEL = (x, y) => {
  const side = x < 0 ? (x < -1 ? 'Draw' : 'Slight draw') : x > 0 ? (x > 1 ? 'Fade' : 'Slight fade') : '';
  const sp = y < 0 ? (y < -1 ? 'Backspin' : 'Some backspin') : y > 0 ? (y > 1 ? 'Topspin' : 'Some topspin') : '';
  return side && sp ? side + ', ' + sp.toLowerCase() : side || sp || 'Centre';
};
function drawSpin() {
  const g = sxg, R = 22, c = 24, putt = club === PUTTER;
  g.clearRect(0, 0, 48, 48);
  g.fillStyle = '#0a2418'; g.beginPath(); g.arc(c, c, R + 1, 0, 2 * Math.PI); g.fill();
  g.fillStyle = putt ? '#8a978f' : '#f4f4ee'; g.beginPath(); g.arc(c, c, R, 0, 2 * Math.PI); g.fill();
  g.fillStyle = putt ? '#77837c' : '#d3d6cc'; // dimples
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (i * i + j * j < 7 && (i + j) % 2 === 0) g.fillRect(c + i * 7 - 1, c + j * 7 - 1, 2, 2);
  g.fillStyle = '#9aa39c'; g.fillRect(c - R + 3, c, 2 * R - 6, 1); g.fillRect(c, c - R + 3, 1, 2 * R - 6);
  if (!putt) {
    const px = c + strike.x * 6, py = c - strike.y * 6;
    g.fillStyle = '#111'; g.fillRect(px - 4, py - 4, 9, 9);
    g.fillStyle = '#ff4d3d'; g.fillRect(px - 3, py - 3, 7, 7);
  }
  const lab = putt ? 'Putter: no spin' : SPIN_LABEL(strike.x, strike.y);
  if ($('spin-l').textContent !== (putt ? '—' : lab)) $('spin-l').textContent = putt ? '—' : lab;
  $('spin-b').setAttribute('aria-label', 'Striking point: ' + lab + '. Tap the ball, or W A S D, X to centre');
}
function setStrike(x, y) {
  if (!canControl() || club === PUTTER) return;
  x = Math.max(-FL.SPIN_MAX, Math.min(FL.SPIN_MAX, x)); y = Math.max(-FL.SPIN_MAX, Math.min(FL.SPIN_MAX, y));
  if (x === strike.x && y === strike.y) return;
  strike = { x, y }; AU.play('blip'); drawSpin();
}
sv.addEventListener('pointerdown', e => {
  if (!primary(e)) return; e.preventDefault();
  const r = sv.getBoundingClientRect(), u = ((e.clientX - r.left) / r.width * 48 - 24) / 6, v = -((e.clientY - r.top) / r.height * 48 - 24) / 6;
  setStrike(Math.round(u), Math.round(v));
});
$('spin-b').addEventListener('click', e => { if (e.detail === 0) setStrike(0, 0); }); // Enter on the focused ball centres it

// ---------- 3D view ----------
// camera: position (x,y), height z (yards), yaw a (angle units), focal length f (px), horizon row hy
function addressView(x, y, a, isPutt) {
  const fx = FL.isin(a), fy = -FL.icos(a);
  if (isPutt) return { x: x - fx * 4.2, y: y - fy * 4.2, z: 2.6, a, f: 250, hy: 46 };
  return { x: x - fx * 4.6, y: y - fy * 4.6, z: 2.1, a, f: 170, hy: 76, near: 3.5 }; // near: don't let a tree behind the ball hide the golfer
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
    if (d < (v.near || 1.5) || d > treeFar) continue;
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
    if (gp && gp.d > 2.2) spr.push({ d: gp.d + 0.05, fn: () => drawGolfer(gp, isPutt) }); // the chase camera passes over him: don't draw him huge
  }
  if (!(G.st.holed && !anim)) {
    const bp = project(v, ball.x, ball.y, ball.z), sp = project(v, ball.x, ball.y, 0);
    if (bp) spr.push({ d: bp.d, fn: () => drawBall(bp, sp, ball.z) });
  }
  if (mode === 'play' && club !== PUTTER) {
    const lf = lieF(), smv = S.hint ? suggestedMeter() : null;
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
  drawVeil(mode === 'home' || mode === 'title' || mode === 'result' || mode === 'between' ? homeVeil(now) : veil);
  if (mode !== 'title') { drawMinimap(ball); drawInfo(); }
  drawFx(now);
  if (mode === 'title') drawLogo(now);
}
// ball position between two recorded physics frames (drawing only; the frames themselves are never changed)
function frameAt(a) {
  const f = a.res.frames, n = f.length / 3 - 1, fi = Math.min(Math.max(0, a.i), n), i = Math.floor(fi), j = Math.min(n, i + 1), t = fi - i;
  return { x: f[i * 3] + (f[j * 3] - f[i * 3]) * t, y: f[i * 3 + 1] + (f[j * 3 + 1] - f[i * 3 + 1]) * t, z: f[i * 3 + 2] + (f[j * 3 + 2] - f[i * 3 + 2]) * t };
}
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
function drawBall(bp, sp, z) {
  const r = Math.max(1, Math.min(4, Math.round(0.11 * bp.k)));
  if (sp) {
    // the shadow sits on the ground under the ball: sized by its own distance, smaller and fainter as the ball climbs
    const hz = Math.min(1, (z || 0) / 30), sr = Math.max(1, Math.min(5, Math.round(0.13 * sp.k * (1 - hz * 0.5))));
    cx.fillStyle = 'rgba(0,0,0,' + (0.38 - hz * 0.22).toFixed(2) + ')';
    cx.fillRect(Math.round(sp.sx - sr / 2), Math.round(sp.sy - sr / 4), sr + 1, Math.max(1, Math.round(sr / 2)));
    if (sr >= 3) cx.fillRect(Math.round(sp.sx - sr / 2) + 1, Math.round(sp.sy - sr / 4) - 1, sr - 1, 1);
  }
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
  if (anim && follow > 0) thru = easeOut(Math.min(1, follow));
  else if (meter.phase === 'up') frac = Math.min(1.1, meter.p / 100);
  else if (meter.phase === 'down') frac = Math.max(0, meter.p / Math.max(1, meter.power)) * Math.min(1.1, meter.power / 100);
  let th, dl;
  const armL = 0.62, clubL = isPutt ? 0.78 : 0.98;
  if (isPutt) { th = -1.45 - frac * 0.45 + thru * 0.45; dl = -0.05; }
  else if (thru > 0) { th = -1.2 + thru * 3.0; dl = 0.25 + thru * 0.5; }
  else { th = -1.2 - frac * 2.75; dl = 0.25 - frac * 1.2; }
  const lean = isPutt ? 0.22 : 0.16;
  const L = LOOKS.cur(), gc = (part, tone) => LOOKS.c(part, tone, L);
  const bw = { slim: 0.8, mid: 1, broad: 1.25 }[L.build] || 1; // build: torso and leg thickness
  const hip = P(0.02, 0.92), sh = P(lean, 1.42), head = P(lean + 0.12, 1.6);
  const lw = Math.max(2, Math.round(0.13 * k * (0.85 + bw * 0.15)));
  pline(...P(-0.12, 0), ...P(-0.02, 0.48), lw, gc('trousers', 0)); pline(...P(-0.02, 0.48), ...hip, lw, gc('trousers', 0));
  pline(...P(0.16, 0), ...P(0.12, 0.48), lw, gc('trousers', 1)); pline(...P(0.12, 0.48), ...hip, lw, gc('trousers', 1));
  cx.fillStyle = gc('shoes', 1); const sz = Math.max(2, Math.round(0.12 * k));
  cx.fillRect(Math.round(P(-0.12, 0)[0] - sz / 2), Math.round(Y - sz / 2), sz + 1, Math.max(1, Math.round(sz / 2)));
  cx.fillRect(Math.round(P(0.16, 0)[0] - sz / 2), Math.round(Y - sz / 2), sz + 1, Math.max(1, Math.round(sz / 2)));
  pline(...hip, ...sh, Math.max(3, Math.round(0.24 * k * bw)), gc('shirt', 1));
  const hands = [sh[0] + Math.cos(th) * armL * k, sh[1] - Math.sin(th) * armL * k];
  const ca = th + dl, ch = [hands[0] + Math.cos(ca) * clubL * k, hands[1] - Math.sin(ca) * clubL * k];
  pline(...hands, ...ch, Math.max(1, Math.round(0.03 * k)), '#cfd6d8');
  cx.fillStyle = '#3a3f44'; cx.fillRect(Math.round(ch[0] - 1), Math.round(ch[1] - 1), Math.max(2, Math.round(0.08 * k)), Math.max(2, Math.round(0.05 * k)));
  pline(...sh, ...hands, Math.max(2, Math.round(0.1 * k)), gc('shirt', 2));
  cx.fillStyle = gc('skin', 1); cx.fillRect(Math.round(hands[0] - 1), Math.round(hands[1] - 1), Math.max(2, Math.round(0.08 * k)), Math.max(2, Math.round(0.08 * k)));
  const hr = Math.max(2, Math.round(0.11 * k)), hx = Math.round(head[0]), hy = Math.round(head[1]);
  drawHeadSide(cx, hx, hy, hr, L, gc);
}
// the golfer's head seen side-on, facing right: hair style and hat from the chosen look
function drawHeadSide(g, hx, hy, hr, L, gc) {
  const R = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); };
  const B = (x, y, rx, ry, col) => blob(g, Math.round(x), Math.round(y), Math.max(1, Math.round(rx)), Math.max(1, Math.round(ry)), col);
  const hs = L.hairStyle, hat = L.hat, full = hat === 'cap' || hat === 'bucket' || hat === 'flat';
  if (hs === 'curly') B(hx - hr * 0.25, hy - hr * (full ? 0 : 0.2), hr * 1.35, hr * (full ? 1.1 : 1.3), gc('hair', 1));
  if (hs === 'long') R(gc('hair', 1), hx - hr, hy - hr * 0.3, hr * 0.9, hr * 2.6);
  if (hs === 'bun' && !full) B(hx - hr * 0.9, hy - hr * 0.9, hr * 0.5, hr * 0.5, gc('hair', 1));
  B(hx, hy, hr, hr, gc('skin', 1));
  R(gc('skin', 0), hx + hr * 0.3, hy + hr * 0.2, hr * 0.5, Math.max(1, hr * 0.25)); // jaw shade
  if (hs !== 'bald') {
    if (!full) R(gc('hair', 1), hx - hr, hy - hr, hr * 2 + 1, hr * 0.6); // hair on top when it shows
    R(gc('hair', 1), hx - hr, hy - hr * 0.2, hr * 0.5, hr * 0.8); // back of the head
  } else R(gc('hair', 1), hx - hr, hy - hr * 0.1, hr * 0.4, hr * 0.5);
  if (hat === 'cap') {
    R(gc('cap', 1), hx - hr, hy - hr, hr * 2 + 1, hr * 0.8);
    R(gc('cap', 0), hx + hr - 1, hy - hr * 0.3, hr * 0.9, hr * 0.3); // peak points at the ball
  } else if (hat === 'visor') {
    R(gc('cap', 1), hx - hr, hy - hr * 0.55, hr * 2 + 1, hr * 0.35);
    R(gc('cap', 0), hx + hr - 1, hy - hr * 0.3, hr * 0.9, hr * 0.3);
  } else if (hat === 'bucket') {
    R(gc('cap', 1), hx - hr * 0.9, hy - hr * 1.1, hr * 1.8 + 1, hr * 0.9);
    R(gc('cap', 0), hx - hr * 1.4, hy - hr * 0.25, hr * 2.8 + 1, Math.max(1, hr * 0.25)); // brim all round
  } else if (hat === 'flat') {
    R(gc('cap', 1), hx - hr, hy - hr * 0.95, hr * 2.1, hr * 0.65);
    R(gc('cap', 0), hx + hr * 0.6, hy - hr * 0.4, hr * 0.8, Math.max(1, hr * 0.25));
  }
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
  const art = G.art;
  if (!art.mini || art.mini.height !== Hh) art.mini = sprite(W, Hh, g => { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(art.map, 0, 0, W, Hh); });
  cx.drawImage(art.mini, x0, y0);
  const mp = (x, y) => [Math.round(x0 + x * sc), Math.round(y0 + y * s2)];
  const [px, py] = mp(h.pin.x, h.pin.y); cx.fillStyle = '#0a2418'; cx.fillRect(px - 2, py - 2, 5, 5); cx.fillStyle = '#ff4d3d'; cx.fillRect(px - 1, py - 1, 3, 3);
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
  cx.font = '10px ' + FF; cx.textAlign = 'left'; cx.textBaseline = 'top';
  box(5, 5, 104, 39);
  cx.fillStyle = '#ffd23f'; cx.fillText((G.warmup ? 'WARM-UP' : G.kind === 'back18' ? 'HOLE ' + (G.idx + 1) + ' OF 18' : 'HOLE ' + (G.idx + 1) + ' OF 2') + '   PAR ' + h.par, 10, 8);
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

// ---------- banners, confetti and the title logo ----------
let banner = null, confetti = [], fxLast = 0;
const CONF = ['#ffd23f', '#ff4d3d', '#5ec8ff', '#ffffff', '#8fe36a'];
function burst(n) {
  if (reduced) return;
  for (let i = 0; i < n; i++) confetti.push({ x: SW / 2 + (Math.random() - 0.5) * 60, y: 70, vx: (Math.random() - 0.5) * 220, vy: -60 - Math.random() * 160, c: CONF[i % CONF.length], life: 1.6 + Math.random() * 1.2 });
}
function outlined(text, x, y, size, col, weight) {
  cx.font = (weight || 700) + ' ' + size + 'px ' + FF;
  cx.fillStyle = '#0a2418';
  for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, -1], [1, 1], [-1, 1], [1, -1], [2, 2], [0, 3]]) cx.fillText(text, x + dx, y + dy);
  cx.fillStyle = col; cx.fillText(text, x, y);
}
function drawFx(now) {
  const dt = Math.min(0.05, (now - fxLast) / 1000 || 0); fxLast = now;
  if (confetti.length) {
    for (const p of confetti) { p.vy += 260 * dt; p.vx *= 0.99; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; cx.fillStyle = p.c; cx.fillRect(Math.round(p.x), Math.round(p.y), 2, (now / 90 + p.x) % 2 < 1 ? 2 : 1); }
    confetti = confetti.filter(p => p.life > 0 && p.y < SH + 4);
  }
  if (banner) {
    const age = now - banner.t;
    if (age > banner.ms) { banner = null; return; }
    // the band opens, the text springs in from the left with a small overshoot, then leaves to the right
    const IN = 320, OUT = 220, left = banner.ms - age;
    let slide = 0, open = 1;
    if (!reduced) {
      if (age < IN) { const t = age / IN, c = 1.9; slide = -(1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2)) + 1; open = Math.min(1, age / 120); }
      else if (left < OUT) { const t = 1 - left / OUT; slide = -t * t * t; open = Math.min(1, left / 120); }
    }
    const x = Math.round(SW / 2 - slide * SW), bh = banner.sub ? 44 : 32, mid = 84 + bh / 2, hh = Math.max(2, Math.round(bh / 2 * open));
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    cx.fillStyle = 'rgba(10,36,24,0.72)'; cx.fillRect(0, mid - hh, SW, hh * 2);
    cx.fillStyle = banner.gold ? '#ffd23f' : '#ff4d3d'; cx.fillRect(0, mid - hh, SW, 2); cx.fillRect(0, mid + hh - 2, SW, 2);
    if (open > 0.6) {
      outlined(banner.text, x, 100, 20, banner.gold ? '#ffd23f' : '#ffffff');
      if (banner.sub) outlined(banner.sub, x + Math.round(slide * 40), 118, 10, '#cfe3d4', 600);
    }
    cx.textBaseline = 'top'; cx.textAlign = 'left';
  }
}
function drawLogo(now) {
  cx.textAlign = 'center'; cx.textBaseline = 'middle';
  cx.fillStyle = 'rgba(10,36,24,0.45)'; cx.fillRect(0, 36, SW, 84);
  cx.fillStyle = '#ffd23f'; cx.fillRect(0, 36, SW, 2); cx.fillRect(0, 118, SW, 2);
  outlined('FAIRWAY', SW / 2, 62, 34, '#ffd23f');
  outlined('LEGEND', SW / 2, 96, 34, '#ffffff');
  cx.save(); cx.translate(SW / 2 + 82, 108); cx.rotate(-0.12);
  cx.fillStyle = '#ff4d3d'; cx.fillRect(-24, -8, 48, 16); cx.fillStyle = '#0a2418'; cx.fillRect(-24, 8, 48, 2);
  cx.font = '700 11px ' + FF; cx.fillStyle = '#fff'; cx.fillText('DAILY', 0, 1);
  cx.restore();
  if (reduced || Math.floor(now / 500) % 2) outlined('PRESS START', SW / 2, 186, 14, '#ffffff', 600);
  cx.font = '9px ' + FF; cx.fillStyle = '#e8f2ea'; cx.fillText('DAY #' + TODAY + '  ·  TWO NEW HOLES EVERY DAY', SW / 2, 208);
  cx.textBaseline = 'top'; cx.textAlign = 'left';
}

// ---------- cameras ----------
function flyView(h, u) {
  const span = h.teeY - h.greenY;
  const y = h.teeY + 10 - Math.min(1, u) * (span - 20), x = h.centerX(Math.min(Math.max(y, h.greenY), h.teeY));
  const ahead = Math.max(h.greenY, y - 60);
  const a = u >= 1 ? FL.iatan2(h.pin.x - x, h.pin.y - y) : FL.iatan2(h.centerX(ahead) - x, ahead - y);
  return { x, y: y + 30, z: 16, a, f: 170, hy: 70, near: 16 }; // near: the flyover starts in the trees behind the tee, so skip trees right by the camera
}
const HOME_MS = 7600, HOME_U = 1.3;
// the menu flyover: ease along the hole, rest on the green, then fade and start again (no jump cut)
function homeView(now) { const p = (now / HOME_MS) % HOME_U; return flyView(G.h, p < 1 ? easeInOut(p) : p); }
function homeVeil(now) { if (reduced) return 0; const p = (now / HOME_MS) % HOME_U; return p > HOME_U - 0.06 ? (p - HOME_U + 0.06) / 0.06 : p < 0.05 ? 1 - p / 0.05 : 0; }
// dithered fade to the deep green, 16 steps of a 4x4 Bayer pattern (cheap: one pattern fill)
const VEIL_PAT = [];
function drawVeil(a) {
  const n = Math.round(Math.max(0, Math.min(1, a)) * 16); if (!n) return;
  if (!VEIL_PAT[n]) VEIL_PAT[n] = cx.createPattern(sprite(4, 4, g => { g.fillStyle = '#0a2418'; for (let i = 0; i < 16; i++) if (BAYER[i] < n) g.fillRect(i & 3, i >> 2, 1, 1); }), 'repeat');
  cx.fillStyle = VEIL_PAT[n]; cx.fillRect(0, 0, SW, SH);
}
function lerpA(a, b, k) { const d = ((b - a) % 1024 + 1536) % 1024 - 512; return a + d * k; }
// Camera moves. All of this is drawing only: it reads the recorded flight and never feeds back into a shot.
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) * (2 - 2 * t) * (2 - 2 * t) / 2;
const easeOut = t => 1 - (1 - t) * (1 - t) * (1 - t);
const angTo = (dx, dy) => Math.atan2(dx, -dy) / TAU * 1024;
// glide: ease the camera from where it is now to the live target view; a long move (a drop back on the
// tee after out of bounds, say) is a quick dithered fade instead, as a cart ride would be in a 16-bit game
let glide = null, veil = 0;
function startGlide(ms) { glide = reduced || !view ? null : { from: { ...view }, t0: performance.now(), ms, cut: null }; }
function glideView(target, now) {
  if (!glide) return target;
  const g = glide, f = g.from;
  if (g.cut === null) { const dx = target.x - f.x, dy = target.y - f.y; g.cut = Math.sqrt(dx * dx + dy * dy) > 70; if (g.cut) g.ms = 640; }
  const k = (now - g.t0) / g.ms;
  if (k >= 1) { glide = null; veil = 0; return target; }
  if (g.cut) { veil = 1 - Math.abs(k * 2 - 1); return k < 0.5 ? f : target; }
  const e = easeInOut(k), m = (a, b) => a + (b - a) * e;
  return { x: m(f.x, target.x), y: m(f.y, target.y), z: m(f.z, target.z), a: lerpA(f.a, target.a, e), f: m(f.f, target.f), hy: Math.round(m(f.hy, target.hy)), near: m(f.near || 1.5, target.near || 1.5) };
}
// Shot camera, as in 16-bit golf games: the tee camera tilts up to keep the ball in sight, then (on
// longer shots) a quick dithered cut to a camera behind where the ball will land, which turns to
// follow the bounce and roll. Landing spot and timing come from the recorded flight.
function shotCam(a) {
  const f = a.res.frames, n = f.length / 3;
  let land = n - 1, apex = 0;
  for (let i = 1; i < n; i++) { if (f[i * 3 + 2] > f[apex * 3 + 2]) apex = i; if (f[i * 3 + 2] <= 0.001 && f[i * 3 - 1] > 0.001) { land = i; break; } }
  const lx = f[land * 3], ly = f[land * 3 + 1], cdx = lx - a.from.x, cdy = ly - a.from.y, carry = Math.sqrt(cdx * cdx + cdy * cdy);
  const ex = a.res.x - a.from.x, ey = a.res.y - a.from.y, L = Math.sqrt(ex * ex + ey * ey) || 1, ux = ex / L, uy = ey / L;
  const lead = Math.round(0.75 * 60 * a.speed); // cut this long (in playback) before the ball lands
  const cutAt = carry > 75 ? Math.max(apex, land - lead) : Infinity;
  const back = Math.min(30, 14 + carry * 0.06), cx0 = lx - ux * back, cy0 = ly - uy * back;
  return { cutAt, cut: null, hy: a.view.hy, a: a.view.a, land: { x: cx0, y: cy0, z: 4.2, a: angTo(lx - cx0, ly - cy0), f: 170, hy: 74, near: 3 } };
}
function chaseView(a, b, dt) {
  const c = a.cam || (a.cam = shotCam(a));
  const now = performance.now();
  if (!c.cut && a.i >= c.cutAt) c.cut = { t0: now, ms: reduced ? 0 : 300, v: { ...c.land } };
  if (c.cut) {
    const k = c.cut.ms ? (now - c.cut.t0) / c.cut.ms : 1;
    veil = k < 1 ? 1 - Math.abs(k * 2 - 1) : 0;
    if (k < 0.5) return { ...a.view, a: c.a, hy: Math.round(c.hy) };
    const v = c.cut.v;
    if (!reduced) { // turn to follow the ball, and roll along behind it if it runs a long way
      const look = angTo(b.x - v.x, b.y - v.y), dx = b.x - v.x, dy = b.y - v.y, d = Math.sqrt(dx * dx + dy * dy);
      const yaw = v.a / 1024 * TAU, ahead = dx * Math.sin(yaw) - dy * Math.cos(yaw);
      if (d > 3 && ahead > d * 0.5) v.a = lerpA(v.a, look, 1 - Math.exp(-5 * dt)); // the ball comes in over the camera: wait till it's in front
      if (d > 24 && ahead > 0) { const m = (d - 24) / d * (1 - Math.exp(-3 * dt)); v.x += dx * m; v.y += dy * m; }
    }
    return v;
  }
  if (reduced) return a.view;
  // tee camera: tilt up (horizon down) as the ball climbs, and turn a little if it curves away
  const dx = b.x - a.view.x, dy = b.y - a.view.y, d = Math.sqrt(dx * dx + dy * dy);
  const want = d > 1 ? 76 + Math.max(0, Math.min(60, (b.z - a.view.z) * a.view.f / d - 50)) : 76;
  c.hy += (want - c.hy) * (1 - Math.exp(-8 * dt));
  if (d > 20) c.a = lerpA(c.a, angTo(dx, dy), 1 - Math.exp(-3 * dt));
  return { ...a.view, a: c.a, hy: Math.round(c.hy) };
}

// ---------- loop ----------
let last = 0, cdLast = 0;
// landing, bunker, tree and water sounds, worked out from the recorded flight (sound only)
function shotSounds(b) {
  const a = anim; if (a.putt) return;
  const t = FL.terrainAt(G.h, b.x, b.y);
  if (!a.rustled && t === T.TREES && b.z > 0.5 && b.z < 7) { a.rustled = true; AU.play('trees'); }
  if (a.lastZ > 0.02 && b.z <= 0.001) {
    const k = Math.min(1, a.lastZ / 3 + 0.35);
    if (t === T.SAND) AU.play('sand'); else if (t === T.WATER) AU.play('splash'); else if (t === T.TREES) AU.play('trees');
    else AU.play('land', { k: t === T.GREEN || t === T.FRINGE ? k * 0.6 : k, s: ROLL_SND[t] });
  }
  a.lastZ = b.z;
}
// the ball rolling along the ground, from how far it moved since the last frame (sound only)
const ROLL_SND = { [T.GREEN]: 'green', [T.FRINGE]: 'fringe', [T.FAIR]: 'fair', [T.TEE]: 'fair', [T.ROUGH]: 'rough', [T.SAND]: 'sand' };
function rollSound(b, dt) {
  const a = anim, p = a.rb; a.rb = b;
  if (!p || !(dt > 0)) return;
  const v = b.z < 0.02 && p.z < 0.02 ? Math.sqrt((b.x - p.x) * (b.x - p.x) + (b.y - p.y) * (b.y - p.y)) / dt : 0;
  AU.roll(v, ROLL_SND[FL.terrainAt(G.h, b.x, b.y)]);
}
let loopErr = 0;
// Frame pacing. Menus and the flyover behind them run at 30 fps. Play runs at the screen's rate
// unless Battery saver is on, or the view is slow to draw on this device (then we drop to 30 fps
// and a shorter tree distance by ourselves). Physics playback is timed, so speed never changes.
let renders = 0, lastFrame = 0, slowAvg = 0, autoSaver = false, treeFar = 330;
const lowPower = () => S.saver || autoSaver;
function loop(now) {
  requestAnimationFrame(loop);
  const calmScene = mode === 'home' || mode === 'title' || mode === 'result' || mode === 'between' || paused;
  const cap = calmScene || lowPower() ? 1000 / 30 : 0;
  if (cap && now - lastFrame < cap - 4) { if (meter.phase !== 'idle') { tickMeter(now); drawMeter(); } return; }
  lastFrame = now; renders++;
  PORTAL.gameplay((mode === 'play' || mode === 'anim' || mode === 'wait') && !paused && !document.hidden);
  treeFar = lowPower() ? 220 : 330;
  const t0 = performance.now();
  try { frame(now); } catch (e) { if (loopErr++ < 3) console.error(e); }
  const cost = performance.now() - t0;
  if (!document.hidden && view) {
    slowAvg = slowAvg * 0.95 + cost * 0.05;
    if (!autoSaver && slowAvg > 14 && now > 5000) autoSaver = true; // can't hold 60 fps: ease off
  }
}
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
  tickMeter(now);
  if (G) {
    if (mode === 'home' || mode === 'result' || mode === 'between' || mode === 'title') view = homeView(now);
    else if (paused) { /* hold the view */ }
    else if (intro && mode === 'play') {
      intro.t += dt / 3.2;
      view = flyView(G.h, easeInOut(Math.min(1, intro.t)) * 1.15);
      if (intro.t >= 1) { intro = null; introEnd = now; startGlide(1100); banner = { text: 'HOLE ' + (G.idx + 1), sub: 'PAR ' + G.h.par + ' · ' + G.h.len + ' YDS', t: now, ms: 1400 }; }
      hud();
    }
    else if (anim) {
      const f = anim.res.frames;
      if (follow > 0) follow = Math.min(1.2, follow + dt * 3.2);
      // frames are 1/60 s of physics; play them back by time so 120 Hz screens are not faster
      anim.i += anim.speed * dt * 60;
      const b = frameAt(anim);
      if (!anim.putt && (anim.tick = (anim.tick || 0) + 1) % 2 === 0) { anim.trail.push([b.x, b.y, b.z]); if (anim.trail.length > 80) anim.trail.shift(); }
      shotSounds(anim.putt ? b : frameAt({ res: anim.res, i: Math.floor(anim.i) }));
      rollSound(b, dt);
      view = anim.putt ? anim.view : chaseView(anim, b, dt);
      if (anim.i >= f.length / 3) {
        if (!anim.ended) { anim.ended = true; AU.roll(0); if (anim.res.out === 'holed') AU.play('cup'); }
        hold += dt; if (hold > (anim.res.out === 'holed' ? 1.1 : 0.9)) endAnim();
      }
    } else if (mode === 'play') {
      const target = addressView(G.st.x, G.st.y, aim, club === PUTTER);
      if (!view) view = target;
      else if (glide || view.f !== target.f || view.hy !== target.hy || Math.abs(view.z - target.z) > 0.05) { if (!glide) startGlide(club === PUTTER || view.f !== target.f ? 550 : 700); view = glideView(target, now); }
      else { const k = reduced ? 1 : 1 - Math.pow(0.0005, dt); view = { ...target, a: lerpA(view.a, target.a, k), x: view.x + (target.x - view.x) * k, y: view.y + (target.y - view.y) * k }; }
      hud();
    }
    if (view) render(now);
    coach();
  }
  if (mode === 'play' || mode === 'anim' || meter.phase !== 'idle') drawMeter();
  if (now - cdLast > 500) { cdLast = now; for (const c of document.querySelectorAll('#ov .cd')) c.textContent = countdown(); if (mode === 'home' && FL.holeNumberFor(new Date()) !== TODAY && screen === 'home') home(); }
}

// ---------- input ----------
const primary = e => e.button === undefined || e.button === 0;
$('swing').addEventListener('pointerdown', e => { if (!primary(e)) return; e.preventDefault(); swingClick(); });
mv.addEventListener('pointerdown', e => { if (!primary(e)) return; e.preventDefault(); swingClick(); });
const canControl = () => mode === 'play' && !paused && meter.phase === 'idle';
const clubStep = d => { if (!canControl()) return; const was = club; club = Math.max(0, Math.min(PUTTER, club + d)); if (club === 0 && G.st.lie !== T.TEE) club = 1; if (club !== was) AU.play('blip'); pickPuttRange(); hudKey = ''; hud(); drawMeter(); drawSpin(); };
$('c-prev').addEventListener('click', () => clubStep(-1));
$('c-next').addEventListener('click', () => clubStep(1));
let aimHold = null;
const aimStep = d => { if (canControl()) aim = FL.wrapA(aim + d); };
for (const [id, d] of [['a-left', -1], ['a-right', 1]]) {
  const b = $(id);
  b.addEventListener('pointerdown', e => { if (!primary(e)) return; e.preventDefault(); aimStep(d); let n = 0; clearInterval(aimHold); aimHold = setInterval(() => { n++; aimStep(d * (n > 12 ? 3 : 1)); }, 45); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearInterval(aimHold));
  b.addEventListener('contextmenu', e => e.preventDefault());
  b.addEventListener('click', e => { if (e.detail === 0) aimStep(d * 3); }); // Enter or Space on a focused button
}
// Swing and meter as keyboard buttons too (pointerdown alone misses Enter)
$('swing').addEventListener('click', e => { if (e.detail === 0) swingClick(); });
let drag = null;
cv.addEventListener('pointerdown', e => {
  if (mode === 'title') { const s = $('ov').querySelector('[data-act="start"]'); if (s) s.click(); return; }
  if (intro) { intro = null; return; }
  if (mode !== 'play' || paused) return;
  drag = { x: e.clientX, a: aim }; try { cv.setPointerCapture(e.pointerId); } catch (er) {}
});
cv.addEventListener('pointermove', e => {
  if (!drag || !canControl()) return;
  const r = cv.getBoundingClientRect(), dpx = (e.clientX - drag.x) / r.width * SW;
  aim = FL.wrapA(Math.round(drag.a + dpx * (club === PUTTER ? 0.2 : 0.5)));
});
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { drag = null; clearInterval(aimHold); });
// Space swings during play, so it must not also press whichever button has focus
addEventListener('keyup', e => { if (e.code === 'Space' && !paused && (mode === 'play' || mode === 'anim') && !(e.target.closest && e.target.closest('#ov,input,textarea,select'))) e.preventDefault(); });
addEventListener('keydown', e => {
  const tg = e.target;
  if (tg.closest && tg.closest('input,textarea,select,summary,a')) return;
  if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
    if (paused) { e.preventDefault(); resume(); }
    else if (mode === 'play') { e.preventDefault(); intro = null; pause(); }
    else if (e.key === 'Escape' && screen && screen !== 'home' && screen !== 'title' && mode === 'home') { e.preventDefault(); AU.play('back'); home(); }
    return;
  }
  if (mode === 'title' && (e.key === 'Enter' || e.code === 'Space')) { e.preventDefault(); const s = $('ov').querySelector('[data-act="start"]'); if (s) s.click(); return; }
  if (paused || !(mode === 'play' || mode === 'anim')) return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) swingClick(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); aimStep(e.shiftKey ? -1 : -3); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); aimStep(e.shiftKey ? 1 : 3); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); clubStep(-1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); clubStep(1); }
  else if (/^[wasdxWASDX]$/.test(e.key)) {
    const k = e.key.toLowerCase();
    if (k === 'x') setStrike(0, 0);
    else setStrike(strike.x + (k === 'a' ? -1 : k === 'd' ? 1 : 0), strike.y + (k === 'w' ? 1 : k === 's' ? -1 : 0));
  }
});
$('h-menu').addEventListener('click', () => {
  AU.unlock();
  if (paused) return resume();
  if (mode === 'play') { intro = null; return pause(); }
  if (mode === 'anim' || mode === 'wait') return;
  AU.play('back'); home();
});
function syncMute() { const b = $('h-snd'); b.textContent = S.muted ? '🔇' : '🔊'; b.setAttribute('aria-label', S.muted ? 'Sound off. Turn sound on' : 'Sound on. Mute'); b.setAttribute('aria-pressed', String(S.muted)); }
$('h-snd').addEventListener('click', () => {
  AU.unlock(); S.muted = !S.muted; persist(); applyAudio(); syncMute();
  if (!S.muted) { AU.play('blip'); if (mode === 'home' || mode === 'result') AU.music('title'); else if (mode === 'play' || mode === 'anim') AU.ambience(true, G.h.wind.mph); }
  if (screen === 'settings') settingsScreen();
});
syncMute();
// leaving the tab pauses play and silences the game
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (mode === 'play' && !paused) { intro = null; pause(); } AU.suspend(true); }
  else AU.suspend(false);
});
// first touch or key unlocks audio on iOS and Safari
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => AU.unlock(), { once: true, capture: true });

cx.imageSmoothingEnabled = false;
titleScreen();
netInit().then(syncPro);
requestAnimationFrame(loop);
window.__FLD = { get perf() { return { renders, autoSaver, slowAvg: +slowAvg.toFixed(2) }; }, get intro() { return !!intro; }, get G() { return G; }, get mode() { return mode; }, get aim() { return aim; }, get club() { return club; }, get putt() { return putt; }, get meter() { return meter; }, takeShot: (p, e) => takeShot(p, e), get paused() { return paused; }, get screen() { return screen; }, get banner() { return banner; }, setAim: a => { aim = a; }, setClub: c => { club = c; }, hint: () => (mode === "play" && G ? suggestedMeter() : null) };
}
