"""Builds "FL Digits": clear 5x7 pixel digits that sit in front of Pixelify Sans.

Pixelify Sans draws 2 and 5 so that, at small sizes and devicePixelRatio 1, they read as 8 and S.
The page lists "FL Digits" first in every font stack, with unicode-range 0-9, so only the digits
come from here. Run: python3 web/tools/make-digits.py  (needs fonttools and brotli), then
python3 web/src/build.py. It rewrites the two @font-face lines between the FL-DIGITS markers in
web/src/shell.html.
"""
import base64, io, os, re
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

D = {
 '0': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
 '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
 '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
 '3': ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'],
 '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
 '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
 '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
 '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
 '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
 '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
}
NAMES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
PX, PY, LSB, ADV = 93, 92, 60, 586  # cell size and spacing matched to Pixelify Sans (1000 units/em)

def build(bold):
    extra = 34 if bold else 0  # Pixelify's 700 weight has strokes about a third wider
    fb = FontBuilder(1000, isTTF=True)
    order = ['.notdef', 'space'] + NAMES
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({0x20: 'space', **{0x30 + i: n for i, n in enumerate(NAMES)}})
    glyphs, metrics = {}, {}
    empty = TTGlyphPen(None).glyph()
    glyphs['.notdef'] = glyphs['space'] = empty
    metrics['.notdef'] = metrics['space'] = (ADV + extra, 0)
    for i, n in enumerate(NAMES):
        pen = TTGlyphPen(None)
        for r, row in enumerate(D[str(i)]):
            c = 0
            while c < 5:  # one rectangle per horizontal run, so runs don't overlap
                if row[c] != '#': c += 1; continue
                e = c
                while e < 5 and row[e] == '#': e += 1
                x0, x1 = LSB + c * PX, LSB + e * PX + extra
                y1 = (7 - r) * PY - 12; y0 = y1 - PY
                pen.moveTo((x0, y0)); pen.lineTo((x0, y1)); pen.lineTo((x1, y1)); pen.lineTo((x1, y0)); pen.closePath()
                c = e
        glyphs[n] = pen.glyph(); metrics[n] = (ADV + extra, LSB)
    fb.setupGlyf(glyphs); fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=920, descent=-280)
    fb.setupNameTable({'familyName': 'FL Digits', 'styleName': 'Bold' if bold else 'Regular'})
    fb.setupOS2(sTypoAscender=920, sTypoDescender=-280, usWinAscent=920, usWinDescent=280, usWeightClass=700 if bold else 400)
    fb.setupPost()
    fb.font.flavor = 'woff2'
    b = io.BytesIO(); fb.font.save(b)
    return base64.b64encode(b.getvalue()).decode()

rng = 'unicode-range:U+0030-0039'
css = ''.join(f'@font-face{{font-family:"FL Digits";font-weight:{w};src:url(data:font/woff2;base64,{build(bold)}) format("woff2");{rng}}}\n'
              for w, bold in (('100 500', False), ('501 900', True)))
p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'shell.html')
s = open(p).read()
s2 = re.sub(r'(/\* FL-DIGITS \*/\n).*?(/\* /FL-DIGITS \*/)', lambda m: m.group(1) + css + m.group(2), s, flags=re.S)
assert s2 != s or css in s, 'FL-DIGITS markers not found in shell.html'
open(p, 'w').write(s2)
print('FL Digits:', len(css), 'bytes of CSS')
