// Fairway Legend Daily: deterministic core (hole generator, ball physics, bot, replay check).
// Determinism rules for this file: only + - * / and Math.sqrt / floor / round / abs / min / max
// on numbers. No Math.sin, cos, atan2, pow, exp, hypot or random: those can differ between
// browsers and engines. Trig comes from SIN, a table built with plain arithmetic.
// The same file can run in Node on a server to re-check a round's replay.

const PHYS_VERSION = 'web-5'; // web-2: putter power in tenths of a percent. web-3: two holes a day (hole layouts changed).
// web-4: driver calibrated off the tee, wind strength per club, best candidate kept when no re-roll passes
// web-5: real penalties for a mistimed snap and for overpowering past 100%; striking point (sx, sy) for
// draw/fade and topspin/backspin. Hole layouts and bot fields are unchanged from web-4 (bots swing the web-4 way).
const LAUNCH_UTC = Date.UTC(2026, 11, 15); // hole #1 = 15 Dec 2026 (each player's local date)
const MAX_STROKES = 10;

// ---------- deterministic trig (1024 angle units = full turn, 0 = straight up the screen) ----------
const PI = 3.141592653589793;
const SIN = new Float64Array(1024);
(function () {
  for (let i = 0; i <= 256; i++) {
    const x = i * (PI / 512), x2 = x * x;
    let t = x, s = x;
    for (let k = 1; k < 14; k++) { t = -t * x2 / ((2 * k) * (2 * k + 1)); s += t; }
    SIN[i] = s;
  }
  for (let i = 257; i < 512; i++) SIN[i] = SIN[512 - i];
  for (let i = 512; i < 1024; i++) SIN[i] = -SIN[i - 512];
})();
const wrapA = a => ((a % 1024) + 1024) % 1024;
const isin = a => SIN[wrapA(a)];
const icos = a => SIN[wrapA(a + 256)];
// direction vector for angle a: (isin(a), -icos(a))
function iatan2(dx, dy) { // angle unit whose direction best matches (dx,dy); deterministic
  let best = 0, bd = -1e18;
  for (let a = 0; a < 1024; a += 16) { const d = dx * isin(a) - dy * icos(a); if (d > bd) { bd = d; best = a; } }
  let b2 = best;
  for (let a = best - 16; a <= best + 16; a++) { const d = dx * isin(a) - dy * icos(a); if (d > bd) { bd = d; b2 = a; } }
  return wrapA(b2);
}

// ---------- seeded randomness ----------
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
function rng(seed) {
  let a = seed >>> 0;
  return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ri = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const rf = (r, lo, hi) => lo + r() * (hi - lo);

// ---------- terrain ----------
const T = { TREES: 0, ROUGH: 1, FAIR: 2, GREEN: 3, SAND: 4, WATER: 5, TEE: 6, FRINGE: 7, OB: 9 };
const LIE_NAME = ['Trees', 'Rough', 'Fairway', 'Green', 'Bunker', 'Water', 'Tee', 'Fringe', '', 'Out of bounds'];
//                 trees rough fair  green sand  water tee   fringe
const BOUNCE_E = [0.10, 0.14, 0.26, 0.22, 0.02, 0, 0.26, 0.24];
const BOUNCE_K = [0.30, 0.40, 0.62, 0.50, 0.08, 0, 0.62, 0.55];
const ROLL_F = [26, 16, 8.5, 1.65, 42, 0, 8.5, 4.5]; // rolling deceleration, yd/s^2
const LIE_POWER = [0.55, 0.86, 1, 1, 0.62, 1, 1, 1];

function terrainAt(h, x, y) {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= h.W || cy >= h.H) return T.OB;
  return h.grid[cy * h.W + cx];
}

// ---------- clubs ----------
// loft in angle units (1024 = 360deg); v = ball speed at 100% (yd/s); bite = how much a club checks up;
// wind = how much the wind moves this club's ball (long, fast shots drift more than wedges)
const CLUBS = [
  { id: 'DR', name: 'Driver', loft: 34, v: 0, curve: 0.040, bite: 1.0, carry: 235, wind: 2.2 },
  { id: '3W', name: '3 Wood', loft: 43, v: 0, curve: 0.036, bite: 0.95, carry: 215, wind: 1.9 },
  { id: '3I', name: '3 Iron', loft: 57, v: 0, curve: 0.032, bite: 0.85, carry: 192, wind: 1.5 },
  { id: '5I', name: '5 Iron', loft: 72, v: 0, curve: 0.030, bite: 0.75, carry: 172, wind: 1.25 },
  { id: '7I', name: '7 Iron', loft: 88, v: 0, curve: 0.028, bite: 0.6, carry: 152, wind: 1.05 },
  { id: '9I', name: '9 Iron', loft: 110, v: 0, curve: 0.026, bite: 0.45, carry: 132, wind: 0.85 },
  { id: 'PW', name: 'Wedge', loft: 132, v: 0, curve: 0.024, bite: 0.35, carry: 110, wind: 0.7 },
  { id: 'SW', name: 'Sand Wedge', loft: 165, v: 0, curve: 0.022, bite: 0.25, carry: 82, wind: 0.55 },
  { id: 'PT', name: 'Putter', loft: 0, v: 10.0, curve: 0, bite: 1, carry: 0, wind: 0 },
];
const PUTTER = 8;
const DT = 1 / 60, G = 10.7, DRAG = 0.16, WIND_K = 0.075;
const CUP_R = 0.16, CUP_V = 2.3;

