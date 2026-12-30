"""Adds letters with their bar or tilde to the font of the formulas, as one glyph each.

Browsers disagree on how high an accent goes, so it is settled here. Needs fonttools and brotli.
The old file can be one this has been run on before. Give the new one a new name, or browsers may keep the old.
    python3 scripts/math-font.py public/fonts/OLD.woff2 public/fonts/NEW.woff2
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

# Private code points, as in ACCENTED in src/vr/quanta.js. A bar has a middle; a tilde goes from
# one end of the letter's top to the other, drawn from the font's own wide tildes. In thousandths of the size.
BAR, TILDE, TALL = 45, 80, 130  # gap below a bar, below a tilde, and how tall a tilde is
MADE = [(0xE000, 'u1D44F', 330), (0xE001, 'u1D461', 250), (0xE002, 'u1D45E', 320), (0xE003, 'u1D453', 440), (0xE004, 'u1D708', 290),
        (0xE005, 'u1D44A', (68, 1010, 1)), (0xE006, 'u1D43B', (112, 805, 0))]  # the last number: which of the wide tildes

font = TTFont(sys.argv[1])
glyphs = font.getGlyphSet()


def bounds(name):
    pen = BoundsPen(glyphs)
    glyphs[name].draw(pen)
    return pen.bounds


variants = font['MATH'].table.MathVariants
wide = variants.HorizGlyphConstruction[variants.HorizGlyphCoverage.glyphs.index('tildecomb')].MathGlyphVariantRecord
for code, letter, place in MADE:
    top = bounds(letter)[3]
    pen = TTGlyphPen(glyphs)
    pen.addComponent(letter, (1, 0, 0, 1, 0, 0))
    if isinstance(place, int):
        left, low, right, _ = bounds('macron')
        pen.addComponent('macron', (1, 0, 0, 1, round(place - (left + right) / 2), round(top + BAR - low)))
    else:
        accent = wide[1 + place[2]].VariantGlyph
        left, low, right, high = bounds(accent)
        x, y = (place[1] - place[0]) / (right - left), TALL / (high - low)
        pen.addComponent(accent, (x, 0, 0, y, round(place[0] - left * x), round(top + TILDE - low * y)))
    name = f'uni{code:04X}'
    font.setGlyphOrder([*font.getGlyphOrder(), name]) if name not in font.getGlyphOrder() else None
    font['glyf'][name] = pen.glyph()
    font['hmtx'][name] = font['hmtx'][letter]
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap[code] = name
font.flavor = 'woff2'
font.save(sys.argv[2])
