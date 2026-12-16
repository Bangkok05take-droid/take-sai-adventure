# 固定マップの設計図を作る（ChatGPT に渡す絵の下書き）：python3 -I tools/make-map-blueprint.py
#  地図は横32×縦24マス。左の絵（x 0〜15）と右の絵（x 16〜31）の2枚、どちらも 1024×1536（1マス64ピクセル）
#  決まり（今の自動生成と同じ）：部屋は四角（横4〜8・縦3〜5）、通路は幅1マス、部屋どうしの間の壁は3マス以上、
#  通路を含む2×2の床なし、斜めだけで接する床なし。部屋の上には壁の正面のために壁を2マス以上。部屋はつなぎ目（x15|16）をまたがない。
#  つなぎ目をまたぐのは横向きの通路（橋）だけ
#  出力：docs/maps/<名前>/ に layout.json（地図のデータ）、blueprint-left.png・blueprint-right.png（ChatGPT 用）、overview.png（人が見る用・座標つき）
import json, os, sys
from collections import deque
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
W, H, T, SEAM = 32, 24, 64, 16
WALL, FLOOR, CORR = 0, 1, 2

MAPS = {
  'brick-01': {
    'theme': 'brick',
    'rooms': [  # id, x, y, w, h
      (0, 2, 2, 7, 4), (1, 20, 3, 8, 4), (2, 2, 10, 5, 4), (3, 24, 10, 6, 4),
      (4, 10, 9, 4, 4), (5, 2, 18, 8, 4), (6, 18, 17, 5, 5), (7, 26, 18, 4, 3)],
    'corridors': [  # 折れ線の点（両端は部屋のすぐ外のマス）
      [(9, 4), (19, 4)],                       # 部屋0→1（つなぎ目をまたぐ橋）
      [(5, 6), (5, 9)],                        # 0→2
      [(7, 11), (9, 11)],                      # 2→4
      [(14, 11), (23, 11)],                    # 4→3（橋）
      [(26, 7), (26, 9)],                      # 1→3
      [(4, 14), (4, 17)],                      # 2→5
      [(10, 20), (17, 20)],                    # 5→6（橋）
      [(23, 19), (25, 19)],                    # 6→7
      [(28, 14), (28, 17)],                    # 3→7
      [(12, 13), (12, 17), (17, 17)],          # 4→6（橋）
    ],
    'torches': [(3, 1), (7, 1), (21, 2), (26, 2), (3, 9), (6, 9), (25, 9), (28, 9), (10, 8), (13, 8),
                (3, 17), (8, 17), (19, 16), (22, 16), (27, 17), (29, 17)],
  },
}


def build(d):
    t = [[WALL] * W for _ in range(H)]
    for (_, x, y, w, h) in d['rooms']:
        for yy in range(y, y + h):
            for xx in range(x, x + w): t[yy][xx] = FLOOR
    for pts in d['corridors']:
        for (a, b) in zip(pts, pts[1:]):
            (x0, y0), (x1, y1) = a, b
            assert x0 == x1 or y0 == y1, '通路は縦横だけ'
            for yy in range(min(y0, y1), max(y0, y1) + 1):
                for xx in range(min(x0, x1), max(x0, x1) + 1):
                    assert t[yy][xx] != FLOOR, f'通路が部屋に入っている {xx},{yy}'
                    t[yy][xx] = CORR
    return t


def check(d, t):
    errs = []
    rooms = d['rooms']
    fl = lambda x, y: 0 <= x < W and 0 <= y < H and t[y][x] != WALL
    for y in range(H):
        for x in range(W):
            if (x in (0, W - 1) or y in (0, H - 1)) and t[y][x] != WALL: errs.append(f'端に床 {x},{y}')
    for y in range(H - 1):
        for x in range(W - 1):
            q = [t[y][x], t[y][x + 1], t[y + 1][x], t[y + 1][x + 1]]
            if all(v != WALL for v in q) and CORR in q: errs.append(f'通路を含む2×2の床 {x},{y}')
            if fl(x, y) and fl(x + 1, y + 1) and not fl(x + 1, y) and not fl(x, y + 1): errs.append(f'斜めだけで接する {x},{y}')
            if fl(x + 1, y) and fl(x, y + 1) and not fl(x, y) and not fl(x + 1, y + 1): errs.append(f'斜めだけで接する {x + 1},{y}')
    for (i, x, y, w, h) in rooms:
        if not (4 <= w <= 8 and 3 <= h <= 5): errs.append(f'部屋{i}の大きさ {w}×{h}')
        if x < SEAM <= x + w - 1: errs.append(f'部屋{i}がつなぎ目をまたぐ')
        for yy in (y - 1, y - 2):   # 部屋の上に壁2マス（通路の入口は除く）
            for xx in range(x, x + w):
                if yy < 0 or (t[yy][xx] == FLOOR): errs.append(f'部屋{i}の上の壁が足りない {xx},{yy}')
        for (j, x2, y2, w2, h2) in rooms:
            if j <= i: continue
            gx = max(x2 - (x + w), x - (x2 + w2)); gy = max(y2 - (y + h), y - (y2 + h2))
            if gx < 3 and gy < 3: errs.append(f'部屋{i}と{j}の間の壁が3マス未満')
    for y in range(H):   # つなぎ目：またぐのは横向きの通路だけ
        a, b = t[y][SEAM - 1], t[y][SEAM]
        if (a != WALL) != (b != WALL): errs.append(f'つなぎ目で床が切れる y{y}')
        if a == FLOOR or b == FLOOR: errs.append(f'つなぎ目に部屋 y{y}')
        if a == CORR and (fl(SEAM - 1, y - 1) or fl(SEAM - 1, y + 1) or fl(SEAM, y - 1) or fl(SEAM, y + 1)): errs.append(f'つなぎ目の通路が横向きでない y{y}')
    start = next((x, y) for y in range(H) for x in range(W) if t[y][x] != WALL)
    seen = {start}; dq = deque([start])
    while dq:
        x, y = dq.popleft()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (x + dx, y + dy)
            if fl(*n) and n not in seen: seen.add(n); dq.append(n)
    total = sum(1 for y in range(H) for x in range(W) if t[y][x] != WALL)
    if len(seen) != total: errs.append(f'つながっていない床 {total - len(seen)}')
    for (x, y) in d['torches']:
        if t[y][x] != WALL or not fl(x, y + 1) and not fl(x, y + 2): errs.append(f'松明が床のすぐ上の壁にない {x},{y}')
    return errs