// ---------- one shot ----------
// shot = { c: club index, a: aim (0..1023), p: power % (0..110; putter 0..1100 in tenths),
//          e: timing error at the snap (-100..100, - = early: hook left, + = late: slice right),
//          sx: striking point across the ball (-3..3, - = draw: curves left, + = fade: curves right),
//          sy: striking point up the ball (-3..3, - = under the ball: backspin, + = over it: topspin) }
// sx and sy may be left out (0). The putter ignores e, sx and sy.
const SPIN_MAX = 3, OVER_HOOK = 2.5, OVER_SPREAD = 0.12, MISS_CURVE = 2.4, MISS_LOSS = 0.12;
const SHAPE_CURVE = 1.5, SHAPE_START = 7, SPIN_LOFT = 0.03, SPIN_COST = 0.01;
// the error that actually reaches the ball: going past 100% pulls the ball left (hook) and multiplies any
// timing miss, so an overpowered swing is never free. Capped at 200 (a 110% swing snapped very late).
function strikeError(shot) {
  const over = shot.p > 100 ? shot.p - 100 : 0;
  const ef = shot.e * (1 + over * OVER_SPREAD) - over * OVER_HOOK;
  return ef < -200 ? -200 : ef > 200 ? 200 : ef;
}
function simShot(h, from, lie, shot, rec, legacy) {
  const club = CLUBS[shot.c];
  const putt = shot.c === PUTTER;
  const hs = putt ? 0 : (shot.sx || 0), vs = putt ? 0 : (shot.sy || 0); // striking point
  let e, curve, a, loss = 1;
  if (legacy) { // web-4 swing: only the bot field uses this, so hole layouts and fields stay as they were
    e = shot.e; if (!putt && shot.p > 100) e = e * 1.5;
    a = shot.a + Math.round(e * 0.04);
    curve = club.curve * e / 100;
  } else {
    e = putt ? 0 : strikeError(shot);
    // a draw starts right of the aim and curves back left; a fade the other way
    a = shot.a + Math.round(e * 0.04 - hs * SHAPE_START * club.curve * 10);
    curve = club.curve * (e * MISS_CURVE / 100 + hs * SHAPE_CURVE / SPIN_MAX);
    loss = 1 - (e < 0 ? -e : e) / 100 * MISS_LOSS - (vs < 0 ? -vs : vs) * SPIN_COST; // a mishit comes off the face slower
  }
  let power = putt ? Math.sqrt(shot.p / 1000) : shot.p / 100 * LIE_POWER[lie];
  if (!putt && shot.c === 7 && lie === T.SAND) power = shot.p / 100 * 0.9; // sand wedge loves bunkers
  if (shot.c === 0 && lie !== T.TEE) power *= 0.9;
  const V = club.v * power * loss;
  let x = from.x, y = from.y, z = 0, vx, vy, vz;
  let flying = !putt;
  if (putt) { vx = V * isin(a); vy = -V * icos(a); vz = 0; }
  else {
    const loft = Math.round(club.loft * (1 - vs * SPIN_LOFT)); // topspin flies lower, backspin higher
    const vh = V * icos(loft); vz = V * isin(loft);
    vx = vh * isin(a); vy = -vh * icos(a);
  }
  const wk = WIND_K * club.wind, wx = h.wind.x * h.wind.mph * wk, wy = h.wind.y * h.wind.mph * wk;
  const frames = rec ? [] : null;
  let firstBounce = true, carry = -1, steps = 0, out = null;
  const sx = from.x, sy = from.y;
  while (steps < 3000) {
    steps++;
    const px = x, py = y;
    if (flying) {
      const ax = -DRAG * vx + wx + curve * (-vy);
      const ay = -DRAG * vy + wy + curve * vx;
      vz += (-G - DRAG * vz) * DT; vx += ax * DT; vy += ay * DT;
      x += vx * DT; y += vy * DT; z += vz * DT;
      const t = terrainAt(h, x, y);
      if (t === T.OB) { out = 'ob'; break; }
      // low ball through trees gets knocked down
      if (t === T.TREES && z < 7 && z > 0.5) {
        const dx = x - sx, dy = y - sy;
        if (dx * dx + dy * dy > 225) { vx *= 0.25; vy *= 0.25; vz = vz < 0 ? vz : 0; }
      }
      if (z <= 0) {
        z = 0;
        if (carry < 0) { const dx = x - sx, dy = y - sy; carry = Math.sqrt(dx * dx + dy * dy); }
        if (t === T.WATER) { out = 'water'; break; }
        let k = BOUNCE_K[t];
        if (firstBounce) {
          k = k * club.bite + (1 - club.bite) * k * 0.35;
          // spin acts on the first bounce: topspin skips on, backspin checks up and, on a green, can draw back
          if (vs !== 0) {
            const soft = t === T.GREEN || t === T.FRINGE;
            k = k * (1 + vs * (soft ? 0.45 : 0.25));
            if (k > 0.92) k = 0.92;
          }
        }
        firstBounce = false;
        vz = -vz * BOUNCE_E[t]; vx *= k; vy *= k;
        if (vz < 1.6) { vz = 0; flying = false; }
        if (cupCheck(h, px, py, x, y, Math.sqrt(vx * vx + vy * vy) * 0.6)) { x = h.pin.x; y = h.pin.y; out = 'holed'; break; }
      }
    } else {
      const t = terrainAt(h, x, y);
      if (t === T.OB) { out = 'ob'; break; }
      if (t === T.WATER) { out = 'water'; break; }
      const f = ROLL_F[t];
      let gx = 0, gy = 0;
      if (t === T.GREEN || t === T.FRINGE) { gx = h.slope.x; gy = h.slope.y; }
      const s = Math.sqrt(vx * vx + vy * vy);
      if (s <= f * DT) {
        if (gx * gx + gy * gy < f * f * 0.36) { vx = 0; vy = 0; out = 'stop'; break; }
      }
      if (s > 0) { const ns = s > f * DT ? s - f * DT : 0; vx = vx / s * ns; vy = vy / s * ns; }
      vx += gx * DT; vy += gy * DT;
      x += vx * DT; y += vy * DT;
      const t2 = terrainAt(h, x, y);
      if (t2 === T.OB) { out = 'ob'; break; }
      if (cupCheck(h, px, py, x, y, Math.sqrt(vx * vx + vy * vy))) { x = h.pin.x; y = h.pin.y; out = 'holed'; break; }
    }
    if (rec) frames.push(x, y, z);
  }
  if (!out) out = 'stop';
  if (rec) frames.push(x, y, z);
  const dx = x - sx, dy = y - sy;
  return { x, y, out, lie: out === 'stop' ? terrainAt(h, x, y) : out === 'holed' ? T.GREEN : out === 'water' ? T.WATER : T.OB, frames, carry: carry < 0 ? Math.sqrt(dx * dx + dy * dy) : carry, dist: Math.sqrt(dx * dx + dy * dy) };
}
function cupCheck(h, x0, y0, x1, y1, speed) {
  if (speed > CUP_V) return false;
  const dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy;
  let t = L > 0 ? ((h.pin.x - x0) * dx + (h.pin.y - y0) * dy) / L : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = x0 + dx * t - h.pin.x, qy = y0 + dy * t - h.pin.y;
  return qx * qx + qy * qy < CUP_R * CUP_R;
}

