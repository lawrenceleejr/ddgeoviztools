"""Adds letters with their bar or tilde to the font of the formulas, as one glyph each.

Browsers disagree on how high an accent goes, so it is settled here. Needs fonttools and brotli.
    python3 scripts/math-font.py public/fonts/stix-two-math-maia.woff2 public/fonts/stix-two-math-maia-2.woff2
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

GAP = 45  # between the letter and what is over it, in thousandths of the size
# Private code points, as in ACCENTED in src/vr/quanta.js, and where the middle of the accent goes.
MADE = [(0xE000, 'u1D44F', 'macron', 330), (0xE001, 'u1D461', 'macron', 250), (0xE002, 'u1D45E', 'macron', 320),
        (0xE003, 'u1D453', 'macron', 440), (0xE004, 'u1D708', 'macron', 290), (0xE005, 'u1D44A', 'tilde', 550), (0xE006, 'u1D43B', 'tilde', 450)]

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
    pen.addComponent(accent, (1, 0, 0, 1, round(middle - (left + right) / 2), round(top + GAP - low)))
    name = f'uni{code:04X}'
    font.setGlyphOrder([*font.getGlyphOrder(), name]) if name not in font.getGlyphOrder() else None
    font['glyf'][name] = pen.glyph()
    font['hmtx'][name] = font['hmtx'][letter]
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap[code] = name
font.flavor = 'woff2'
font.save(sys.argv[2])