# 色（設計図の約束：ChatGPT への指示書と同じ）
C_ROOM, C_CORR = (236, 230, 214), (206, 196, 172)
C_FRONT, C_WALL, C_VOID = (128, 120, 112), (78, 72, 68), (8, 8, 10)
C_TORCH, C_GRID = (255, 140, 30), (150, 150, 150)


def kind(t, x, y):
    if t[y][x] == FLOOR: return 'room'
    if t[y][x] == CORR: return 'corr'
    fl = lambda xx, yy: 0 <= xx < W and 0 <= yy < H and t[yy][xx] != WALL
    room = lambda xx, yy: 0 <= xx < W and 0 <= yy < H and t[yy][xx] == FLOOR
    if room(x, y + 1) or (room(x, y + 2) and t[y + 1][x] == WALL): return 'front'   # 部屋のすぐ上の2マス＝壁の正面（通路の上は低い縁だけ）
    if any(fl(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)): return 'wall'   # 床のまわり1マス＝壁の上面・縁
    return 'void'


def draw(t, d, x0, x1, labels):
    im = Image.new('RGB', ((x1 - x0) * T, H * T), C_VOID)
    g = ImageDraw.Draw(im)
    col = {'room': C_ROOM, 'corr': C_CORR, 'front': C_FRONT, 'wall': C_WALL, 'void': C_VOID}
    for y in range(H):
        for x in range(x0, x1):
            g.rectangle(((x - x0) * T, y * T, (x - x0 + 1) * T - 1, (y + 1) * T - 1), fill=col[kind(t, x, y)])
    for (x, y) in d['torches']:
        if x0 <= x < x1:
            cx, cy = (x - x0) * T + T // 2, y * T + T // 2
            g.ellipse((cx - 12, cy - 12, cx + 12, cy + 12), fill=C_TORCH)
    for i in range(x1 - x0 + 1): g.line((i * T, 0, i * T, H * T), fill=C_GRID, width=1)
    for j in range(H + 1): g.line((0, j * T, (x1 - x0) * T, j * T), fill=C_GRID, width=1)
    if labels:
        try: f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 18)
        except Exception: f = ImageFont.load_default()
        for x in range(x0, x1): g.text(((x - x0) * T + 4, 2), str(x), fill=(255, 220, 120), font=f)
        for y in range(H): g.text((4, y * T + 4), str(y), fill=(255, 220, 120), font=f)
        for (i, x, y, w, h) in d['rooms']:
            if x0 <= x < x1: g.text(((x - x0) * T + 10, y * T + 26), f'部屋{i}' if False else f'R{i} {w}x{h}', fill=(60, 40, 20), font=f)
        if x0 == 0 and x1 == W: g.line((SEAM * T, 0, SEAM * T, H * T), fill=(255, 60, 60), width=4)
    return im


def main(name):
    d = MAPS[name]; t = build(d); errs = check(d, t)
    if errs: print('NG', *errs, sep='\n  '); sys.exit(1)
    out = os.path.join(ROOT, 'docs/maps', name); os.makedirs(out, exist_ok=True)
    draw(t, d, 0, SEAM, False).save(os.path.join(out, 'blueprint-left.png'), optimize=True)
    draw(t, d, SEAM, W, False).save(os.path.join(out, 'blueprint-right.png'), optimize=True)
    ov = draw(t, d, 0, W, True); ov.resize((W * 32, H * 32), Image.LANCZOS).save(os.path.join(out, 'overview.png'), optimize=True)
    data = {'name': name, 'theme': d['theme'], 'w': W, 'h': H, 'tile': T, 'seam': SEAM,
            'tiles': [''.join('.#c'[0] if False else {WALL: '#', FLOOR: '.', CORR: ','}[v] for v in row) for row in t],
            'rooms': [{'id': i, 'x': x, 'y': y, 'w': w, 'h': h} for (i, x, y, w, h) in d['rooms']],
            'torches': [{'x': x, 'y': y} for (x, y) in d['torches']],
            'images': ['left.webp', 'right.webp']}
    with open(os.path.join(out, 'layout.json'), 'w') as fp: json.dump(data, fp, ensure_ascii=False, indent=1)
    nf = sum(r.count('.') for r in data['tiles']); nc = sum(r.count(',') for r in data['tiles'])
    print('OK', name, f'部屋{len(d["rooms"])} 部屋の床{nf} 通路{nc} 松明{len(d["torches"])}')


main(sys.argv[1] if len(sys.argv) > 1 else 'brick-01')