// calibrate club speeds so each club carries its target on flat ground with no wind (deterministic)
// The driver is measured off the tee (it loses 10% anywhere else), the other clubs off the fairway.
function flatSim(club, p, lieT) {
  const g = new Proxy({}, { get: () => lieT });
  const h = { W: 4000, H: 4000, grid: g, wind: { x: 0, y: 0, mph: 0 }, slope: { x: 0, y: 0 }, pin: { x: -99, y: -99 } };
  return simShot(h, { x: 2000, y: 3900 }, club === 0 ? T.TEE : T.FAIR, { c: club, a: 0, p, e: 0 }, false, true);
}
(function () {
  for (let c = 0; c < PUTTER; c++) {
    let lo = 20, hi = 140;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; CLUBS[c].v = m; if (flatSim(c, 100, T.FAIR).carry < CLUBS[c].carry) lo = m; else hi = m; }
    CLUBS[c].v = (lo + hi) / 2;
  }
})();
// power tables: CARRY[c][p] (yards, flat fairway) and PUTT[p] (roll distance on a flat green)
const CARRY = [], TOTAL = [], PUTT = [];
(function () {
  for (let c = 0; c < PUTTER; c++) { CARRY[c] = []; TOTAL[c] = []; for (let p = 0; p <= 110; p++) { const r = flatSim(c, p, T.FAIR); CARRY[c][p] = r.carry; TOTAL[c][p] = r.dist; } }
  for (let p = 0; p <= 1100; p++) PUTT[p] = flatSim(PUTTER, p, T.GREEN).dist;
})();
function powerFor(table, d) { const n = table.length - 1; for (let p = 1; p <= n; p++) if (table[p] >= d) return p; return n; }

