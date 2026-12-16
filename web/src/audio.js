// Fairway Legend Daily: sound effects, chiptune menu music and course ambience.
// Everything is synthesised with Web Audio, so there are no sound files.
// This file never touches the physics: it only reacts to what the UI tells it.
const AU = (() => {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ac = null, master, sfxBus, musBus, ambBus, noiseBuf = null;
  const vol = { sfx: 0.8, music: 0.5, amb: 0.6 };
  let musicName = null, musicTimer = 0, musicStep = 0, musicNext = 0;
  let ambOn = false, ambNodes = null, birdTimer = 0, windMph = 0;

  // the context is only created from a user gesture (unlock), so browsers never block it
  let gesture = false, wantMusic = null;
  function init() {
    if (!AC || (!ac && !gesture)) return false;
    if (ac) { if (ac.state === 'suspended' && gesture) ac.resume().catch(() => {}); return true; }
    try { ac = new AC(); } catch (e) { return false; }
    master = ac.createGain(); master.gain.value = 0.9;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp); comp.connect(ac.destination);
    sfxBus = ac.createGain(); musBus = ac.createGain(); ambBus = ac.createGain();
    for (const b of [sfxBus, musBus, ambBus]) b.connect(master);
    applyVol();
    const len = ac.sampleRate * 2; noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return true;
  }
  function applyVol() {
    if (!ac) return;
    sfxBus.gain.value = vol.sfx * 0.9;
    musBus.gain.value = vol.music * 0.32;
    ambBus.gain.value = vol.amb * 0.7;
  }

  // ---------- building blocks ----------
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  function env(g, t, a, peak, d, end) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(end || 0.0001, t + a + d); }
  function tone(bus, type, f, t, a, peak, d, f2) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    env(g, t, a, peak, d); o.connect(g); g.connect(bus); o.start(t); o.stop(t + a + d + 0.05);
    return o;
  }
  function noise(bus, t, dur, peak, filt, fType, f2, q) {
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = fType || 'lowpass'; f.frequency.setValueAtTime(filt, t); if (q) f.Q.value = q;
    if (f2) f.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = ac.createGain(); env(g, t, Math.min(0.01, dur / 4), peak, dur);
    s.connect(f); f.connect(g); g.connect(bus);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }

  // ---------- sound effects ----------
  const FX = {
    blip(t) { tone(sfxBus, 'square', 880, t, 0.002, 0.08, 0.05); },
    select(t) { tone(sfxBus, 'square', 660, t, 0.002, 0.08, 0.05); tone(sfxBus, 'square', 990, t + 0.06, 0.002, 0.08, 0.08); },
    back(t) { tone(sfxBus, 'square', 660, t, 0.002, 0.07, 0.05); tone(sfxBus, 'square', 440, t + 0.06, 0.002, 0.07, 0.08); },
    start(t) { [67, 71, 74, 79].forEach((m, i) => tone(sfxBus, 'square', mtof(m + 12), t + i * 0.07, 0.003, 0.08, 0.12)); },
    tick(t) { tone(sfxBus, 'square', 1200, t, 0.001, 0.05, 0.025); },
    error(t) { tone(sfxBus, 'square', 140, t, 0.005, 0.08, 0.18); },
    whoosh(t) { noise(sfxBus, t, 0.16, 0.18, 500, 'bandpass', 3200, 1.2); },
    // o.q: strike quality 0 (perfect) .. 1 (badly mistimed); o.wood: woods ring lower
    hit(t, o) {
      const q = o && o.q || 0;
      FX.whoosh(t - 0.05 < ac.currentTime ? t : t - 0.05);
      noise(sfxBus, t, 0.04, 0.5, 3500, 'highpass');
      tone(sfxBus, 'sine', o && o.wood ? 150 : 210, t, 0.002, 0.55, 0.12, 55);
      if (q < 0.15) tone(sfxBus, 'triangle', o && o.wood ? 1500 : 2100, t, 0.002, 0.14, 0.22);
      else tone(sfxBus, 'square', 320, t, 0.002, 0.08, 0.08, 180);
    },
    putt(t) { tone(sfxBus, 'triangle', 900, t, 0.001, 0.25, 0.06, 600); noise(sfxBus, t, 0.03, 0.12, 2500, 'bandpass'); },
    land(t, o) { const k = Math.max(0.2, Math.min(1, (o && o.k) || 0.6)); noise(sfxBus, t, 0.09, 0.35 * k, 380); tone(sfxBus, 'sine', 95, t, 0.002, 0.3 * k, 0.08, 50); },
    sand(t) { noise(sfxBus, t, 0.32, 0.32, 1400, 'lowpass', 500); },
    trees(t) {
      for (let i = 0; i < 6; i++) noise(sfxBus, t + i * 0.05 + Math.random() * 0.03, 0.08, 0.12, 2800 + Math.random() * 1500, 'bandpass', null, 1.5);
      tone(sfxBus, 'square', 260, t + 0.05, 0.002, 0.06, 0.04); tone(sfxBus, 'square', 200, t + 0.17, 0.002, 0.05, 0.04);
    },
    splash(t) { noise(sfxBus, t, 0.7, 0.45, 4000, 'lowpass', 250); tone(sfxBus, 'sine', 520, t, 0.002, 0.25, 0.18, 130); },
    cup(t) {
      [0, 0.07, 0.13].forEach((d, i) => tone(sfxBus, 'triangle', 1700 - i * 200, t + d, 0.001, 0.22, 0.05));
      tone(sfxBus, 'sine', 180, t + 0.18, 0.002, 0.3, 0.12, 90);
    },
    fanfare(t, o) {
      const big = o && o.big;
      const notes = big ? [67, 71, 74, 79, 74, 79, 83] : [72, 76, 79, 84];
      notes.forEach((m, i) => { tone(sfxBus, 'square', mtof(m), t + i * 0.09, 0.003, 0.07, i === notes.length - 1 ? 0.5 : 0.1); tone(sfxBus, 'triangle', mtof(m - 12), t + i * 0.09, 0.003, 0.12, 0.12); });
    },
    // crowd: n = 0.3 polite .. 1 roar
    applause(t, o) {
      const n = (o && o.n) || 0.5, dur = 1.2 + n * 1.6, claps = Math.round(30 + n * 120);
      for (let i = 0; i < claps; i++) { const d = Math.random() * dur, fade = 1 - d / dur; noise(sfxBus, t + d, 0.025, (0.05 + Math.random() * 0.08) * fade * (0.5 + n), 1200 + Math.random() * 2400, 'bandpass', null, 2); }
      if (n > 0.6) noise(sfxBus, t, dur, 0.06 * n, 900, 'bandpass', 600, 0.6);
    },
    groan(t) {
      for (const f of [220, 277, 330]) { const o = ac.createOscillator(), g = ac.createGain(), fl = ac.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + 0.9); fl.type = 'lowpass'; fl.frequency.value = 700; env(g, t, 0.12, 0.025, 0.85); o.connect(fl); fl.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + 1.1); }
      noise(sfxBus, t, 0.9, 0.04, 600, 'bandpass', 350, 0.8);
    },
  };
  function play(kind, o, delay) {
    if (!vol.sfx || !init() || !FX[kind]) return;
    try { FX[kind](ac.currentTime + 0.005 + (delay || 0), o); } catch (e) {}
  }

  // ---------- music: an original 16-bar chiptune loop in G major ----------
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
  function scheduleStep(step, t) {
    const e = 60 / SONG.bpm / 2, bar = Math.floor(step / 8) % 16, i = step % 8;
    const m = LEAD[bar][i];
    if (m) { const L = holdLen(bar, i) * e; tone(musBus, 'square', mtof(m), t, 0.005, 0.11, L * 0.9); tone(musBus, 'square', mtof(m) * 1.004, t, 0.005, 0.04, L * 0.8); }
    const r = SONG.roots[bar], bass = [r, null, r + 12, null, r + 7, null, r + 12, r + 7][i];
    if (bass) tone(musBus, 'triangle', mtof(bass), t, 0.004, 0.42, e * 0.9);
    if (i === 2 || i === 6) for (const c of SONG.chords[bar]) tone(musBus, 'square', mtof(r + 24 + c), t, 0.003, 0.025, e * 0.7);
    noise(musBus, t, i % 2 ? 0.05 : 0.025, i % 2 ? 0.09 : 0.05, 7000, 'highpass');
    if (i === 0 || i === 4) tone(musBus, 'sine', 120, t, 0.002, 0.35, 0.09, 45);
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

  // ---------- course ambience: wind and birds ----------
  function ambience(on, mph) {
    windMph = mph || 0;
    if (on && !vol.amb) on = false;
    if (on === ambOn) { if (ambNodes) ambNodes.g.gain.setTargetAtTime(0.012 + windMph * 0.0025, ac.currentTime, 0.5); return; }
    ambOn = on;
    clearTimeout(birdTimer);
    if (ambNodes) { const n = ambNodes; ambNodes = null; try { n.g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.3); setTimeout(() => { try { n.s.stop(); } catch (e) {} }, 1200); } catch (e) {} }
    if (!on || !init()) return;
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320 + windMph * 20;
    const g = ac.createGain(); g.gain.value = 0.0001; g.gain.setTargetAtTime(0.012 + windMph * 0.0025, ac.currentTime, 0.8);
    s.connect(f); f.connect(g); g.connect(ambBus); s.start();
    ambNodes = { s, g };
    const bird = () => {
      if (!ambOn) return;
      const t = ac.currentTime + 0.05, base = 2400 + Math.random() * 1800, n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) tone(ambBus, 'sine', base * (1 + Math.random() * 0.1), t + i * 0.11, 0.01, 0.03, 0.07, base * (1.25 + Math.random() * 0.3));
      birdTimer = setTimeout(bird, 2500 + Math.random() * 6000);
    };
    birdTimer = setTimeout(bird, 1500);
  }

  function setVolumes(v) {
    Object.assign(vol, v); applyVol();
    if (!vol.music && musicName) { const w = musicName; music(null); wantMusic = w; }
    if (!vol.amb && ambOn) ambience(false);
  }
  function suspend(yes) { if (!ac) return; try { yes ? ac.suspend() : ac.resume(); } catch (e) {} }
  function unlock() { gesture = true; const fresh = !ac; const ok = init(); if (ok && fresh && wantMusic && !musicName) music(wantMusic); return ok; }
  return { unlock, play, music, ambience, setVolumes, suspend, get musicName() { return musicName; }, get ready() { return !!ac && ac.state === 'running'; } };
})();
