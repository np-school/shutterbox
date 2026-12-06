#!/usr/bin/env python3
"""สร้างไอคอนแอป/favicon ของ Shutterbox (ตัว "ช" + มุมกรอบครอปสีส้ม)

ใช้:  python make_icons.py path/to/Kanit-SemiBold.ttf
ต้องมี:  pip install pillow fonttools
ผลลัพธ์อยู่ในโฟลเดอร์ icons/ ข้างไฟล์นี้
"""
import os
import sys

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

FONT = sys.argv[1] if len(sys.argv) > 1 else "Kanit-SemiBold.ttf"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icons")
os.makedirs(OUT, exist_ok=True)

BG, ACC, FG = "#16161a", "#ff4d2e", "#ffffff"
CH = "\u0e0a"  # ช
# ค่าในหน่วย 512: (ระยะเข้าจากขอบ, ความยาวมุม, ความหนาเส้น, สัดส่วนความสูงตัวอักษร)
GEOM = {"app": (46, 86, 24, 0.46), "maskable": (104, 64, 18, 0.34), "fav": (30, 120, 48, 0.58)}
RADIUS = 112


def corners(i, l):
    a, b = i, 512 - i
    return (f"M{a} {a + l}V{a}H{a + l}M{b - l} {a}H{b}V{a + l}"
            f"M{b} {b - l}V{b}H{b - l}M{a + l} {b}H{a}V{b - l}")


def glyph_path(ratio):
    tt = TTFont(FONT)
    gs = tt.getGlyphSet()
    g = gs[tt.getBestCmap()[ord(CH)]]
    bp = BoundsPen(gs)
    g.draw(bp)
    x0, y0, x1, y1 = bp.bounds
    s = 512 * ratio / (y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    pen = SVGPathPen(gs)
    g.draw(TransformPen(pen, (s, 0, 0, -s, 256 - cx * s, 256 + cy * s)))
    return pen.getCommands()


def svg(kind, rounded):
    i, l, w, r = GEOM[kind]
    rx = RADIUS if rounded else 0
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
            f'<rect width="512" height="512" rx="{rx}" fill="{BG}"/>'
            f'<path d="{glyph_path(r)}" fill="{FG}"/>'
            f'<path d="{corners(i, l)}" fill="none" stroke="{ACC}" stroke-width="{w}" '
            f'stroke-linecap="round" stroke-linejoin="round"/></svg>')


def png(kind, size, rounded):
    k = 4
    S = size * k
    u = S / 512
    i, l, w, r = GEOM[kind]
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if rounded:
        d.rounded_rectangle((0, 0, S - 1, S - 1), radius=RADIUS * u, fill=BG)
    else:
        d.rectangle((0, 0, S, S), fill=BG)
    f0 = ImageFont.truetype(FONT, 1000)
    bb = f0.getbbox(CH)
    f = ImageFont.truetype(FONT, int(1000 * (512 * r * u) / (bb[3] - bb[1])))
    bb = f.getbbox(CH)
    d.text((S / 2 - (bb[0] + bb[2]) / 2, S / 2 - (bb[1] + bb[3]) / 2), CH, font=f, fill=FG)
    a, b, wu = i * u, (512 - i) * u, w * u
    for pts in (
        [(a, a + l * u), (a, a), (a + l * u, a)],
        [(b - l * u, a), (b, a), (b, a + l * u)],
        [(b, b - l * u), (b, b), (b - l * u, b)],
        [(a + l * u, b), (a, b), (a, b - l * u)],
    ):
        d.line(pts, fill=ACC, width=int(wu), joint="curve")
        for px, py in (pts[0], pts[2]):
            d.ellipse((px - wu / 2, py - wu / 2, px + wu / 2, py + wu / 2), fill=ACC)
    return im.resize((size, size), Image.LANCZOS)


def write(name, text):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as fh:
        fh.write(text)


write("icon.svg", svg("app", True))
write("icon-square.svg", svg("app", False))
write("favicon.svg", svg("fav", True))
png("app", 180, False).save(os.path.join(OUT, "apple-touch-icon.png"))
png("app", 192, True).save(os.path.join(OUT, "icon-192.png"))
png("app", 512, True).save(os.path.join(OUT, "icon-512.png"))
png("maskable", 512, False).save(os.path.join(OUT, "icon-maskable-512.png"))
png("fav", 32, True).save(os.path.join(OUT, "favicon-32.png"))
png("fav", 256, True).save(os.path.join(OUT, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
print("เสร็จแล้ว →", OUT, "| ฟอนต์:", FONT)
