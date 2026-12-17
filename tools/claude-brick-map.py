# A sample of a "readability-first" brick map background (Claude's design, 2026-12-17)
#   python3 -I tools/claude-brick-map.py [layout.json] [output.png]
#   Defaults: layout = tools/fixed-map-kit/maps/brick/brick-01/layout.json
#             output = docs/claude-brick-01.png (2048×1536, 64 px per tile)
# Design rules (written for readability as a game map):
#   1. Walkable tiles are the brightest. Each tile is one slab with grout around it, so tiles can be counted.
#   2. Areas you can't walk are a dark, quiet background (night void). No decorations.
#   3. The wall above a room is a 1-tile-tall brick wall. The wall above a bridge or corridor is a low parapet,
#      so rooms and paths can be told apart at a glance.
#   4. Floor edges facing the void get a light rim and a short brick face, so the drop-off is easy to see.
#   5. No strong lighting or vignette (the game draws its own darkness). Torches are only a small glow.
import json, os, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'tools/fixed-map-kit/maps/brick/brick-01/layout.json')
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'docs/claude-brick-01.png')
L = json.load(open(src, encoding='utf-8'))
W, H, T = L['w'], L['h'], 64
tiles = L['tiles']
rnd = random.Random(20261217)


def walk(x, y):
    return 0 <= x < W and 0 <= y < H and tiles[y][x] != '#'


def kind(x, y):
    return tiles[y][x] if 0 <= x < W and 0 <= y < H else '#'


# ---- Colors
VOID = np.array([14, 16, 26])
SLAB = np.array([206, 178, 136])      # room floor
SLAB_C = np.array([192, 166, 128])    # corridor / bridge floor (slightly darker)
GROUT = np.array([112, 88, 64])
BRICK = np.array([150, 66, 44])
MORTAR = np.array([86, 46, 36])
CAP = np.array([188, 150, 112])       # top edge of a wall (cap stone)
CAP_D = np.array([120, 92, 70])

