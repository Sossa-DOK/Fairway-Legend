// ---------- golfers: palettes, presets and the layered portrait sprite ----------
// Visual only. Nothing here touches core.js, physics or replays.
//
// How it works (the usual 16-bit approach, built from scratch here):
// * A look is six base colours (skin, hair, shirt, trousers, cap, shoes) plus three shape picks
//   (hairStyle, hat, build).
// * Each base colour becomes a hue-shifted ramp: tone 0 shade, 1 base, 2 light, 3 deep (outlines).
//   Shades lean towards blue and lights towards yellow, so they read as lit, not just darker or lighter.
// * Sprites are drawn once in KEY colours (one exact colour per part and tone), as layers stacked in
//   order: back hair, legs, shoes, body, arms, head, face, front hair, hat, club. recolor() swaps the
//   KEY colours for a look's ramps and adds a coloured outline, and caches the result per look.
//   Any future sprite frames can use the same KEY colours and recolor().
// * drawGolfer in ui.js reads colours with LOOKS.c(part, tone) and shapes with LOOKS.cur().
const LOOKS = (() => {
  const PARTS = ['skin', 'hair', 'shirt', 'trousers', 'cap', 'shoes'];
  const HATS = [['cap', 'Cap'], ['visor', 'Visor'], ['bucket', 'Bucket hat'], ['flat', 'Flat cap'], ['none', 'No hat']];
  const HAIRS = [['short', 'Short'], ['long', 'Long'], ['curly', 'Curly'], ['bun', 'Bun'], ['bald', 'Bald']];
  const BUILDS = [['slim', 'Slim'], ['mid', 'Medium'], ['broad', 'Broad']];
  const PART_NAMES = { skin: 'Skin', hair: 'Hair', shirt: 'Shirt', trousers: 'Trousers', cap: 'Hat', shoes: 'Shoes' };

  // curated swatches: every pairing should look fine, so no combination needs avoiding
  const CLOTH = ['#f7f7f2', '#26262b', '#7a7f87', '#23304f', '#2f5fd0', '#5ec8ff', '#2fb8c4', '#2f9a5a', '#8fe36a', '#ffd23f', '#f08a24', '#d8343a', '#ff8fb1', '#8a6cc8', '#d9c48f', '#a8865a'];
  const SWATCH = {
    skin: ['#ffe0c4', '#f6c9a4', '#f0b88a', '#e2a57a', '#c98a5e', '#a86b45', '#8a5a3c', '#6b4330', '#5e3a26', '#3f2a1f'],
    hair: ['#1e1a22', '#3b2618', '#5a3b26', '#8a3a22', '#d06a2a', '#e8c46a', '#f0e8d0', '#a8a8a8', '#eeeeee', '#3a6cd8', '#ff6fae', '#4cc46a'],
    shirt: CLOTH, trousers: CLOTH, cap: CLOTH,
    shoes: ['#f7f7f2', '#26262b', '#6b4a2e', '#a8865a', '#d8343a', '#23304f', '#7a7f87', '#ffd23f'],
  };

  // six original golfers with clearly different silhouettes and colour schemes
  const PRESETS = [
    { id: 'ace', name: 'Ace', blurb: 'Tour classic', skin: '#f0b88a', hair: '#5a3b26', shirt: '#d8343a', trousers: '#23304f', cap: '#f7f7f2', shoes: '#f7f7f2', hairStyle: 'short', hat: 'cap', build: 'mid' },
    { id: 'maple', name: 'Maple', blurb: 'Long-hitting lefty', skin: '#f6c9a4', hair: '#d06a2a', shirt: '#2f9a5a', trousers: '#d9c48f', cap: '#23304f', shoes: '#f7f7f2', hairStyle: 'long', hat: 'cap', build: 'slim' },
    { id: 'duke', name: 'Duke', blurb: 'Old-school shotmaker', skin: '#8a5a3c', hair: '#a8a8a8', shirt: '#8a6cc8', trousers: '#7a7f87', cap: '#a8865a', shoes: '#6b4a2e', hairStyle: 'short', hat: 'flat', build: 'broad' },
    { id: 'kiko', name: 'Kiko', blurb: 'Sunny short-game wizard', skin: '#ffe0c4', hair: '#1e1a22', shirt: '#ffd23f', trousers: '#f7f7f2', cap: '#ff8fb1', shoes: '#f7f7f2', hairStyle: 'bun', hat: 'bucket', build: 'slim' },
    { id: 'sol', name: 'Sol', blurb: 'Fearless from the rough', skin: '#5e3a26', hair: '#1e1a22', shirt: '#2fb8c4', trousers: '#f7f7f2', cap: '#2fb8c4', shoes: '#d8343a', hairStyle: 'curly', hat: 'none', build: 'mid' },
    { id: 'rusty', name: 'Rusty', blurb: 'Steady club pro', skin: '#e2a57a', hair: '#d06a2a', shirt: '#f08a24', trousers: '#26262b', cap: '#f7f7f2', shoes: '#26262b', hairStyle: 'bald', hat: 'visor', build: 'broad' },
  ];
  const byId = id => PRESETS.find(p => p.id === id);

  // ---------- saved choice (its own key, so "Reset stats" keeps your golfer) ----------
  const KEYS = 'fld.golfer.v1';
  let st = { sel: 'ace', custom: null };
  try { const s = JSON.parse(localStorage.getItem(KEYS)); if (s && s.sel) st = s; } catch (e) {}
  const persist = () => { try { localStorage.setItem(KEYS, JSON.stringify(st)); } catch (e) {} };
  let pro = false; // set by ui.js from the same Pro switch as the Back 18 and the extra 12 hours
  const clean = l => {
    const o = Object.assign({}, PRESETS[0], l || {});
    for (const p of PARTS) if (!/^#[0-9a-f]{6}$/i.test(o[p])) o[p] = PRESETS[0][p];
    if (!HATS.some(h => h[0] === o.hat)) o.hat = 'cap';
    if (!HAIRS.some(h => h[0] === o.hairStyle)) o.hairStyle = 'short';
    if (!BUILDS.some(h => h[0] === o.build)) o.build = 'mid';
    o.name = String(o.name || 'You').replace(/[^\w '-]/g, '').slice(0, 12) || 'You';
    return o;
  };
  const asCustom = l => { const o = clean(Object.assign({}, l, { id: 'custom' })); delete o.blurb; return o; };
  if (st.custom) st.custom = asCustom(st.custom);
  // the custom golfer only plays while Pro is on; it is kept for when Pro comes back
  const cur = () => (st.sel === 'custom' && st.custom && pro) ? st.custom : byId(st.sel) || PRESETS[0];

  // ---------- colour ramps ----------
  const hex2rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const rgb2hex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  function rgb2hsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hsl2rgb([h, s, l]) {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }
  // move hue h towards target by up to deg degrees, the short way round
  const toward = (h, target, deg) => { let d = ((target - h + 540) % 360) - 180; return (h + Math.max(-deg, Math.min(deg, d)) + 360) % 360; };
  const rampCache = new Map();
  function ramp(base) {
    if (rampCache.has(base)) return rampCache.get(base);
    const [h, s, l] = rgb2hsl(hex2rgb(base));
    const k = Math.min(1, s * 1.6); // greys barely shift hue
    const dark = hsl2rgb([toward(h, 245, 9 * k + 3), Math.min(1, s * (1.1 - 0.5 * l) + 0.04), l * 0.74]); // pale colours lose saturation in shade, or skin turns orange
    const lite = hsl2rgb([toward(h, 55, 10 * k), s * 0.92, Math.min(0.97, l * 1.22 + 0.09)]);
    const deep = hsl2rgb([toward(h, 260, 20), Math.min(1, s * 0.8 + 0.15), Math.max(0.06, l * 0.32)]);
    const r = [rgb2hex(dark), base.toLowerCase(), rgb2hex(lite), rgb2hex(deep)];
    rampCache.set(base, r);
    return r;
  }
  // glove and club are the same on every golfer
  const SHARED = { glove: '#f4f4ee', club: '#cfd6d8' };
  const c = (part, tone, look) => ramp(SHARED[part] || (look || cur())[part] || '#ff00ff')[tone === undefined ? 1 : tone];

  // ---------- KEY colours: one exact colour per part and tone, for sprites that get recoloured ----------
  const KEY = {}, KEYMAP = new Map();
  PARTS.forEach((p, i) => { KEY[p] = [0, 1, 2, 3].map(t => { const rgb = [255, 8 + i * 24 + t * 4, 128 + t]; KEYMAP.set(rgb[0] << 16 | rgb[1] << 8 | rgb[2], [p, t]); return rgb2hex(rgb); }); });
  // fixed colours that every look shares
  const FIX = { eye: '#1b1726', white: '#fbfbf5', steel: '#cfd6d8', steelD: '#7d8a90', grip: '#2b2b33', line: '#141022' };

  // ---------- the portrait: a front-on 16-bit golfer at address, built in layers ----------
  const PW = 40, PH = 58;
  const tplCache = new Map();
  function template(look, frame) {
    const key = [look.hairStyle, look.hat, look.build, frame.blink ? 1 : 0, frame.bob].join('|');
    if (tplCache.has(key)) return tplCache.get(key);
    const cv = document.createElement('canvas'); cv.width = PW; cv.height = PH;
    const g = cv.getContext('2d');
    const R = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
    const K = (p, t, x, y, w, h) => R(KEY[p][t], x, y, w, h);
    // a lit block: base fill, light down the left, shade down the right and along the bottom
    const block = (p, x, y, w, h, sh) => { K(p, 1, x, y, w, h); K(p, 2, x, y, Math.max(1, Math.round(w / 5)), h); K(p, 0, x + w - Math.max(1, Math.round(w / 4)), y, Math.max(1, Math.round(w / 4)), h); if (sh) K(p, 0, x, y + h - 1, w, 1); };
    const cxm = 20, b = frame.bob; // centre column; upper body bobs a pixel when breathing
    const W = { slim: 12, mid: 14, broad: 18 }[look.build], legW = { slim: 5, mid: 6, broad: 7 }[look.build];
    const hatOn = look.hat !== 'none', fullHat = look.hat === 'cap' || look.hat === 'bucket' || look.hat === 'flat';

    // 1. hair behind the head
    if (look.hairStyle === 'long') { K('hair', 1, cxm - 8, 12 + b, 16, 16); K('hair', 0, cxm + 4, 12 + b, 4, 16); K('hair', 2, cxm - 8, 12 + b, 2, 14); }
    if (look.hairStyle === 'curly') {
      const top = fullHat ? 8 : 2;
      for (let y = top; y < 20; y++) { const hw = y < 6 ? 6 + (y - 2) * 2 : y > 15 ? 10 - (y - 15) : 10; K('hair', 1, cxm - hw, y + b, hw * 2, 1); K('hair', 0, cxm + hw - 3, y + b, 3, 1); K('hair', 2, cxm - hw, y + b, 2, 1); }
    }
    if (look.hairStyle === 'bun' && !fullHat) { K('hair', 1, cxm - 3, 0 + b, 6, 5); K('hair', 2, cxm - 2, 1 + b, 2, 2); K('hair', 0, cxm + 1, 3 + b, 2, 2); }
    // 2. legs (trousers), a belt, and shoes
    const ly = 36, lh = 15;
    block('trousers', cxm - legW - 1, ly, legW, lh, true);
    block('trousers', cxm + 1, ly, legW, lh, true);
    K('trousers', 1, cxm - legW - 1, ly, legW * 2 + 2, 4); K('trousers', 0, cxm - 1, ly + 2, 2, 2);
    K('trousers', 3, cxm - legW - 1, ly, legW * 2 + 2, 1);
    const shoe = (x, w) => { K('shoes', 1, x - 1, 51, w + 1, 3); K('shoes', 2, x - 1, 51, w, 1); K('shoes', 0, x - 1, 53, w + 1, 1); };
    shoe(cxm - legW - 1, legW + 1); shoe(cxm + 1, legW + 1);
    // 3. body (polo shirt), tucked in
    const bx = cxm - W / 2, by = 21 + b, bh = 16 - b;
    block('shirt', bx, by + 1, W, bh - 1);
    K('shirt', 1, bx + 1, by, W - 2, 1); // rounded shoulders
    K('shirt', 2, bx + 2, by + 1, W - 4, 1);
    K('shirt', 0, bx, by + bh - 1, W, 1);
    // collar and placket
    K('shirt', 2, cxm - 4, by, 3, 2); K('shirt', 2, cxm + 1, by, 3, 2); K('skin', 1, cxm - 1, by, 2, 2); K('skin', 0, cxm - 1, by + 1, 2, 1);
    K('shirt', 0, cxm, by + 2, 1, 4); K('shirt', 2, cxm - 1, by + 3, 1, 1);
    // 4. arms: short sleeves, forearms angled in to the grip, gloved lead hand
    const sl = bx - 3, sr = bx + W;
    block('shirt', sl, by + 1, 4, 5); block('shirt', sr - 1, by + 1, 4, 5);
    const arm = (x0, y0, x1, y1) => { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)); for (let i = 0; i <= n; i++) { const x = Math.round(x0 + (x1 - x0) * i / n), y = Math.round(y0 + (y1 - y0) * i / n); K('skin', 1, x, y, 3, 2); K('skin', 0, x + 2, y, 1, 2); } };
    const hy = 36 + b;
    arm(sl + 1, by + 6, cxm - 3, hy - 1); arm(sr - 1, by + 6, cxm, hy - 1);
    R(FIX.white, cxm - 2, hy - 1, 4, 3); R('#d9d9d0', cxm + 1, hy - 1, 1, 3); // glove
    // 5. club: grip, shaft down to the clubhead resting by the right foot
    R(FIX.grip, cxm - 1, hy + 2, 2, 3);
    for (let y = hy + 5, i = 0; y < 52; y++, i++) R(i % 4 === 3 ? FIX.steelD : FIX.steel, cxm + Math.round(i * 0.42), y, 1, 1);
    R(FIX.steelD, cxm + 6, 51, 5, 2); R(FIX.steel, cxm + 6, 51, 4, 1);
    // 6. neck and head
    K('skin', 0, cxm - 2, 18 + b, 4, 3);
    const hx = cxm - 6, hyy = 5 + b;
    for (let y = 0; y < 14; y++) { const inset = y === 0 || y === 13 ? 2 : y === 1 || y === 12 ? 1 : 0; K('skin', 1, hx + inset, hyy + y, 12 - inset * 2, 1); }
    K('skin', 2, hx + 1, hyy + 3, 2, 7); K('skin', 0, hx + 10, hyy + 3, 1, 9); K('skin', 0, hx + 3, hyy + 13, 6, 1);
    K('skin', 1, hx - 1, hyy + 6, 1, 3); K('skin', 0, hx + 12, hyy + 6, 1, 3); // ears
    // face
    if (frame.blink) { R(FIX.eye, hx + 3, hyy + 7, 2, 1); R(FIX.eye, hx + 7, hyy + 7, 2, 1); }
    else { R(FIX.eye, hx + 3, hyy + 6, 2, 2); R(FIX.eye, hx + 7, hyy + 6, 2, 2); R(FIX.white, hx + 3, hyy + 6, 1, 1); R(FIX.white, hx + 7, hyy + 6, 1, 1); }
    K('skin', 0, hx + 6, hyy + 8, 1, 2); // nose
    K('skin', 3, hx + 4, hyy + 11, 4, 1); K('skin', 0, hx + 5, hyy + 12, 2, 1); // smile
    K('skin', 2, hx + 2, hyy + 9, 1, 1); K('skin', 2, hx + 9, hyy + 9, 1, 1); // cheeks
    // 7. hair in front
    const hs = look.hairStyle;
    if (hs === 'short' || hs === 'long' || hs === 'bun') {
      K('hair', 1, hx, hyy, 12, 3); K('hair', 1, hx - 1, hyy + 1, 2, hs === 'long' ? 10 : 6); K('hair', 1, hx + 11, hyy + 1, 2, hs === 'long' ? 10 : 6);
      K('hair', 2, hx + 2, hyy, 4, 1); K('hair', 0, hx + 8, hyy + 2, 4, 1); K('hair', 0, hx + 11, hyy + 3, 2, 3);
      K('hair', 1, hx + 1, hyy + 3, 3, 1); K('hair', 1, hx + 6, hyy + 3, 2, 1); // fringe
    }
    if (hs === 'curly') { for (let i = 0; i < 6; i++) { K('hair', i % 2 ? 0 : 1, hx + i * 2, hyy + (i % 2), 2, 3); } K('hair', 2, hx + 2, hyy - 1, 3, 1); K('hair', 1, hx - 2, hyy + 2, 3, 8); K('hair', 0, hx + 11, hyy + 2, 3, 8); }
    if (hs === 'bald') { K('skin', 2, hx + 3, hyy, 4, 1); K('hair', 1, hx - 1, hyy + 4, 2, 4); K('hair', 0, hx + 11, hyy + 4, 2, 4); }
    // 8. hat
    if (look.hat === 'cap') {
      K('cap', 1, hx - 1, hyy - 3, 14, 5); K('cap', 1, hx + 1, hyy - 4, 10, 1); K('cap', 2, hx + 1, hyy - 3, 3, 4); K('cap', 0, hx + 10, hyy - 3, 3, 5);
      K('cap', 0, hx + 5, hyy - 4, 2, 1); // button
      K('cap', 0, hx - 2, hyy + 2, 16, 1); K('cap', 1, hx - 1, hyy + 3, 14, 1); K('cap', 3, hx, hyy + 4, 12, 1); // brim and its shadow
      K('cap', 2, hx + 4, hyy - 1, 4, 2); // badge
    } else if (look.hat === 'visor') {
      K('cap', 1, hx - 1, hyy + 1, 14, 2); K('cap', 2, hx, hyy + 1, 3, 1);
      K('cap', 0, hx - 2, hyy + 3, 16, 1); K('cap', 1, hx - 1, hyy + 4, 14, 1); K('skin', 0, hx, hyy + 5, 12, 1);
    } else if (look.hat === 'bucket') {
      K('cap', 1, hx, hyy - 3, 12, 6); K('cap', 1, hx + 2, hyy - 4, 8, 1); K('cap', 2, hx + 1, hyy - 3, 3, 5); K('cap', 0, hx + 9, hyy - 3, 3, 6);
      K('cap', 0, hx, hyy + 1, 12, 1); // band
      K('cap', 1, hx - 3, hyy + 3, 18, 1); K('cap', 1, hx - 4, hyy + 4, 20, 1); K('cap', 2, hx - 3, hyy + 3, 5, 1); K('cap', 0, hx + 11, hyy + 4, 5, 1); K('skin', 0, hx + 1, hyy + 5, 10, 1);
    } else if (look.hat === 'flat') {
      K('cap', 1, hx - 1, hyy - 2, 14, 4); K('cap', 2, hx, hyy - 2, 5, 2); K('cap', 0, hx + 9, hyy - 1, 4, 3);
      K('cap', 0, hx + 1, hyy + 2, 11, 1); K('cap', 1, hx + 1, hyy + 2, 4, 1); K('skin', 0, hx + 1, hyy + 3, 10, 1);
      for (let x = hx; x < hx + 12; x += 3) K('cap', 0, x, hyy - 1, 1, 1); // tweed flecks
    }
    void hatOn;
    tplCache.set(key, cv);
    return cv;
  }

  // swap KEY colours for a look's ramps, then add a selective outline (each edge pixel's own deep tone)
  const outCache = new Map();
  function recolor(src, look, opts) {
    look = look || cur();
    const tag = (opts && opts.tag) || '';
    const ck = tag && tag + '|' + PARTS.map(p => look[p]).join('');
    if (ck && outCache.has(ck)) return outCache.get(ck);
    const w = src.width, h = src.height, pad = 1;
    const out = document.createElement('canvas'); out.width = w + pad * 2; out.height = h + pad * 2;
    const g = out.getContext('2d');
    const sd = src.getContext('2d').getImageData(0, 0, w, h), d = sd.data;
    const lut = new Map(), deepOf = new Int32Array(w * h).fill(-1);
    for (const [k, [p, t]] of KEYMAP) lut.set(k, [hex2rgb(ramp(look[p])[t]), hex2rgb(ramp(look[p])[3])]);
    const fixDeep = hex2rgb(FIX.line);
    for (let i = 0; i < w * h; i++) {
      if (d[i * 4 + 3] < 128) continue;
      const k = d[i * 4] << 16 | d[i * 4 + 1] << 8 | d[i * 4 + 2], m = lut.get(k);
      let deep = fixDeep;
      if (m) { d[i * 4] = m[0][0]; d[i * 4 + 1] = m[0][1]; d[i * 4 + 2] = m[0][2]; deep = m[1]; }
      deepOf[i] = deep[0] << 16 | deep[1] << 8 | deep[2];
    }
    const od = g.createImageData(w + pad * 2, h + pad * 2), o = od.data;
    if (!opts || opts.outline !== false) {
      for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) {
        const inside = x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] >= 128;
        if (inside) continue;
        let best = -1;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < w && ny < h && deepOf[ny * w + nx] >= 0) { best = deepOf[ny * w + nx]; break; } }
        if (best < 0) continue;
        const j = ((y + pad) * (w + pad * 2) + x + pad) * 4;
        o[j] = best >> 16 & 255; o[j + 1] = best >> 8 & 255; o[j + 2] = best & 255; o[j + 3] = 255;
      }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; if (d[i + 3] < 128) continue;
      const j = ((y + pad) * (w + pad * 2) + x + pad) * 4; o[j] = d[i]; o[j + 1] = d[i + 1]; o[j + 2] = d[i + 2]; o[j + 3] = 255;
    }
    g.putImageData(od, 0, 0);
    if (ck) { if (outCache.size > 120) outCache.clear(); outCache.set(ck, out); }
    return out;
  }
  function portrait(look, frame) {
    frame = frame || { blink: false, bob: 0 };
    const t = template(look, frame);
    return recolor(t, look, { tag: 'p|' + [look.hairStyle, look.hat, look.build, frame.blink ? 1 : 0, frame.bob].join('|') });
  }
  // paint a portrait into a canvas element on a little tee-box scene, scaled with whole pixels
  function paint(canvas, look, now, scene) {
    const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const sc = Math.max(1, Math.floor(Math.min(W / (PW + 4), H / (PH + 4))));
    g.imageSmoothingEnabled = false;
    if (scene !== false) {
      const hz = Math.round(H * 0.62);
      g.fillStyle = '#6ec6ff'; g.fillRect(0, 0, W, hz); g.fillStyle = '#9fdcff'; g.fillRect(0, hz - 6 * sc, W, 6 * sc);
      g.fillStyle = '#2b7a3d'; g.fillRect(0, hz - 2 * sc, W, 2 * sc);
      g.fillStyle = '#5bb14a'; g.fillRect(0, hz, W, H - hz);
      g.fillStyle = '#6cc257'; for (let y = hz; y < H; y += sc * 4) g.fillRect(0, y, W, sc * 2);
    } else g.clearRect(0, 0, W, H);
    const t = now || 0, cyc = t % 4200;
    const frame = { blink: !!now && cyc > 4050, bob: now && (Math.floor(t / 700) % 2) ? 1 : 0 };
    const img = portrait(look, frame);
    const x = Math.round((W - img.width * sc) / 2), y = H - img.height * sc - Math.max(2, Math.round(H * 0.06));
    g.fillStyle = 'rgba(10,36,24,0.35)'; g.fillRect(x + 6 * sc, y + (img.height - 2) * sc, (img.width - 12) * sc, 3 * sc); // ground shadow
    g.drawImage(img, x, y, img.width * sc, img.height * sc);
  }

  // a random look built from the curated swatches, so it always works
  function random(base) {
    const pick = a => a[Math.floor(Math.random() * a.length)];
    const natural = SWATCH.hair.slice(0, 9), neutral = ['#23304f', '#d9c48f', '#f7f7f2', '#26262b', '#7a7f87', '#a8865a'];
    const shirt = pick(CLOTH);
    let trousers = Math.random() < 0.7 ? pick(neutral) : pick(CLOTH);
    if (trousers === shirt) trousers = shirt === '#f7f7f2' ? '#23304f' : '#f7f7f2';
    return clean(Object.assign({}, base, {
      skin: pick(SWATCH.skin), hair: Math.random() < 0.85 ? pick(natural) : pick(SWATCH.hair), shirt, trousers,
      cap: Math.random() < 0.5 ? pick([shirt, trousers, '#f7f7f2']) : pick(CLOTH), shoes: pick(['#f7f7f2', '#f7f7f2', '#26262b', '#6b4a2e', pick(SWATCH.shoes)]),
      hairStyle: pick(HAIRS)[0], hat: pick(HATS)[0], build: pick(BUILDS)[0],
    }));
  }

  return {
    PARTS, PART_NAMES, HATS, HAIRS, BUILDS, SWATCH, PRESETS, KEY, FIX,
    c, ramp, cur, recolor, portrait, paint, random, clean, byId,
    get sel() { return st.sel; }, get custom() { return st.custom; },
    select(id) { if (id === 'custom' ? st.custom : byId(id)) { st.sel = id; persist(); } },
    saveCustom(l) { st.custom = asCustom(l); st.sel = 'custom'; persist(); },
    setPro(v) { pro = !!v; }, get pro() { return pro; },
  };
})();