// ---------- hole numbers by local date ----------
function holeNumberFor(date) {
  const d = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((d - LAUNCH_UTC) / 86400000) + 1;
}
function dateForHole(n) { const d = new Date(LAUNCH_UTC + (n - 1) * 86400000); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function weekdayOf(n) { return new Date(LAUNCH_UTC + (n - 1) * 86400000).getUTCDay(); } // 0 = Sunday

// ---------- hole generator ----------
const sm = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
// two holes a day: slot 1 and slot 2. Pars follow the weekly curve.
const DAY_PARS = { 1: [3, 4], 2: [4, 3], 3: [4, 4], 4: [4, 5], 5: [5, 4], 6: [5, 4], 7: [4, 5] }; // Mon..Sun
function genCandidate(n, suffix, slot) {
  slot = slot || 1;
  const seedStr = 'fl-daily-' + n + (slot === 2 ? 'b' : '') + (suffix ? '-' + suffix : '');
  const r = rng(hashStr(seedStr));
  const wd = weekdayOf(n), day = wd === 0 ? 7 : wd; // Mon 1 .. Sun 7
  const diff = (day - 1) / 6;
  const par = DAY_PARS[day][slot - 1];
  const len = par === 3 ? ri(r, 125, 165 + Math.round(diff * 50)) : par === 4 ? ri(r, 335, 385 + Math.round(diff * 60)) : ri(r, 480, 540 + Math.round(diff * 40));
  const W = 180;
  let D1 = 0, D2 = 0, b1 = rf(r, 0.42, 0.62), b2 = rf(r, 0.66, 0.8);
  if (par === 4 && r() < 0.75) D1 = (r() < 0.5 ? -1 : 1) * rf(r, 18, 55);
  if (par === 5) { D1 = (r() < 0.5 ? -1 : 1) * rf(r, 15, 45); if (r() < 0.6) D2 = (D1 > 0 ? -1 : 1) * rf(r, 15, 40); }
  if (par === 3) D1 = rf(r, -12, 12);
  const Dt = D1 + D2;
  const along = Math.sqrt(len * len - Dt * Dt);
  const H = Math.round(along) + 75;
  const teeY = H - 28, greenY = teeY - along, teeX = 90 - Dt / 2;
  const centerX = y => { const t = (teeY - y) / (teeY - greenY); return teeX + D1 * sm((t - b1 + 0.22) / 0.44) * (par === 5 ? 1 : 1) + D2 * sm((t - b2 + 0.12) / 0.24); };
  const fairHalf = par === 3 ? 0 : rf(r, 13, 19) - diff * 3;
  const roughW = rf(r, 16, 26) - diff * 4;
  const ph1 = ri(r, 0, 1023), ph2 = ri(r, 0, 1023);
  const fairStart = teeY - rf(r, 35, 60);
  const grx = rf(r, 10, 15) - diff * 1.5, gry = rf(r, 9, 13) - diff * 1.5;
  const gx = centerX(greenY), gy = greenY;
  const grid = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const cy = y + 0.5, cx0 = centerX(Math.min(Math.max(cy, greenY), teeY));
    const hw = fairHalf + 2.5 * isin(Math.floor(cy * 9 + ph1)) + 1.5 * isin(Math.floor(cy * 23 + ph2));
    const rw = hw + roughW + 4 * isin(Math.floor(cy * 5 + ph2));
    for (let x = 0; x < W; x++) {
      const dx = Math.abs(x + 0.5 - cx0);
      let t = T.TREES;
      if (cy > greenY - gry - 22 && cy < teeY + 12) {
        const rwHere = par === 3 ? 26 + 4 * isin(Math.floor(cy * 5 + ph2)) : rw;
        if (dx < rwHere) t = T.ROUGH;
        if (par !== 3 && dx < hw && cy < fairStart && cy > greenY) t = T.FAIR;
        if (par === 3 && cy > greenY && cy < greenY + gry + rf(r, 14, 16) && dx < 10) t = T.FAIR;
      }
      grid[y * W + x] = t;
    }
  }
  const paint = (ex, ey, rx, ry, t, keep) => {
    for (let y = Math.max(0, Math.floor(ey - ry - 1)); y < Math.min(H, Math.ceil(ey + ry + 1)); y++)
      for (let x = Math.max(0, Math.floor(ex - rx - 1)); x < Math.min(W, Math.ceil(ex + rx + 1)); x++) {
        const u = (x + 0.5 - ex) / rx, v = (y + 0.5 - ey) / ry;
        if (u * u + v * v <= 1) { const i = y * W + x; if (!keep || keep.indexOf(grid[i]) < 0) grid[i] = t; }
      }
  };
  // green + fringe
  paint(gx, gy, grx + 2.2, gry + 2.2, T.FRINGE);
  paint(gx, gy, grx, gry, T.GREEN);
  const protect = [T.GREEN, T.FRINGE, T.TEE];
  // water
  const hazards = [];
  if (r() < 0.15 + diff * 0.55) {
    const kind = par === 3 || r() < 0.4 ? 'front' : 'side';
    if (kind === 'front') {
      const wy = gy + gry + rf(r, 9, 16), wrx = rf(r, 16, 26), wry = rf(r, 5, 8);
      paint(centerX(wy) + rf(r, -6, 6), wy, wrx, wry, T.WATER, protect);
    } else {
      const wy = teeY - rf(r, 150, Math.min(260, along - 40)), side = r() < 0.5 ? -1 : 1;
      const cxw = centerX(wy) + side * (fairHalf + rf(r, 6, 12));
      paint(cxw, wy, rf(r, 9, 13), rf(r, 22, 40), T.WATER, protect);
    }
  }
  // bunkers: greenside
  const nb = ri(r, 1, 2 + Math.round(diff * 1.5));
  for (let i = 0; i < nb; i++) {
    const ang = ri(r, 0, 1023), bs = rf(r, 3.5, 6);
    const bx = gx + (grx + bs + 0.5) * isin(ang), by = gy - (gry + bs + 0.5) * icos(ang);
    paint(bx, by, bs + rf(r, 0, 2), bs * 0.75, T.SAND, protect);
  }
  // bunkers: fairway, around driving distance
  if (par !== 3) {
    const nf = ri(r, 0, 1 + Math.round(diff));
    for (let i = 0; i < nf; i++) {
      const by = teeY - rf(r, 215, 265), side = r() < 0.5 ? -1 : 1;
      paint(centerX(by) + side * (fairHalf - rf(r, 0, 4)), by, rf(r, 5, 8), rf(r, 3, 5), T.SAND, protect);
    }
  }
  // tee box
  for (let y = Math.floor(teeY - 3); y <= Math.floor(teeY + 3); y++) for (let x = Math.floor(teeX - 4); x <= Math.floor(teeX + 4); x++) grid[y * W + x] = T.TEE;
  // pin, slope, wind
  const pa = ri(r, 0, 1023), pr = rf(r, 0.1, 0.55 + diff * 0.15);
  const pin = { x: gx + grx * pr * isin(pa), y: gy - gry * pr * icos(pa) };
  const sa = ri(r, 0, 1023), smag = rf(r, 0.15, 0.45 + diff * 0.35);
  const slope = { x: smag * isin(sa), y: -smag * icos(sa), a: sa, mag: smag };
  const wdir = ri(r, 0, 15), mph = Math.round(rf(r, 0, 3) + diff * rf(r, 6, 13));
  const wind = { dir: wdir, mph, x: isin(wdir * 64), y: -icos(wdir * 64) };
  return { n, slot, seedStr, par, len, W, H, grid, tee: { x: teeX, y: teeY }, pin, green: { x: gx, y: gy, rx: grx, ry: gry }, slope, wind, centerX, greenY, teeY, day, diff };
}

