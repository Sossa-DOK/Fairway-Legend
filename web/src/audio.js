// Fairway Legend Daily: sound effects, music and course ambience.
// Everything is made in code with Web Audio, so there are no sound files to download.
// Short sounds (club strikes, landings, the cup, the crowd) are "baked" into 22 kHz sample buffers
// the first time they are needed, like the PCM samples a 16-bit console played. The music is a
// pulse-wave and two-operator FM chiptune played live, in the spirit of the Mega Drive's sound chip.
// This file never touches the physics: it only reacts to what the UI tells it.
const AU = (() => {
  const AC = window.AudioContext || window.webkitAudioContext;
  const SR = 22050, TAU = Math.PI * 2;
  let ac = null, master, sfxBus, musBus, ambBus, verbIn, echoIn, noiseBuf = null, P25, P12;
  const vol = { sfx: 0.8, music: 0.5, amb: 0.6 };
  const cache = new Map();
  let musicName = null, musicTimer = 0, musicStep = 0, musicNext = 0;
  let ambOn = false, ambNodes = null, birdTimer = 0, gustTimer = 0, farTimer = 0, windMph = 0, rollN = null;

  // ---------- the mixer: three buses into a gentle compressor; a little open-air reverb on effects ----------
  function graph(c) {
    ac = c;
    master = c.createGain(); master.gain.value = 0.9;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.2;
    master.connect(comp); comp.connect(c.destination);
    sfxBus = c.createGain(); musBus = c.createGain(); ambBus = c.createGain();
    for (const b of [sfxBus, musBus, ambBus]) b.connect(master);
    // reverb: a short, airy tail (a course is open, so it is mostly a slap off the trees)
    const len = Math.round(c.sampleRate * 1.1), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) { const t = i / c.sampleRate; lp += (Math.random() * 2 - 1 - lp) * (0.5 - t * 0.35); d[i] = lp * Math.exp(-t / 0.22) * (t < 0.012 ? 0 : 1); }
      for (const [t, a] of [[0.031, 0.5], [0.047, 0.35], [0.073, 0.28], [0.11, 0.18]]) d[Math.round((t + ch * 0.004) * c.sampleRate)] += a;
    }
    const conv = c.createConvolver(); conv.buffer = ir;
    verbIn = c.createGain(); const wet = c.createGain(); wet.gain.value = 0.5;
    verbIn.connect(conv); conv.connect(wet); wet.connect(sfxBus);
    // music echo: a dotted-eighth delay on the lead, darkened on every repeat
    const dl = c.createDelay(1); dl.delayTime.value = 0.341;
    const fb = c.createGain(); fb.gain.value = 0.3; const dk = c.createBiquadFilter(); dk.type = 'lowpass'; dk.frequency.value = 2400;
    echoIn = c.createGain(); const ew = c.createGain(); ew.gain.value = 0.32;
    echoIn.connect(dl); dl.connect(dk); dk.connect(fb); fb.connect(dl); dk.connect(ew); ew.connect(musBus);
    // pulse waves, the classic chip lead colours
    const pw = duty => { const n = 40, re = new Float32Array(n), im = new Float32Array(n); for (let k = 1; k < n; k++) re[k] = 2 / (k * Math.PI) * Math.sin(k * Math.PI * duty); return c.createPeriodicWave(re, im); };
    P25 = pw(0.25); P12 = pw(0.125);
    if (!noiseBuf) { noiseBuf = c.createBuffer(1, SR * 2, SR); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    applyVol();
  }
  // the context is only created from a user gesture (unlock), so browsers never block it
  let gesture = false, wantMusic = null;
  function init() {
    if (!AC || (!ac && !gesture)) return false;
    if (ac) { if (ac.state === 'suspended' && gesture) ac.resume().catch(() => {}); return true; }
    let c; try { c = new AC(); } catch (e) { return false; }
    graph(c);
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    prebake();
    return true;
  }
  function applyVol() {
    if (!ac) return;
    sfxBus.gain.value = vol.sfx * 0.9;
    musBus.gain.value = vol.music * 0.3;
    ambBus.gain.value = vol.amb * 0.8;
  }

  // ---------- baking: small DSP that writes one sound into a sample buffer, once ----------
  const rnd = (a, b) => a + Math.random() * (b - a);
  function bake(key, secs, fn) {
    let b = cache.get(key); if (b) return b;
    const d = new Float32Array(Math.ceil(secs * SR));
    fn(d);
    for (let i = 0; i < d.length; i++) { const x = d[i]; d[i] = x > 1 ? 1 : x < -1 ? -1 : x; }
    b = ac.createBuffer(1, d.length, SR); b.getChannelData(0).set(d);
    cache.set(key, b); return b;
  }
  // a biquad filter for baking (RBJ cookbook); .set(f, q) moves it
  function filt(type, f, q) {
    let b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const run = x => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
    run.set = (f, q) => {
      const w = TAU * Math.min(f, SR * 0.45) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
      if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
      else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
      else { b0 = al; b1 = 0; b2 = -al; }
      b0 /= a0; b1 /= a0; b2 /= a0; a1 = -2 * c / a0; a2 = (1 - al) / a0;
    };
    run.set(f, q || 0.707); return run;
  }
  // a ringing mode (club head, cup, branch): a decaying sine that can glide from f to f1
  function ring(d, t0, f, amp, tau, f1, gt) {
    const i0 = Math.round(t0 * SR), n = Math.min(d.length - i0, Math.ceil(tau * 6 * SR)), k = Math.exp(-1 / (tau * SR));
    let ph = 0, e = amp, ff = f;
    const gk = f1 ? Math.exp(-1 / ((gt || 0.03) * SR)) : 1;
    for (let i = 0; i < n; i++) {
      if (f1) ff = f1 + (ff - f1) * gk;
      ph += TAU * ff / SR;
      d[i0 + i] += e * Math.sin(ph) * (i < 6 ? i / 6 : 1); e *= k;
    }
  }
  // a burst of filtered noise. o: type, f, q, f1 (sweep to), att, tau (decay), grain (chance of a crackle)
  function hiss(d, t0, dur, amp, o) {
    const i0 = Math.round(t0 * SR), n = Math.min(d.length - i0, Math.round(dur * SR));
    const F = filt(o.type || 'bp', o.f, o.q || 0.707), att = Math.max(1, (o.att || 0.002) * SR), tau = (o.tau || dur / 3) * SR, q = o.q || 0.707;
    for (let i = 0; i < n; i++) {
      if (o.f1 && (i & 63) === 0) F.set(o.f * Math.pow(o.f1 / o.f, i / n), q);
      let x = Math.random() * 2 - 1; if (o.grain && Math.random() < o.grain) x *= 5;
      const e = (i < att ? i / att : Math.exp(-(i - att) / tau)) * (i > n - 48 ? (n - i) / 48 : 1);
      d[i0 + i] += amp * e * F(x);
    }
  }
  // one crowd voice: a buzzy pulse train through two vowel formants. arc bends the pitch up in the middle
  const VOW = { a: [730, 1090], e: [530, 1840], o: [570, 840], u: [300, 870], i: [390, 1990] };
  function voice(d, o) {
    const n = Math.round(o.dur * SR), i0 = Math.round(o.t * SR), L = d.length;
    const A = VOW[o.v0], B = VOW[o.v1 || o.v0], F1 = filt('bp', A[0], 5), F2 = filt('bp', A[1], 8);
    const vr = rnd(4.5, 6.5), vd = rnd(0.008, 0.02), jit = rnd(0, TAU), arc = o.arc || 0;
    let ph = Math.random();
    for (let i = 0; i < n; i++) {
      const u = i / n;
      if ((i & 63) === 0) { F1.set(A[0] + (B[0] - A[0]) * u, 5); F2.set(A[1] + (B[1] - A[1]) * u, 8); }
      const f = (o.f0 + (o.f1 - o.f0) * u) * (1 + arc * Math.sin(Math.PI * u)) * (1 + vd * Math.sin(TAU * vr * i / SR + jit));
      ph += f / SR; if (ph >= 1) ph -= 1;
      const x = 1 - 2 * ph, e = Math.min(1, u * 7) * Math.min(1, (1 - u) * 3.5);
      let j = i0 + i; if (j >= L) { if (!o.loop) break; j -= L; }
      d[j] += o.amp * e * (F1(x) + F2(x) * 0.7);
    }
  }
  // hand claps: each person claps at their own pace and pitch, thinning out as it dies away
  function claps(d, t0, dur, people, amp) {
    for (let p = 0; p < people; p++) {
      const rate = rnd(4, 6.5), loud = rnd(0.35, 1), f = rnd(900, 2600), stop = t0 + dur * rnd(0.55, 1);
      for (let t = t0 + rnd(0, 0.3); t < stop; t += rnd(0.9, 1.1) / rate) {
        const fade = 1 - (t - t0) / dur;
        hiss(d, t, 0.03, amp * loud * Math.max(0.12, fade * fade), { type: 'bp', f: f * rnd(0.92, 1.08), q: 1.6, att: 0.0008, tau: rnd(0.005, 0.011) });
      }
    }
  }

  // ---------- the baked sound set ----------
  // club families: head modes [Hz, level, ring time], the thump through the shaft, how much turf an iron takes
  const CLUB_SND = [
    { m: [[1250, 1, 0.045], [2750, 0.55, 0.032], [4450, 0.35, 0.022], [6900, 0.18, 0.014]], body: [125, 0.8, 0.035], turf: 0, click: 5200 }, // woods: a hollow crack
    { m: [[2050, 1, 0.028], [3750, 0.5, 0.02], [5900, 0.3, 0.014]], body: [175, 0.55, 0.022], turf: 0.55, click: 6500 }, // long irons
    { m: [[2300, 0.9, 0.024], [4200, 0.45, 0.017], [6600, 0.25, 0.012]], body: [195, 0.5, 0.019], turf: 0.8, click: 7000 }, // mid irons
    { m: [[2600, 0.7, 0.02], [4800, 0.35, 0.013]], body: [215, 0.45, 0.016], turf: 1, click: 7500 }, // wedges
  ];
  const family = c => c <= 1 ? 0 : c <= 3 ? 1 : c <= 5 ? 2 : 3;
  // o: c club, q how far off the strike was (0 pure .. 2), sy striking point (- under: fat/backspin, + over: thin/topped),
  //    p power %, lie tee/fair/rough/sand
  function strikeBuf(o) {
    const g = family(o.c | 0), q = o.q || 0, sy = o.sy || 0;
    const qb = q < 0.06 ? 0 : q < 0.25 ? 1 : q < 0.6 ? 2 : 3, sb = sy <= -1.5 ? -1 : sy >= 1.5 ? 1 : 0;
    const lie = o.lie || 'fair', over = (o.p || 100) > 100 ? 1 : 0, v = Math.random() < 0.5 ? 0 : 1;
    return bake(['hit', g, qb, sb, lie, over, v].join(), 0.7, d => {
      const C = CLUB_SND[g], mis = [0, 0.15, 0.5, 1][qb];
      const muff = lie === 'rough' ? 0.55 : lie === 'sand' ? 0.4 : 1; // grass or sand gets between the face and the ball
      // the crack: a very short, bright click (thin shots click harder)
      hiss(d, 0, 0.006, 1.2 * muff * (1 - 0.7 * mis) * (sb > 0 ? 1.3 : 1), { type: 'hp', f: C.click * (1 - 0.35 * mis), q: 0.8, att: 0.0003, tau: 0.0016 });
      // the head rings: clean on a pure strike, dull and off-key on a miss
      C.m.forEach(([f, a, tau], k) => {
        const det = (1 + (k % 2 ? 0.12 : -0.08) * mis) * (v ? 1.01 : 0.99) * (1 - 0.05 * mis);
        ring(d, 0, f * det, a * 0.55 * muff * (qb === 0 ? 1.2 : 1 - 0.35 * mis), tau * (sb > 0 ? 0.6 : 1) * (1 + mis * 0.8));
      });
      if (qb === 0) { ring(d, 0, 9200, 0.1, 0.01); ring(d, 0.0015, C.m[0][0] * 2.01, 0.14, 0.02); } // the sweet spot sings
      ring(d, 0, C.body[0], C.body[1] * (sb < 0 ? 1.4 : 1) * (1 + mis * 0.3), C.body[2], C.body[0] * 0.5, 0.03);
      if (qb >= 2) { ring(d, 0.002, rnd(70, 95), 0.35 * mis, 0.11); hiss(d, 0, 0.08, 0.6 * mis, { type: 'lp', f: 500, q: 1, tau: 0.025 }); } // the sting up the shaft
      if (sb > 0) { ring(d, 0.013, 3100, 0.18, 0.008); hiss(d, 0.014, 0.03, 0.2, { type: 'bp', f: 1500, q: 1.2, tau: 0.01 }); } // topped: the ball skips off the turf
      if (lie === 'sand') hiss(d, 0.004, 0.42, 0.7, { type: 'lp', f: 2600, f1: 700, q: 0.7, att: 0.006, tau: 0.11, grain: 0.03 });
      else if (lie === 'rough') hiss(d, 0.002, 0.25, 0.55, { type: 'bp', f: 3400, f1: 1600, q: 0.6, att: 0.004, tau: 0.07, grain: 0.02 });
      else if (lie !== 'tee' && C.turf) hiss(d, 0.005, 0.14, 0.42 * C.turf * (sb < 0 ? 1.6 : sb > 0 ? 0.4 : 1), { type: 'bp', f: 950, f1: 500, q: 0.9, att: 0.003, tau: 0.035, grain: 0.01 });
      if (lie === 'tee') ring(d, 0.003, 3300, 0.08, 0.006); // the tee flicks away
      hiss(d, 0.02, 0.36, over ? 0.2 : 0.1, { type: 'bp', f: 2600, f1: 500, q: 1.4, att: 0.05, tau: 0.09 }); // follow-through swish
    });
  }
  const B = {
    putt: v => bake('putt' + v, 0.25, d => {
      hiss(d, 0, 0.004, 0.45, { type: 'hp', f: 4500, q: 0.7, att: 0.0003, tau: 0.0012 });
      ring(d, 0, v ? 1210 : 1170, 0.5, 0.022); ring(d, 0, 3050, 0.2, 0.012); ring(d, 0, 5300, 0.08, 0.007);
      ring(d, 0, 330, 0.35, 0.02, 200, 0.02);
    }),
    land: s => bake('land' + s, 0.3, d => {
      if (s === 'green') { ring(d, 0, 190, 0.7, 0.022, 120, 0.02); ring(d, 0, 820, 0.1, 0.01); hiss(d, 0, 0.03, 0.3, { type: 'lp', f: 1100, q: 0.8, tau: 0.008 }); }
      else if (s === 'rough') { ring(d, 0, 95, 0.5, 0.025, 60, 0.03); hiss(d, 0, 0.2, 0.45, { type: 'bp', f: 2600, f1: 1200, q: 0.6, tau: 0.05, grain: 0.03 }); }
      else { ring(d, 0, 130, 0.8, 0.03, 70, 0.03); hiss(d, 0, 0.08, 0.45, { type: 'bp', f: 700, q: 0.8, tau: 0.02, grain: 0.01 }); }
    }),
    sand: () => bake('sand', 0.5, d => {
      ring(d, 0, 110, 0.4, 0.03, 60, 0.03);
      hiss(d, 0, 0.38, 0.75, { type: 'lp', f: 3000, f1: 800, q: 0.7, att: 0.004, tau: 0.08, grain: 0.05 });
      hiss(d, 0.03, 0.4, 0.22, { type: 'bp', f: 5000, q: 1, tau: 0.1, grain: 0.08 }); // grains trickling back
    }),
    trees: () => bake('trees', 0.75, d => {
      for (let i = 0; i < 45; i++) { const t = Math.pow(Math.random(), 1.6) * 0.6; hiss(d, t, 0.04, rnd(0.1, 0.3) * (1 - t / 0.7), { type: 'bp', f: rnd(2500, 6500), q: 1.5, att: 0.002, tau: rnd(0.006, 0.018) }); }
      ring(d, 0.03, 520, 0.45, 0.035); ring(d, 0.03, 1270, 0.25, 0.02); ring(d, 0.19, 610, 0.25, 0.03); ring(d, 0.19, 1480, 0.12, 0.02);
    }),
    splash: () => bake('splash', 1.1, d => {
      ring(d, 0, 520, 0.5, 0.06, 150, 0.04); // the plop
      hiss(d, 0.005, 0.85, 0.8, { type: 'lp', f: 6000, f1: 350, q: 0.7, att: 0.008, tau: 0.18, grain: 0.02 });
      for (let i = 0; i < 9; i++) { const f = rnd(1200, 2600); ring(d, rnd(0.12, 0.8), f, 0.12, 0.02, f * 1.7, 0.01); } // droplets
      for (let i = 0; i < 4; i++) { const f = rnd(400, 700); ring(d, rnd(0.5, 0.95), f, 0.1, 0.03, f * 2, 0.02); } // bubbles
    }),
    cup: () => bake('cup', 0.6, d => {
      const knock = (t, a) => { ring(d, t, 1850, a, 0.012); ring(d, t, 3400, a * 0.5, 0.008); hiss(d, t, 0.008, a * 0.4, { type: 'hp', f: 3000, tau: 0.002 }); };
      knock(0, 0.45); knock(0.06, 0.3); knock(0.1, 0.18); // round the rim
      ring(d, 0.15, 210, 0.75, 0.05, 150, 0.04); ring(d, 0.15, 880, 0.35, 0.03); ring(d, 0.15, 1530, 0.2, 0.02); // and down
      hiss(d, 0.15, 0.03, 0.3, { type: 'lp', f: 1500, tau: 0.01 });
      ring(d, 0.21, 240, 0.25, 0.03); ring(d, 0.25, 260, 0.12, 0.02); // it settles
    }),
    roll: () => bake('roll', 2, d => {
      let b = 0; for (let i = 0; i < d.length; i++) { b = b * 0.97 + (Math.random() * 2 - 1) * 0.12; d[i] += b * 1.6; }
      for (let i = 0; i < 260; i++) ring(d, Math.random() * 1.97, rnd(900, 2200), rnd(0.03, 0.09), 0.003); // blades of grass
    }),
    // the gallery. lvl 1 polite, 2 cheer, 3 roar with whistles; 'ooh' near miss; 'aww' groan
    crowd: (kind, v) => bake('crowd' + kind + v, 3.6, d => {
      const n = kind === 3 ? 1 : kind === 2 ? 0.75 : 0.5;
      if (kind === 1 || kind === 2 || kind === 3) claps(d, 0.05, 1.5 + n * 1.9, Math.round(12 + n * 34), 0.16);
      if (kind === 1) return;
      const people = kind === 3 ? 26 : 18;
      for (let p = 0; p < people; p++) {
        const f = Math.random() < 0.6 ? rnd(100, 150) : rnd(185, 260), t = rnd(0, 0.25), amp = rnd(0.04, 0.09);
        if (kind === 'ooh') voice(d, { t: t * 0.5, dur: rnd(0.8, 1.2), f0: f, f1: f * 0.85, arc: 0.3, v0: 'u', v1: 'o', amp: amp * 1.3 });
        else if (kind === 'aww') voice(d, { t, dur: rnd(1, 1.4), f0: f * 1.15, f1: f * 0.75, arc: 0.05, v0: 'a', v1: 'o', amp: amp * 1.3 });
        else voice(d, { t, dur: rnd(0.9, 1.6) * (0.7 + n * 0.6), f0: f * 1.2, f1: f * 0.9, arc: 0.25, v0: 'e', v1: 'a', amp });
      }
      if (kind === 3) for (let w = 0; w < 2; w++) { const t = rnd(0.2, 0.6), f = rnd(1700, 2100); ring(d, t, f, 0.09, 0.12, f * 1.45, 0.05); ring(d, t + 0.25, f * 1.4, 0.08, 0.15, f * 1.05, 0.08); }
    }),
    // a far-off gallery murmuring, as a seamless loop under the wind
    murmur: () => bake('murmur', 6, d => {
      const vs = 'aeiou';
      for (let i = 0; i < 90; i++) { const f = Math.random() < 0.6 ? rnd(95, 145) : rnd(180, 250); voice(d, { t: rnd(0, 6), dur: rnd(0.12, 0.35), f0: f, f1: f * rnd(0.85, 1.15), arc: rnd(-0.1, 0.15), v0: vs[i % 5], v1: vs[(i * 3 + 1) % 5], amp: rnd(0.03, 0.07), loop: true }); }
    }),
    far: () => bake('far', 3.2, d => claps(d, 0, 2.6, 30, 0.14)),
  };
  // bake the common sounds a few at a time once audio starts, so the first putt never stutters
  function prebake() {
    const jobs = [() => B.putt(0), () => B.land('green'), () => B.land('fair'), () => B.cup(), () => B.sand(), () => B.splash(), () => B.trees(), () => B.roll(), () => B.crowd(1, 0), () => B.crowd(2, 0), () => B.crowd('aww', 0), () => B.crowd('ooh', 0), () => B.murmur(), () => B.crowd(3, 0)];
    const next = () => { const j = jobs.shift(); if (!j) return; try { j(); } catch (e) {} setTimeout(next, 60); };
    setTimeout(next, 300);
  }

  // ---------- live building blocks ----------
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  function env(g, t, a, peak, d, end) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(end || 0.0001, t + a + d); }
  function osc(type, f, t) { const o = ac.createOscillator(); if (type === 'p25' || type === 'p12') o.setPeriodicWave(type === 'p25' ? P25 : P12); else o.type = type; o.frequency.setValueAtTime(f, t); return o; }
  function tone(bus, type, f, t, a, peak, d, f2) {
    const o = osc(type, f, t), g = ac.createGain();
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    env(g, t, a, peak, d); o.connect(g); g.connect(bus); o.start(t); o.stop(t + a + d + 0.05);
    return { o, g };
  }
  // two-operator FM: a modulator bends the carrier's pitch, its depth (index) moving from i0 to i1
  function fm(bus, f, t, dur, peak, ratio, i0, i1, it, a) {
    const c = ac.createOscillator(), m = ac.createOscillator(), mg = ac.createGain(), g = ac.createGain();
    c.frequency.value = f; m.frequency.value = f * ratio;
    mg.gain.setValueAtTime(f * i0, t); mg.gain.exponentialRampToValueAtTime(Math.max(0.01, f * i1), t + it);
    m.connect(mg); mg.connect(c.frequency); env(g, t, a || 0.004, peak, dur); c.connect(g); g.connect(bus);
    c.start(t); m.start(t); c.stop(t + dur + 0.05); m.stop(t + dur + 0.05);
    return g;
  }
  function noise(bus, t, dur, peak, filt, fType, f2, q) {
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = fType || 'lowpass'; f.frequency.setValueAtTime(filt, t); if (q) f.Q.value = q;
    if (f2) f.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = ac.createGain(); env(g, t, Math.min(0.01, dur / 4), peak, dur);
    s.connect(f); f.connect(g); g.connect(bus);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }
  // play a baked buffer. o: rate, bus, send (reverb), lp (muffle it, for far-off sounds)
  function buf(b, t, gain, o) {
    o = o || {};
    const s = ac.createBufferSource(); s.buffer = b; s.playbackRate.value = o.rate || 1;
    const g = ac.createGain(); g.gain.value = gain;
    let n = s; if (o.lp) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; s.connect(f); n = f; }
    n.connect(g); g.connect(o.bus || sfxBus);
    const send = o.send == null ? 0.12 : o.send;
    if (send) { const sg = ac.createGain(); sg.gain.value = send; g.connect(sg); sg.connect(verbIn); }
    s.start(t); return s;
  }
  // the course sounds dip while the gallery reacts
  function duck(t, secs) { const g = ambBus.gain, v = vol.amb * 0.8; g.cancelScheduledValues(t); g.setValueAtTime(v, t); g.linearRampToValueAtTime(v * 0.35, t + 0.15); g.setValueAtTime(v * 0.35, t + secs); g.linearRampToValueAtTime(v, t + secs + 1); }

  // ---------- sound effects ----------
  const FX = {
    blip(t) { tone(sfxBus, 'p25', 1320, t, 0.002, 0.11, 0.045); },
    select(t) { tone(sfxBus, 'p25', 988, t, 0.002, 0.11, 0.05); tone(sfxBus, 'p25', 1480, t + 0.055, 0.002, 0.11, 0.09); },
    back(t) { tone(sfxBus, 'p25', 988, t, 0.002, 0.1, 0.05); tone(sfxBus, 'p25', 659, t + 0.055, 0.002, 0.1, 0.08); },
    start(t) { [67, 71, 74, 79, 83].forEach((m, i) => { tone(sfxBus, 'p25', mtof(m + 12), t + i * 0.06, 0.003, 0.07, i === 4 ? 0.3 : 0.1); fm(sfxBus, mtof(m), t + i * 0.06, 0.12, 0.05, 1, 1.5, 0.2, 0.1); }); },
    // the meter clicks: n 1 = start, 2 = power set (higher, so you can hear the two apart)
    tick(t, o) { const n = (o && o.n) || 1; tone(sfxBus, 'p12', n === 2 ? 1760 : 1175, t, 0.001, 0.1, 0.035); tone(sfxBus, 'sine', n === 2 ? 3520 : 2350, t, 0.001, 0.03, 0.02); },
    error(t) { tone(sfxBus, 'p25', 156, t, 0.005, 0.11, 0.1); tone(sfxBus, 'p25', 147, t + 0.11, 0.005, 0.11, 0.16); },
    whoosh(t, o) { const k = Math.min(1.15, ((o && o.p) || 80) / 100); noise(sfxBus, t, 0.16, 0.05 + 0.09 * k, 450, 'bandpass', 2600, 1.3); },
    hit(t, o) {
      o = o || { c: 0, q: 0, p: 100, lie: 'tee' };
      const pw = Math.min(1, (o.p || 100) / 100);
      buf(strikeBuf(o), t, (0.5 + 0.5 * pw) * (o.c <= 1 ? 1 : 0.9), { rate: 1 + rnd(-0.015, 0.015) + (o.sx || 0) * 0.004, send: 0.12 });
    },
    // o.p: putter power in tenths of a percent (0..1100)
    putt(t, o) { const p = o && o.p != null ? Math.sqrt(o.p / 1000) : 0.6; buf(B.putt(Math.random() < 0.5 ? 0 : 1), t, 0.3 + 0.7 * Math.min(1, p), { rate: rnd(0.98, 1.02), send: 0.05 }); },
    // o.k: how hard it came down; o.s: green, fringe, fair, rough
    land(t, o) { const k = Math.max(0.15, Math.min(1, (o && o.k) || 0.6)), s = o && o.s === 'rough' ? 'rough' : o && (o.s === 'green' || o.s === 'fringe') ? 'green' : 'fair'; buf(B.land(s), t, k, { rate: rnd(0.95, 1.05), send: 0.08 }); },
    sand(t) { buf(B.sand(), t, 0.9, { rate: rnd(0.95, 1.05), send: 0.06 }); },
    trees(t) { buf(B.trees(), t, 0.85, { rate: rnd(0.92, 1.08), send: 0.2 }); },
    splash(t) { buf(B.splash(), t, 0.9, { rate: rnd(0.95, 1.05), send: 0.15 }); },
    cup(t) { buf(B.cup(), t, 0.95, { send: 0.08 }); },
    fanfare(t, o) {
      const big = o && o.big, notes = big ? [67, 71, 74, 79, 74, 79, 83] : [72, 76, 79, 84], last = notes.length - 1;
      notes.forEach((m, i) => {
        const d = i === last ? 0.6 : 0.1, at = t + i * 0.09;
        tone(sfxBus, 'p25', mtof(m), at, 0.003, 0.06, d);
        fm(sfxBus, mtof(m - 12), at, d + 0.05, 0.09, 1, 0.6, 2.2, 0.08, 0.01); // FM brass under the pulse
        if (i === last) { tone(sfxBus, 'p25', mtof(m - 5), at, 0.003, 0.04, d); fm(sfxBus, mtof(m - 24), at, d, 0.12, 1, 2, 0.3, 0.2); }
      });
      tone(sfxBus, 'sine', 160, t + last * 0.09, 0.002, 0.3, 0.25, 50); // timpani hit on the last note
    },
    // the gallery: n 0.4 polite, 0.8 cheer, 1 roar
    applause(t, o) { const n = (o && o.n) || 0.5, lvl = n >= 0.95 ? 3 : n >= 0.7 ? 2 : 1; buf(B.crowd(lvl, Math.random() < 0.5 ? 0 : 1), t, 0.55 + n * 0.35, { send: 0.3 }); duck(t, 2.5); },
    ooh(t) { buf(B.crowd('ooh', 0), t, 0.75, { send: 0.3, rate: rnd(0.97, 1.03) }); duck(t, 1.2); },
    groan(t) { buf(B.crowd('aww', 0), t, 0.75, { send: 0.3, rate: rnd(0.97, 1.03) }); duck(t, 1.4); },
  };
  function play(kind, o, delay) {
    if (!vol.sfx || !init() || !FX[kind]) return;
    try { FX[kind](ac.currentTime + 0.005 + (delay || 0), o); } catch (e) {}
  }
  // the ball rolling: v = how fast it is moving on screen (yards a second), s = surface. v 0 stops it
  const ROLL = { green: [650, 0.3], fringe: [800, 0.28], fair: [1200, 0.25], rough: [2200, 0.18], sand: [1600, 0.15] };
  function roll(v, s) {
    if (!ac || !vol.sfx) return;
    const t = ac.currentTime, R = ROLL[s], on = v > 0.08 && R;
    if (!rollN) {
      if (!on) return;
      try {
        const src = ac.createBufferSource(); src.buffer = B.roll(); src.loop = true;
        const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.8;
        const g = ac.createGain(); g.gain.value = 0.0001;
        src.connect(f); f.connect(g); g.connect(sfxBus); src.start(t, Math.random() * 1.5);
        rollN = { src, f, g, k: 0 };
      } catch (e) { return; }
    }
    const n = rollN, sp = Math.min(1, v / 10);
    clearTimeout(n.k);
    if (on) {
      n.g.gain.setTargetAtTime(R[1] * (0.12 + 0.88 * sp), t, 0.04);
      n.f.frequency.setTargetAtTime(R[0] * (0.6 + 0.6 * sp), t, 0.05);
      n.src.playbackRate.setTargetAtTime(0.55 + 0.75 * sp, t, 0.05);
    } else {
      n.g.gain.setTargetAtTime(0.0001, t, 0.05);
      n.k = setTimeout(() => { if (rollN === n) { try { n.src.stop(); } catch (e) {} rollN = null; } }, 500);
    }
  }

  // ---------- music: an original 16-bar chiptune loop in G major ----------
  // pulse lead with vibrato and echo, FM slap bass, FM electric-piano stabs, kick, snare and hats.
  // Every second time round, a quiet arpeggio joins in.
  const SONG = {
    bpm: 132,
    lead: [
      '67 . 71 74 - 71 74 76', '74 - 71 - 67 . 64 67', '72 - 76 - 74 72 71 69', '69 - - - 66 . 69 .',
      '67 . 71 74 - 71 74 79', '78 - 76 - 74 . 71 .', '72 - 71 69 - 67 69 72', '74 - - - . . 62 66',
      '76 - 74 72 - 76 . 79', '78 - 74 - 69 - 74 .', '74 - 71 - 66 - 71 74', '76 - - - 71 . 74 76',
      '79 - 76 - 72 - 76 79', '81 - 78 - 74 - 78 81', '79 . 74 . 71 . 67 71', '67 - - - . . . .',
    ],
    roots: [43, 40, 48, 50, 43, 40, 45, 50, 48, 50, 47, 40, 48, 50, 43, 43],
    chords: [[0, 4, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7], [0, 3, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7], [0, 3, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7]],
  };
  const LEAD = SONG.lead.map(b => b.split(' ').map(s => s === '.' ? null : s === '-' ? 0 : Number(s)));
  function holdLen(bar, i) { let n = 1; const row = LEAD[bar]; for (let j = i + 1; j < 8 && row[j] === 0; j++) n++; return n; }
  function lead(f, t, L) {
    const { o, g } = tone(musBus, 'p25', f, t, 0.006, 0.12, L * 0.9);
    if (L > 0.3) { // vibrato creeps in on held notes
      const lfo = ac.createOscillator(), lg = ac.createGain(); lfo.frequency.value = 5.8;
      lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.012, t + Math.min(0.35, L * 0.6));
      lfo.connect(lg); lg.connect(o.frequency); lfo.start(t); lfo.stop(t + L + 0.05);
    }
    const s = ac.createGain(); s.gain.value = 0.6; g.connect(s); s.connect(echoIn);
    tone(musBus, 'p12', f * 1.003, t, 0.006, 0.035, L * 0.8); // a thin chorus voice
  }
  function scheduleStep(step, t) {
    const e = 60 / SONG.bpm / 2, bar = Math.floor(step / 8) % 16, i = step % 8, pass = Math.floor(step / 128) % 2;
    const m = LEAD[bar][i];
    if (m) lead(mtof(m), t, holdLen(bar, i) * e);
    const r = SONG.roots[bar], bass = [r, null, r + 12, r, r + 7, null, r + 12, r + 7][i];
    if (bass) fm(musBus, mtof(bass), t, e * 0.85, 0.42, 1, 2.6, 0.35, 0.12, 0.003);
    if (i === 2 || i === 6) for (const c of SONG.chords[bar]) fm(musBus, mtof(r + 24 + c), t, e * 1.4, 0.05, 1, 1.4, 0.15, 0.2, 0.003);
    if (pass) { const ch = SONG.chords[bar]; for (let k = 0; k < 2; k++) tone(musBus, 'p12', mtof(r + 36 + ch[(i * 2 + k) % 3]), t + k * e / 2, 0.002, 0.028, e * 0.4); }
    // drums
    if (i === 0 || i === 4 || (i === 7 && bar % 4 === 3)) tone(musBus, 'sine', 150, t, 0.002, 0.5, 0.1, 45);
    if (i === 2 || i === 6) { noise(musBus, t, 0.12, 0.2, 1900, 'bandpass', 900, 0.9); tone(musBus, 'triangle', 200, t, 0.002, 0.14, 0.07, 140); }
    if (bar === 15 && i >= 4) { noise(musBus, t + e / 2, 0.08, 0.12, 2000, 'bandpass', 1000, 0.9); } // fill into the top
    noise(musBus, t, i % 2 ? 0.06 : 0.025, i % 2 ? 0.07 : 0.045, 7500, 'highpass');
  }
  function pump() {
    if (!musicName || !ac) return;
    const e = 60 / SONG.bpm / 2;
    if (musicNext < ac.currentTime) musicNext = ac.currentTime + 0.05;
    while (musicNext < ac.currentTime + 0.25) { scheduleStep(musicStep, musicNext); musicStep++; musicNext += e; }
  }
  function music(name) {
    wantMusic = name;
    if (name && !vol.music) name = null;
    if (name === musicName) return;
    musicName = name; clearInterval(musicTimer);
    if (!name || !init()) { musicName = null; return; }
    wantMusic = name;
    musicStep = 0; musicNext = ac.currentTime + 0.1;
    musicTimer = setInterval(pump, 60); pump();
  }

  // ---------- course ambience: gusting wind, birds, a distant gallery ----------
  function windBed(t, mph) {
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 300 + mph * 22; f.Q.value = 0.6;
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.setTargetAtTime(0.012 + mph * 0.0024, t, 0.8);
    s.connect(f); f.connect(g); g.connect(ambBus); s.start(t);
    // a strong wind whistles a little
    const wf = ac.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 850; wf.Q.value = 9;
    const wg = ac.createGain(); wg.gain.value = mph > 9 ? (mph - 9) * 0.004 : 0;
    s.connect(wf); wf.connect(wg); wg.connect(ambBus);
    const m = ac.createBufferSource(); m.buffer = B.murmur(); m.loop = true;
    const mf = ac.createBiquadFilter(); mf.type = 'lowpass'; mf.frequency.value = 900;
    const mg = ac.createGain(); mg.gain.setValueAtTime(0.0001, t); mg.gain.setTargetAtTime(0.09, t, 1.5);
    m.connect(mf); mf.connect(mg); mg.connect(ambBus); m.start(t, Math.random() * 5);
    return { s, m, g, f, wf, mg, mph };
  }
  // one gust: the wind swells and brightens, then settles back
  function gust(n, t) {
    const base = 0.012 + n.mph * 0.0024, up = rnd(1.25, 1.6 + n.mph / 12), hold = rnd(1.2, 2.8);
    n.g.gain.setTargetAtTime(base * up, t, 0.7); n.g.gain.setTargetAtTime(base, t + hold, 1.2);
    n.f.frequency.setTargetAtTime((300 + n.mph * 22) * (0.8 + up * 0.4), t, 0.8); n.f.frequency.setTargetAtTime(300 + n.mph * 22, t + hold, 1.2);
    n.wf.frequency.setTargetAtTime(rnd(750, 1100), t, 1);
  }
  // three birds: a chirpy sparrow, a two-note whistler and a fast trill
  function bird(t, kind) {
    if (kind === 0) { const b = rnd(2400, 4000), n = 2 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) tone(ambBus, 'sine', b * rnd(1, 1.1), t + i * 0.11, 0.008, 0.03, 0.06, b * rnd(1.25, 1.5)); }
    else if (kind === 1) { const b = rnd(2600, 3200); tone(ambBus, 'sine', b, t, 0.02, 0.035, 0.22, b * 0.97); tone(ambBus, 'sine', b * 0.8, t + 0.3, 0.02, 0.03, 0.3, b * 0.78); }
    else { const b = rnd(3800, 4800); for (let i = 0; i < 12; i++) tone(ambBus, 'sine', b * (i % 2 ? 1.08 : 1), t + i * 0.045, 0.004, 0.018 * (1 - i / 14), 0.03); }
  }
  function ambience(on, mph) {
    windMph = mph || 0;
    if (on && !vol.amb) on = false;
    if (on === ambOn) { if (ambNodes && ambNodes.mph !== windMph) { ambNodes.mph = windMph; ambNodes.g.gain.setTargetAtTime(0.012 + windMph * 0.0024, ac.currentTime, 0.5); } return; }
    ambOn = on;
    clearTimeout(birdTimer); clearTimeout(gustTimer); clearTimeout(farTimer);
    if (ambNodes) { const n = ambNodes; ambNodes = null; try { n.g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.3); n.mg.gain.setTargetAtTime(0.0001, ac.currentTime, 0.3); setTimeout(() => { try { n.s.stop(); n.m.stop(); } catch (e) {} }, 1500); } catch (e) {} }
    if (!on || !init()) return;
    try { ambNodes = windBed(ac.currentTime, windMph); } catch (e) { ambNodes = null; return; }
    const g = () => { if (!ambOn || !ambNodes) return; gust(ambNodes, ac.currentTime); gustTimer = setTimeout(g, rnd(3500, 8000)); };
    gustTimer = setTimeout(g, 2000);
    const bd = () => { if (!ambOn) return; bird(ac.currentTime + 0.05, Math.floor(Math.random() * 3)); birdTimer = setTimeout(bd, rnd(2500, 8000 + windMph * 400)); };
    birdTimer = setTimeout(bd, 1500);
    const far = () => { if (!ambOn) return; buf(B.far(), ac.currentTime + 0.05, rnd(0.12, 0.22), { bus: ambBus, lp: 1400, send: 0, rate: rnd(0.9, 1.05) }); farTimer = setTimeout(far, rnd(25000, 55000)); };
    farTimer = setTimeout(far, rnd(8000, 20000));
  }

  function setVolumes(v) {
    Object.assign(vol, v); applyVol();
    if (!vol.music && musicName) { const w = musicName; music(null); wantMusic = w; }
    if (!vol.amb && ambOn) ambience(false);
    if (!vol.sfx) roll(0);
  }
  function suspend(yes) { if (!ac) return; try { yes ? ac.suspend() : ac.resume(); } catch (e) {} }
  function unlock() { gesture = true; const fresh = !ac; const ok = init(); if (ok && fresh && wantMusic && !musicName) music(wantMusic); return ok; }
  // Render sounds offline into a buffer (used by tools/record-audio.js to make the demo clips).
  // fn(api, ctx) schedules sounds; the live mixer is put back as soon as it returns.
  function render(secs, fn) {
    const keep = [ac, master, sfxBus, musBus, ambBus, verbIn, echoIn, P25, P12];
    const off = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, Math.ceil(secs * 44100), 44100);
    graph(off);
    try { fn({ FX, scheduleStep, step: 60 / SONG.bpm / 2, windBed, gust, bird, buf, B, ambBus, sfxBus }, off); }
    finally { [ac, master, sfxBus, musBus, ambBus, verbIn, echoIn, P25, P12] = keep; }
    return off.startRendering();
  }
  return { unlock, play, roll, music, ambience, setVolumes, suspend, render, get musicName() { return musicName; }, get ready() { return !!ac && ac.state === 'running'; } };
})();
