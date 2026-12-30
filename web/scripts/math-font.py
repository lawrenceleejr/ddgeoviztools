"""Adds letters with their bar or tilde to the font of the formulas, as one glyph each.

Browsers disagree on how high an accent goes, so it is settled here. Needs fonttools and brotli.
The old file can be one this has been run on before. Give the new one a new name, or browsers may keep the old.
    python3 scripts/math-font.py public/fonts/OLD.woff2 public/fonts/NEW.woff2
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

# Between the letter and what is over it, in thousandths of the size. For a tilde it is what LaTeX leaves
# in its own font: the bottom of the tilde in cmr10 is at 572 and is made for letters 431 high.
GAP = {'macron': 45, 'tilde': 572 - 431}
# Private code points, as in ACCENTED in src/vr/quanta.js, and where the middle of the accent goes.
MADE = [(0xE000, 'u1D44F', 'macron', 330), (0xE001, 'u1D461', 'macron', 250), (0xE002, 'u1D45E', 'macron', 320),
        (0xE003, 'u1D453', 'macron', 440), (0xE004, 'u1D708', 'macron', 290), (0xE005, 'u1D44A', 'tilde', 550), (0xE006, 'u1D43B', 'tilde', 470)]

font = TTFont(sys.argv[1])
glyphs = font.getGlyphSet()


def bounds(name):
    pen = BoundsPen(glyphs)
    glyphs[name].draw(pen)
    return pen.bounds


for code, letter, accent, middle in MADE:
    (_, _, _, top), (left, low, right, _) = bounds(letter), bounds(accent)
    pen = TTGlyphPen(glyphs)
    pen.addComponent(letter, (1, 0, 0, 1, 0, 0))
    pen.addComponent(accent, (1, 0, 0, 1, round(middle - (left + right) / 2), round(top + GAP[accent] - low)))
    name = f'uni{code:04X}'
    font.setGlyphOrder([*font.getGlyphOrder(), name]) if name not in font.getGlyphOrder() else None
    font['glyf'][name] = pen.glyph()
    font['hmtx'][name] = font['hmtx'][letter]
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap[code] = name
font.flavor = 'woff2'
font.save(sys.argv[2])