// ---------- hand-built holes (courses and the hole editor) ----------
// A hole spec is plain JSON, in yards: x to the right, y down the screen, the green near the top.
// { id, name, par, size: [W, H], base: 'trees', tee: [x, y], pin: [x, y],
//   wind: [toward degrees (0 = up the screen, 90 = right), mph], slope: [breaks toward degrees, 0..1],
//   route: [[x, y, fairway half-width, rough half-width], ...]  tee to green centre, y always going up the screen,
//   greens: [[x, y, rx, ry, rotate degrees], ...]  one ellipse or several joined (kidney, L shapes),
//   shapes: [{ t: 'sand', e: [x, y, rx, ry, rot] } | { t, p: [[x, y], ...] } | { t, l: [[x, y, half-width], ...] }, ...] }
// shape t is one of trees rough fair green fringe sand water tee ob; wob = how ragged the edge is (yards).
// Shapes are painted in order and never cover the green or the tee unless over: true (a green shape always can).
// Painting uses the same plain arithmetic as the rest of this file, so a spec always gives the same grid.
const TNAME = { trees: T.TREES, rough: T.ROUGH, fair: T.FAIR, green: T.GREEN, sand: T.SAND, water: T.WATER, tee: T.TEE, fringe: T.FRINGE, ob: T.OB };
const WOB = { trees: 3, rough: 3.5, fair: 1.6, green: 0, fringe: 0.6, sand: 0.9, water: 1.6, tee: 0, ob: 0 };
const degA = d => Math.round(d * 1024 / 360);
function hash2(ix, iy, s) {
  let k = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  k = Math.imul(k ^ (k >>> 13), 1274126177); k ^= k >>> 16;
  return (k & 1023) / 511.5 - 1;
}
function vnoise(x, y, s) { // smooth noise, -1..1, features about 7 yards across
  const fx = x / 7, fy = y / 7, ix = Math.floor(fx), iy = Math.floor(fy), u = sm(fx - ix), v = sm(fy - iy);
  const a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s), c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// signed distance (yards, negative inside) from a point to a shape, plus its bounding box
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L > 0 ? ((px - ax) * dx + (py - ay) * dy) / L : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px, qy = ay + dy * t - py;
  return { d: Math.sqrt(qx * qx + qy * qy), t };
}
function shapeSD(sh) {
  if (sh.e) {
    const [cx, cy, rx, ry, rot] = sh.e, a = degA(rot || 0), c = icos(a), s = isin(a), m = rx < ry ? rx : ry, R = rx > ry ? rx : ry;
    return { box: [cx - R, cy - R, cx + R, cy + R], f: (x, y) => { const dx = x - cx, dy = y - cy, lx = (dx * c + dy * s) / rx, ly = (-dx * s + dy * c) / ry; return (Math.sqrt(lx * lx + ly * ly) - 1) * m; } };
  }
  if (sh.p) {
    const P = sh.p; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of P) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    return { box: [x0, y0, x1, y1], f: (x, y) => {
      let inside = false, best = 1e9;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const [xi, yi] = P[i], [xj, yj] = P[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        const d = segDist(x, y, xj, yj, xi, yi).d; if (d < best) best = d;
      }
      return inside ? -best : best;
    } };
  }
  const Lp = sh.l; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const q of Lp) { const w = q[2] || 0; if (q[0] - w < x0) x0 = q[0] - w; if (q[0] + w > x1) x1 = q[0] + w; if (q[1] - w < y0) y0 = q[1] - w; if (q[1] + w > y1) y1 = q[1] + w; }
  return { box: [x0, y0, x1, y1], f: (x, y) => {
    let best = 1e9;
    for (let i = 1; i < Lp.length; i++) {
      const a = Lp[i - 1], b = Lp[i];
      if (!(a[2] > 0 && b[2] > 0)) continue; // a half-width of 0 leaves a gap (no fairway off the tee, say)
      const r = segDist(x, y, a[0], a[1], b[0], b[1]), d = r.d - (a[2] + (b[2] - a[2]) * r.t);
      if (d < best) best = d;
    }
    if (Lp.length === 1) { const dx = x - Lp[0][0], dy = y - Lp[0][1]; best = Math.sqrt(dx * dx + dy * dy) - (Lp[0][2] || 0); }
    return best;
  } };
}
function paintShape(grid, W, H, sh, t, seed, protect, grow) {
  const S = shapeSD(sh), wob = sh.wob != null ? sh.wob : 0, g = grow || 0, pad = wob + g + 2;
  const xa = Math.max(0, Math.floor(S.box[0] - pad)), xb = Math.min(W - 1, Math.ceil(S.box[2] + pad));
  const ya = Math.max(0, Math.floor(S.box[1] - pad)), yb = Math.min(H - 1, Math.ceil(S.box[3] + pad));
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
    const px = x + 0.5, py = y + 0.5;
    let d = S.f(px, py) - g; if (wob) d += wob * vnoise(px, py, seed);
    if (d <= 0) { const i = y * W + x; if (!protect || protect.indexOf(grid[i]) < 0) grid[i] = t; }
  }
}
function buildHole(spec, key) {
  const W = spec.size[0], H = spec.size[1], grid = new Uint8Array(W * H);
  grid.fill(TNAME[spec.base || 'trees']);
  const seed = hashStr(spec.id || spec.name || 'hole');
  const route = spec.route && spec.route.length ? spec.route : [[spec.tee[0], spec.tee[1], 0, 20], [spec.pin[0], spec.pin[1], 0, 20]];
  // the corridor: rough, then fairway, along the route
  paintShape(grid, W, H, { l: route.map(q => [q[0], q[1], q[3]]), wob: spec.roughWob != null ? spec.roughWob : WOB.rough }, T.ROUGH, seed + 1);
  paintShape(grid, W, H, { l: route.map(q => [q[0], q[1], q[2]]), wob: spec.fairWob != null ? spec.fairWob : WOB.fair }, T.FAIR, seed + 2);
  // green and fringe
  const greens = spec.greens && spec.greens.length ? spec.greens : [[spec.pin[0], spec.pin[1], 12, 10, 0]];
  const fr = spec.fringe != null ? spec.fringe : 2.2;
  for (let i = 0; i < greens.length; i++) paintShape(grid, W, H, { e: greens[i], wob: WOB.fringe }, T.FRINGE, seed + 3, null, fr);
  for (let i = 0; i < greens.length; i++) paintShape(grid, W, H, { e: greens[i] }, T.GREEN, seed + 4);
  // features, in order
  const shapes = spec.shapes || [];
  for (let i = 0; i < shapes.length; i++) {
    const sh = shapes[i], t = TNAME[sh.t]; if (t == null) continue;
    const s2 = Object.assign({ wob: WOB[sh.t] }, sh);
    paintShape(grid, W, H, s2, t, seed + 10 + i, sh.over || t === T.GREEN ? null : [T.GREEN, T.TEE]);
  }
  // tee box
  const tx = spec.tee[0], ty = spec.tee[1];
  for (let y = Math.floor(ty - 3); y <= Math.floor(ty + 3); y++) for (let x = Math.floor(tx - 4); x <= Math.floor(tx + 4); x++) if (x >= 0 && y >= 0 && x < W && y < H) grid[y * W + x] = T.TEE;
  // the green's bounding ellipse (for the slope grid and cameras)
  let gx0 = 1e9, gy0 = 1e9, gx1 = -1e9, gy1 = -1e9;
  for (const e of greens) { const R = e[2] > e[3] ? e[2] : e[3]; if (e[0] - R < gx0) gx0 = e[0] - R; if (e[0] + R > gx1) gx1 = e[0] + R; if (e[1] - R < gy0) gy0 = e[1] - R; if (e[1] + R > gy1) gy1 = e[1] + R; }
  const green = { x: (gx0 + gx1) / 2, y: (gy0 + gy1) / 2, rx: (gx1 - gx0) / 2, ry: (gy1 - gy0) / 2 };
  // centre line by height, used by the bot, the aim helper and the flyover (route y must go up the screen)
  const pts = [[tx, ty]].concat(route.slice(1).map(q => [q[0], q[1]]));
  const centerX = y => {
    if (y >= pts[0][1]) return pts[0][0];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (y >= b[1]) return b[1] === a[1] ? b[0] : a[0] + (b[0] - a[0]) * (a[1] - y) / (a[1] - b[1]);
    }
    return pts[pts.length - 1][0];
  };
  let len = 0;
  const pl = pts.concat([[spec.pin[0], spec.pin[1]]]);
  for (let i = 1; i < pl.length; i++) { const dx = pl[i][0] - pl[i - 1][0], dy = pl[i][1] - pl[i - 1][1]; len += Math.sqrt(dx * dx + dy * dy); }
  const wd = spec.wind || [0, 0], wdir = ((Math.round(wd[0] / 22.5) % 16) + 16) % 16, mph = Math.round(wd[1] || 0);
  const sl = spec.slope || [0, 0.3], sa = wrapA(degA(sl[0])), smag = sl[1];
  return {
    n: key || ('x:' + (spec.id || 'hole')), slot: 1, spec, name: spec.name || '', par: spec.par, len: Math.round(len), W, H, grid,
    tee: { x: tx, y: ty }, pin: { x: spec.pin[0], y: spec.pin[1] }, green,
    slope: { x: smag * isin(sa), y: -smag * icos(sa), a: sa, mag: smag },
    wind: { dir: wdir, mph, x: isin(wdir * 64), y: -icos(wdir * 64) },
    centerX, greenY: pts[pts.length - 1][1], teeY: ty, day: 0, diff: 0.5,
  };
}
// sanity checks for a spec: problems a player would notice (returns a list of plain-English warnings)
function checkHole(h) {
  const out = [], s = h.spec;
  if (terrainAt(h, h.pin.x, h.pin.y) !== T.GREEN) out.push('The pin is not on the green.');
  const r = s.route || [];
  for (let i = 1; i < r.length; i++) if (r[i][1] >= r[i - 1][1]) out.push('Route point ' + (i + 1) + ' is not further up the screen than point ' + i + '.');
  if (r.length && (Math.abs(r[0][0] - h.tee.x) > 6 || Math.abs(r[0][1] - h.tee.y) > 6)) out.push('The route should start at the tee.');
  if (h.tee.y > h.H - 6 || h.tee.y < 6 || h.tee.x < 6 || h.tee.x > h.W - 6) out.push('The tee is too close to the edge of the map.');
  if ([3, 4, 5, 6].indexOf(h.par) < 0) out.push('Par should be 3, 4, 5 or 6.');
  return out;
}
// courses: { id, name, holes: [spec, ...] }. Course holes are named 'c:<course id>:<index from 0>'.
const COURSES = {};
function addCourse(c) { COURSES[c.id] = c; for (const k in HOLE_CACHE) if (k.indexOf('c:' + c.id + ':') === 0) delete HOLE_CACHE[k]; return c; }
const courseKey = (id, i) => 'c:' + id + ':' + i;
function courseHole(key) {
  const m = /^c:(.+):(\d+)$/.exec(key), c = m && COURSES[m[1]], spec = c && c.holes[Number(m[2])];
  if (!spec) throw new Error('No such course hole: ' + key);
  return buildHole(spec, key);
}

