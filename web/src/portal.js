// ---------- game portals (CrazyGames) ----------
// Off unless asked for: build with `python3 web/src/build.py --portal crazygames` (adds the SDK
// script tag and sets FL_PORTAL), or open the page with ?portal=crazygames. Without the flag, or if
// the SDK fails to load or reports a 'disabled' environment, every call here does nothing and the
// game plays exactly as before.
const PORTAL = (() => {
  const q = new URLSearchParams(location.search).get('portal');
  const name = (window.FL_PORTAL || q || '').toLowerCase() === 'crazygames' ? 'crazygames' : '';
  let sdk = null, playing = false, want = false;
  const safe = fn => { if (sdk) try { fn(sdk); } catch (e) { console.warn('portal', e); } };
  const P = {
    name,
    // true while the player is actually playing a hole; the SDK hears about changes only
    gameplay(on) {
      want = !!on; if (!sdk || want === playing) return;
      playing = want; safe(s => playing ? s.game.gameplayStart() : s.game.gameplayStop());
    },
    happy() { safe(s => s.game.happytime()); }, // sparingly: birdie or better
  };
  if (!name) return P;
  const init = async () => {
    try {
      const C = window.CrazyGames && window.CrazyGames.SDK; if (!C) return;
      await C.init();
      if (C.environment === 'disabled') return;
      sdk = C; P.gameplay(want);
    } catch (e) { console.warn('CrazyGames SDK unavailable, playing without it', e); }
  };
  if (window.CrazyGames) init();
  else {
    const s = document.createElement('script');
    s.src = 'https://sdk.crazygames.com/crazygames-sdk-v3.js'; s.onload = init; s.onerror = () => {};
    document.head.appendChild(s);
  }
  return P;
})();