img = np.zeros((H * T, W * T, 3), dtype=np.float32)
# Background: dark void with very faint noise
noise = np.random.default_rng(7).normal(0, 3.0, (H * T // 8, W * T // 8, 1))
noise = np.kron(noise, np.ones((8, 8, 1)))
img[:] = VOID + noise


def fill(x0, y0, x1, y1, col):
    img[y0:y1, x0:x1] = col


# ---- Floor (one slab per tile)
for y in range(H):
    for x in range(W):
        if not walk(x, y):
            continue
        px, py = x * T, y * T
        base = (SLAB if tiles[y][x] == '.' else SLAB_C) + rnd.uniform(-9, 9)
        fill(px, py, px + T, py + T, GROUT)
        g = 3
        fill(px + g, py + g, px + T - g, py + T - g, base)
        # Bevel: light top-left, dark bottom-right
        fill(px + g, py + g, px + T - g, py + g + 2, base + 16)
        fill(px + g, py + g, px + g + 2, py + T - g, base + 10)
        fill(px + g, py + T - g - 2, px + T - g, py + T - g, base - 22)
        fill(px + T - g - 2, py + g, px + T - g, py + T - g, base - 16)
        # Fine texture (small scratches and spots)
        for _ in range(5):
            sx, sy = rnd.randint(px + 8, px + T - 12), rnd.randint(py + 8, py + T - 10)
            fill(sx, sy, sx + rnd.randint(2, 6), sy + 2, base - rnd.uniform(10, 22))


def brick_face(px, py, w, h, row_h=16, top=0):
    """Brick wall face at (px, py) w×h. top is a vertical offset to stagger the courses."""
    fill(px, py, px + w, py + h, MORTAR)
    yy = 0
    row = 0
    while yy < h:
        bh = min(row_h - 2, h - yy - 1)
        if bh > 0:
            off = (16 if (row + top) % 2 else 0)
            xx = -off
            while xx < w:
                x0, x1 = max(xx + 1, 0), min(xx + 31, w)
                if x1 > x0:
                    c = BRICK + rnd.uniform(-14, 10)
                    fill(px + x0, py + yy + 1, px + x1, py + yy + 1 + bh, c)
                    fill(px + x0, py + yy + 1, px + x1, py + yy + 3, c + 18)   # highlight on the top edge of each brick
                xx += 32
        yy += row_h
        row += 1


# ---- Walls: back walls, parapets, side rims, front lips
for y in range(H):
    for x in range(W):
        if walk(x, y):
            continue
        px, py = x * T, y * T
        below, above = kind(x, y + 1), kind(x, y - 1)
        if below == '.':
            # Room back wall (1 tile tall): cap stone on top, bricks below
            brick_face(px, py + 10, T, T - 10, top=x)
            fill(px, py, px + T, py + 10, CAP)
            fill(px, py + 8, px + T, py + 10, CAP_D)
        elif below == ',':
            # Corridor or bridge parapet (low wall): void above, short wall below
            brick_face(px, py + 38, T, T - 38, row_h=13, top=x)
            fill(px, py + 32, px + T, py + 40, CAP)
            fill(px, py + 38, px + T, py + 40, CAP_D)
        if above != '#':
            # Front edge of the floor (drop-off): light rim, then a short brick face that fades into the void
            fill(px, py, px + T, py + 6, CAP)
            fill(px, py + 6, px + T, py + 8, CAP_D)
            brick_face(px, py + 8, T, 26, row_h=13, top=x + 1)
            for i in range(14):   # fade from the bottom of the brick face into the void
                a = i / 14
                img[py + 20 + i, px:px + T] = img[py + 20 + i, px:px + T] * (1 - a) + VOID * a
        # Thin rims on the left and right (side edges of the floor)
        for dx, x0, x1 in ((-1, 0, 7), (1, T - 7, T)):
            if walk(x + dx, y) and below == '#' and above == '#':
                fill(px + x0, py, px + x1, py + T, CAP)
                fill(px + (x0 + 5 if dx < 0 else x0), py, px + (x0 + 7 if dx < 0 else x0 + 2), py + T, CAP_D)
            elif walk(x + dx, y):
                # Back wall or parapet: add a pillar-like rim at the left/right end
                top = 0 if below == '.' else 32 if below == ',' else 0
                fill(px + x0, py + top, px + x1, py + T, CAP_D)

# ---- Texture: fine grain on stone and brick (not in the void), plus a few cracks
rng = np.random.default_rng(11)
grain = rng.normal(0, 1, (H * T, W * T)).astype(np.float32)
blot = np.kron(rng.normal(0, 1, (H * T // 16, W * T // 16)), np.ones((16, 16))).astype(np.float32)
lit = (img.sum(axis=2) > VOID.sum() + 40)[..., None]
img += lit * (grain[..., None] * 4.0 + blot[..., None] * 5.0)
for y in range(H):
    for x in range(W):
        if walk(x, y) and rnd.random() < 0.12:
            px, py = x * T + rnd.randint(12, 30), y * T + rnd.randint(12, 30)
            for _ in range(rnd.randint(10, 22)):   # thin crack
                img[py:py + 2, px:px + 2] -= 34
                px += rnd.choice((1, 1, 2)); py += rnd.choice((0, 1, 1, -1))
                px = min(px, x * T + T - 6); py = max(min(py, y * T + T - 6), y * T + 6)

# ---- Shadows (floor just below a back wall, and beside side walls)
sh = np.zeros((H * T, W * T), dtype=np.float32)
for y in range(H):
    for x in range(W):
        if not walk(x, y):
            continue
        px, py = x * T, y * T
        if not walk(x, y - 1):
            d = 16 if tiles[y][x] == '.' else 9
            for i in range(d):
                sh[py + i, px:px + T] = np.maximum(sh[py + i, px:px + T], 0.42 * (1 - i / d))
        if not walk(x - 1, y):
            for i in range(7):
                sh[py:py + T, px + i] = np.maximum(sh[py:py + T, px + i], 0.22 * (1 - i / 7))
img *= (1 - sh[..., None])

# ---- Torches (small glow only)
glow = np.zeros((H * T, W * T), dtype=np.float32)
yy, xx = np.mgrid[0:H * T, 0:W * T]
for t in L.get('torches', []):
    cx, cy = t['x'] * T + T // 2, t['y'] * T + 30
    r2 = (xx - cx) ** 2 + (yy - cy) ** 2
    glow += np.exp(-r2 / (2 * 70.0 ** 2)) * 0.32
img = img + glow[..., None] * np.array([255, 170, 80])
img = np.clip(img, 0, 255).astype(np.uint8)
im = Image.fromarray(img, 'RGB')
d = ImageDraw.Draw(im)
for t in L.get('torches', []):
    cx, cy = t['x'] * T + T // 2, t['y'] * T + 30
    d.rectangle([cx - 3, cy + 6, cx + 3, cy + 22], fill=(52, 40, 36))                 # bracket
    d.polygon([(cx - 10, cy + 6), (cx + 10, cy + 6), (cx + 6, cy + 12), (cx - 6, cy + 12)], fill=(70, 56, 48))
    d.ellipse([cx - 7, cy - 12, cx + 7, cy + 8], fill=(255, 150, 50))                 # flame
    d.ellipse([cx - 4, cy - 6, cx + 4, cy + 6], fill=(255, 236, 160))
im.save(out)
print('OK', out, im.size)