// ---------- round state + replay ----------
function newRound(h) { return { x: h.tee.x, y: h.tee.y, lie: T.TEE, strokes: 0, pen: 0, shots: [], ends: [], done: false, holed: false, holedDist: 0 }; }
function applyShot(h, st, shot, rec, legacy) {
  const res = simShot(h, { x: st.x, y: st.y }, st.lie, shot, rec, legacy);
  const s = { c: shot.c, a: shot.a, p: shot.p, e: shot.e };
  if (shot.sx) s.sx = shot.sx; if (shot.sy) s.sy = shot.sy; // left out when 0, so replays stay short
  st.shots.push(s);
  st.strokes += 1;
  if (res.out === 'water') {
    st.strokes += 1; st.pen += 1;
    // drop on dry land, stepping back toward where the shot came from
    const dx = st.x - res.x, dy = st.y - res.y, L = Math.sqrt(dx * dx + dy * dy) || 1;
    let qx = res.x, qy = res.y;
    for (let i = 0; i < 400; i++) { qx += dx / L; qy += dy / L; const t = terrainAt(h, qx, qy); if (t !== T.WATER && t !== T.OB) break; }
    qx += dx / L * 2; qy += dy / L * 2;
    st.x = qx; st.y = qy; st.lie = terrainAt(h, qx, qy); if (st.lie === T.WATER) st.lie = T.ROUGH;
    st.ends.push('water');
  } else if (res.out === 'ob') {
    st.strokes += 1; st.pen += 1; st.ends.push('ob'); // stroke and distance: play again from the same spot
  } else if (res.out === 'holed') {
    st.x = h.pin.x; st.y = h.pin.y; st.done = true; st.holed = true; st.holedDist = res.dist; st.ends.push('holed');
  } else {
    st.x = res.x; st.y = res.y; st.lie = res.lie; st.ends.push(res.lie);
  }
  if (!st.done && st.strokes >= MAX_STROKES) st.done = true;
  return res;
}
function replayRound(n, shots, slot) {
  const h = getHole(n, slot), st = newRound(h);
  for (const s of shots) { if (st.done) break; applyShot(h, st, s, false); }
  return st;
}

