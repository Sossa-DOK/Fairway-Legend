'use strict';
// Display names: 1 to 12 letters or digits (the same rule as the game's challenge codes), with a
// small word filter. It catches the obvious; NAME_BLOCKLIST adds more words without a code change.
const NAME_RE = /^[A-Za-z0-9]{1,12}$/;
// Stems, matched anywhere in the name after look-alike digits are mapped to letters.
const STEMS = ['fuck', 'fuk', 'shit', 'cunt', 'nigg', 'nigga', 'fagg', 'bitch', 'whore', 'slut', 'rape', 'nazi', 'hitler',
  'penis', 'vagina', 'cock', 'pussy', 'twat', 'wank', 'retard', 'kike', 'porn', 'dildo', 'jizz', 'tits', 'boob', 'anus', 'semen'];
// Exact names nobody should be able to take.
const RESERVED = ['admin', 'administrator', 'moderator', 'mod', 'staff', 'support', 'official', 'fairway', 'fairwaylegend', 'system', 'deleted', 'root'];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g' };

function makeNameCheck(extra = []) {
  const stems = STEMS.concat(extra.map(w => w.toLowerCase()).filter(Boolean));
  return function check(v) {
    if (typeof v !== 'string' || !NAME_RE.test(v)) return 'Names are 1 to 12 letters or digits';
    const low = v.toLowerCase(), flat = low.replace(/[0-9]/g, d => LEET[d] || d);
    if (RESERVED.includes(low)) return 'That name is reserved';
    if (stems.some(w => low.includes(w) || flat.includes(w))) return 'Please pick another name';
    return null;
  };
}
module.exports = { makeNameCheck, NAME_RE };