// ---------- bot golfer (validates holes and makes the simulated field) ----------
function botShot(h, st, r) {
  const dx = h.pin.x - st.x, dy = h.pin.y - st.y, d = Math.sqrt(dx * dx + dy * dy);
  const noise = () => (r() + r() + r() - 1.5) / 1.5; // -1..1, bell-ish
  if (st.lie === T.GREEN || (st.lie === T.FRINGE && d < 12)) {
    const p = powerFor(PUTT, d + 0.6);
    return { c: PUTTER, a: wrapA(iatan2(dx, dy) + Math.round(noise() * 7)), p: Math.max(1, Math.min(1100, Math.round(p * (1 + noise() * 0.16)))), e: 0 };
  }
  const lf = LIE_POWER[st.lie];
  let c = -1, p = 100, a;
  for (let k = PUTTER - 1; k >= 0; k--) { if (k === 0 && st.lie !== T.TEE) continue; if (CARRY[k][100] * lf >= d - 6) { c = k; break; } }
  if (c >= 0) { p = powerFor(CARRY[c], (d - 4) / lf); a = iatan2(dx, dy); }
  else {
    c = st.lie === T.TEE ? 0 : (st.lie === T.FAIR ? 1 : 3);
    const reach = TOTAL[c][100] * lf;
    let ty = st.y - reach; if (ty < h.greenY) ty = h.greenY;
    for (let i = 0; i < 6; i++) { const tx = h.centerX(ty), ddx = tx - st.x, ddy = ty - st.y; if (Math.sqrt(ddx * ddx + ddy * ddy) > reach) ty += 8; }
    a = iatan2(h.centerX(ty) - st.x, ty - st.y);
  }
  return { c, a: wrapA(a + Math.round(noise() * 5)), p: Math.max(5, Math.min(106, Math.round(p + noise() * 9))), e: Math.round(noise() * 55) };
}
function botRounds(h, count, seed) {
  const r = rng(seed), scores = [];
  for (let i = 0; i < count; i++) {
    const st = newRound(h);
    while (!st.done) applyShot(h, st, botShot(h, st, r), false, true);
    scores.push(st.holed ? st.strokes : MAX_STROKES + 1);
  }
  return scores;
}

const HOLE_CACHE = {};
function getHole(n, slot) {
  slot = slot || 1;
  const key = n + '.' + slot;
  if (HOLE_CACHE[key]) return HOLE_CACHE[key];
  if (typeof n === 'string') return (HOLE_CACHE[key] = courseHole(n)); // a hand-built course hole
  let h = null, best = null, bestMiss = 1e9;
  for (let s = 0; s < 8; s++) {
    const c = genCandidate(n, s, slot);
    const field = botRounds(c, 160, hashStr(c.seedStr + ':bot'));
    let sum = 0, holed = 0; for (const v of field) { sum += Math.min(v, MAX_STROKES); if (v <= MAX_STROKES) holed++; }
    const avg = sum / field.length;
    c.botAvg = avg; c.reroll = s; c.field = field;
    // how far outside the target band this candidate is (0 = inside)
    const miss = (avg < c.par - 0.3 ? c.par - 0.3 - avg : avg > c.par + 1.4 ? avg - c.par - 1.4 : 0) + (holed / field.length > 0.95 ? 0 : 1);
    if (miss < bestMiss) { best = c; bestMiss = miss; }
    if (miss === 0) break;
  }
  h = best;
  HOLE_CACHE[key] = h;
  return h;
}

const FL = { PHYS_VERSION, T, LIE_NAME, CLUBS, PUTTER, CARRY, TOTAL, PUTT, MAX_STROKES, SPIN_MAX, strikeError, isin, icos, iatan2, wrapA, hashStr, rng, terrainAt, simShot, applyShot, newRound, replayRound, getHole, genCandidate, botRounds, holeNumberFor, dateForHole, weekdayOf, DAY_NAMES, powerFor,
  buildHole, checkHole, addCourse, courseKey, COURSES, TNAME, shapeSD };
if (typeof module !== 'undefined') module.exports = FL;
