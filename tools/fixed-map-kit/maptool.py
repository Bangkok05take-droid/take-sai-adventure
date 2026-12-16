#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""『たけとサイの大冒険』固定マップの設計図ツール（Python 3.8 以上・Pillow だけ使う）

使い方:
  python3 maptool.py generate --theme brick --from 2 --count 11 --seed 100 --out maps
      → maps/brick/brick-02 … brick-12 を作る（同じ --seed なら毎回同じ地図）
  python3 maptool.py check  maps/brick/brick-01/layout.json     地図の決まりを確かめる（OK / NG と理由）
  python3 maptool.py render maps/brick/brick-01/layout.json     設計図の画像を作り直す
  python3 maptool.py overlay maps/brick/brick-01/layout.json background.webp
      → 完成背景にマス目と床の輪郭を重ねた確認画像（overlay.png）を作る

決まりは SPEC.md と同じ（ゲームの自動生成の決まりに合わせてある）。"""
import argparse, json, os, random, sys
from collections import deque

W, H = 32, 24          # 地図のマス数
IMG_TILE = 64          # 背景画像の1マス（px）
GAME_TILE = 32         # ゲーム内部の1マス
WALL, ROOM, CORR = '#', '.', ','
RULES = {
    'rooms': (6, 9), 'room_w': (4, 8), 'room_h': (3, 5),
    'margin_x': 2, 'margin_top': 2, 'margin_bottom': 2,   # 部屋の外の余白（上は壁の正面2マスぶん）
    'gap': 3,              # 床と床の間の壁の厚さ（縦・横とも3マス以上。通路も含む）
    'loops_min': 1,        # 輪（ぐるっと回れる道）の数
    'torch_per_room': (1, 3),
}


# ---------------------------------------------------------------- 地図の組み立て
def tiles_from(rooms, corridors):
    t = [[WALL] * W for _ in range(H)]
    for r in rooms:
        for y in range(r['y'], r['y'] + r['h']):
            for x in range(r['x'], r['x'] + r['w']):
                t[y][x] = ROOM
    for pts in corridors:
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            if x0 != x1 and y0 != y1: raise ValueError('通路は縦か横だけ: %s' % (pts,))
            for y in range(min(y0, y1), max(y0, y1) + 1):
                for x in range(min(x0, x1), max(x0, x1) + 1):
                    if t[y][x] == ROOM: raise ValueError('通路が部屋の中を通っている (%d,%d)' % (x, y))
                    t[y][x] = CORR
    return t


def zones(t):
    """背景を描く・合成するときの区分（1マス1文字）
       . 部屋の床 / , 通路の床 / F 壁の正面の下段（部屋のすぐ上） / f 壁の正面の上段（その上）
       r 縁（床のまわり1マス：壁の上面・低い縁石・手すり・崖の縁） / 空白 歩けない景色（奈落など）"""
    isf = lambda x, y: 0 <= x < W and 0 <= y < H and t[y][x] != WALL
    isr = lambda x, y: 0 <= x < W and 0 <= y < H and t[y][x] == ROOM
    out = []
    for y in range(H):
        row = ''
        for x in range(W):
            if t[y][x] != WALL: row += t[y][x]
            elif isr(x, y + 1): row += 'F'
            elif y + 2 < H and t[y + 1][x] == WALL and isr(x, y + 2): row += 'f'
            elif any(isf(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)): row += 'r'
            else: row += ' '
        out.append(row)
    return out


# ---------------------------------------------------------------- 決まりの検査
def check(m, seam=False):
    errs = []
    t = [list(r) for r in m['tiles']]
    rooms = m['rooms']
    if len(t) != H or any(len(r) != W for r in t): return ['tiles は 縦24行・横32文字']
    fl = lambda x, y: 0 <= x < W and 0 <= y < H and t[y][x] != WALL
    wall = lambda x, y: not fl(x, y)
    # 部屋
    if not (RULES['rooms'][0] <= len(rooms) <= RULES['rooms'][1]): errs.append('部屋の数 %d（6〜9）' % len(rooms))
    for r in rooms:
        i, x, y, w, h = r['id'], r['x'], r['y'], r['w'], r['h']
        if not (RULES['room_w'][0] <= w <= RULES['room_w'][1] and RULES['room_h'][0] <= h <= RULES['room_h'][1]): errs.append('部屋%dの大きさ %d×%d（横4〜8・縦3〜5）' % (i, w, h))
        if x < RULES['margin_x'] or x + w > W - RULES['margin_x'] or y < RULES['margin_top'] or y + h > H - RULES['margin_bottom']: errs.append('部屋%dが外周に近すぎる' % i)
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                if 0 <= yy < H and 0 <= xx < W and t[yy][xx] != ROOM: errs.append('部屋%dの中に部屋でないマス (%d,%d)' % (i, xx, yy))
        if seam and x < 16 <= x + w - 1: errs.append('部屋%dが画像のつなぎ目をまたぐ' % i)
    for y in range(H):
        for x in range(W):
            if t[y][x] == ROOM and not any(r['x'] <= x < r['x'] + r['w'] and r['y'] <= y < r['y'] + r['h'] for r in rooms): errs.append('rooms に無い部屋の床 (%d,%d)' % (x, y))
    # 形：通路を含む2×2の床、斜めだけで接する床（ゲームの shapeOk と同じ）
    for y in range(H - 1):
        for x in range(W - 1):
            q = [t[y][x], t[y][x + 1], t[y + 1][x], t[y + 1][x + 1]]
            if all(v != WALL for v in q) and CORR in q: errs.append('通路を含む2×2の床 (%d,%d)' % (x, y))
            if fl(x, y) and fl(x + 1, y + 1) and wall(x + 1, y) and wall(x, y + 1): errs.append('斜めだけで接する床 (%d,%d)' % (x, y))
            if fl(x + 1, y) and fl(x, y + 1) and wall(x, y) and wall(x + 1, y + 1): errs.append('斜めだけで接する床 (%d,%d)' % (x + 1, y))
    # 厚い壁（ゲームの thickOk と同じ）：床と床の間の壁は縦横とも3マス以上
    g = RULES['gap']
    for y in range(H):
        for x in range(W):
            if not wall(x, y): continue
            if fl(x, y + 1) and (fl(x, y - 1) or fl(x, y - 2)): errs.append('縦の壁が3マス未満 (%d,%d)' % (x, y))
            if fl(x - 1, y):
                n = 0
                while n < g and wall(x + n, y) and x + n < W: n += 1
                if n < g and x + n < W: errs.append('横の壁が3マス未満 (%d,%d)' % (x, y))
    # 外周は壁
    for y in range(H):
        for x in range(W):
            if (x in (0, W - 1) or y in (0, H - 1)) and t[y][x] != WALL: errs.append('外周に床 (%d,%d)' % (x, y))
    # 通路：行き止まりなし（通路のマスは上下左右に床が2つ以上）、部屋への出入口は辺の真ん中側から
    for y in range(H):
        for x in range(W):
            if t[y][x] == CORR:
                nb = sum(fl(x + dx, y + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
                if nb < 2: errs.append('行き止まりの通路 (%d,%d)' % (x, y))
                if nb == 4: errs.append('十字路 (%d,%d)' % (x, y))
    for r in rooms:   # 出入口の数（部屋の辺のすぐ外の通路のマス）
        n = sum(1 for xx in range(r['x'], r['x'] + r['w']) for yy in (r['y'] - 1, r['y'] + r['h']) if 0 <= yy < H and t[yy][xx] == CORR) + \
            sum(1 for yy in range(r['y'], r['y'] + r['h']) for xx in (r['x'] - 1, r['x'] + r['w']) if 0 <= xx < W and t[yy][xx] == CORR)
        if not (1 <= n <= 4): errs.append('部屋%dの出入口 %dか所（1〜4）' % (r['id'], n))
    if rooms:   # 片寄り：地図の左右・上下の半分に、それぞれ2部屋以上
        cx = [r['x'] + r['w'] / 2 for r in rooms]; cy = [r['y'] + r['h'] / 2 for r in rooms]
        if min(sum(c < W / 2 for c in cx), sum(c >= W / 2 for c in cx), sum(c < H / 2 for c in cy), sum(c >= H / 2 for c in cy)) < 2: errs.append('部屋が片寄っている（左右・上下の半分にそれぞれ2部屋以上）')
    # 画像のつなぎ目（2枚に分けるときだけ）：またぐのは横向きの通路だけ
    if seam:
        for y in range(H):
            a, b = t[y][15], t[y][16]
            if a == ROOM or b == ROOM: errs.append('つなぎ目に部屋 y%d' % y)
            if a == CORR and not all(t[y][x] == CORR for x in (14, 15, 16, 17)): errs.append('つなぎ目の通路が横向きでない y%d' % y)
    # つながり・輪
    cells = [(x, y) for y in range(H) for x in range(W) if fl(x, y)]
    if cells:
        seen = {cells[0]}; dq = deque([cells[0]])
        while dq:
            x, y = dq.popleft()
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                n = (x + dx, y + dy)
                if fl(*n) and n not in seen: seen.add(n); dq.append(n)
        if len(seen) != len(cells): errs.append('つながっていない床 %dマス' % (len(cells) - len(seen)))
    loops = count_loops(t, rooms)
    if loops < RULES['loops_min']: errs.append('輪（ぐるっと回れる道）が無い')
    # 松明：部屋のすぐ上の壁（F）だけ。通路の出入口のとなりには置かない。1部屋1〜3本
    z = zones(t)
    per = {r['id']: 0 for r in rooms}
    for tc in m.get('torches', []):
        x, y = tc['x'], tc['y']
        if not (0 <= x < W and 0 <= y < H) or z[y][x] != 'F': errs.append('松明が部屋のすぐ上の壁にない (%d,%d)' % (x, y)); continue
        if fl(x - 1, y) or fl(x + 1, y) or fl(x - 1, y - 1) or fl(x + 1, y - 1): errs.append('松明が通路の出入口のとなり (%d,%d)' % (x, y))
        for r in rooms:
            if r['y'] - 1 == y and r['x'] <= x < r['x'] + r['w']: per[r['id']] += 1
    for i, n in per.items():
        if not (RULES['torch_per_room'][0] <= n <= RULES['torch_per_room'][1]): errs.append('部屋%dの松明 %d本（1〜3本）' % (i, n))
    return sorted(set(errs), key=errs.index)


def count_loops(t, rooms):
    """部屋と通路の分かれ道を点、通路を線とした図の輪の数（線 − 点 ＋ 1）"""
    fl = lambda x, y: 0 <= x < W and 0 <= y < H and t[y][x] != WALL
    rid = {}
    for r in rooms:
        for y in range(r['y'], r['y'] + r['h']):
            for x in range(r['x'], r['x'] + r['w']): rid[(x, y)] = ('R', r['id'])
    for y in range(H):
        for x in range(W):
            if t[y][x] == CORR and sum(fl(x + dx, y + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))) >= 3: rid[(x, y)] = ('J', x, y)
    nodes = set(rid.values()); edges = 0; seen = set()
    for (x, y), node in list(rid.items()):
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if not (fl(nx, ny) and t[ny][nx] == CORR and (nx, ny) not in rid): continue
            if ((x, y), (nx, ny)) in seen: continue
            px, py, cx, cy = x, y, nx, ny; path = [(x, y), (cx, cy)]
            while (cx, cy) not in rid:
                nxt = [(cx + a, cy + b) for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)) if fl(cx + a, cy + b) and (cx + a, cy + b) != (px, py)]
                if not nxt: break
                px, py = cx, cy; cx, cy = nxt[0]; path.append((cx, cy))
            if (cx, cy) in rid:
                edges += 1
                seen.add((path[-1], path[-2])); seen.add((path[0], path[1]))
    return edges - len(nodes) + 1


# ---------------------------------------------------------------- 自動生成（シードで毎回同じ）
def generate(theme, seed, mid):
    rnd = random.Random('%s-%d' % (theme, seed))
    for attempt in range(4000):
        rooms = place_rooms(rnd)
        if not rooms: continue
        corrs = connect(rnd, rooms)
        if corrs is None: continue
        t = tiles_from(rooms, corrs)
        m = {'tiles': [''.join(r) for r in t], 'rooms': rooms, 'corridors': corrs}
        m['torches'] = place_torches(rnd, t, rooms)
        if not check(m):
            return finish(m, mid, theme, seed)
    raise RuntimeError('作れなかった（シードを変えてください）')


def place_rooms(rnd):
    n = rnd.randint(7, RULES['rooms'][1]); rooms = []   # 7〜9部屋をねらう（今の自動生成の平均は7.5。置けなければ6でも可）
    for _ in range(400):
        if len(rooms) == n: break
        w, h = rnd.randint(*RULES['room_w']), rnd.randint(*RULES['room_h'])
        x = rnd.randint(RULES['margin_x'], W - RULES['margin_x'] - w); y = rnd.randint(RULES['margin_top'], H - RULES['margin_bottom'] - h)
        if all(max(r['x'] - (x + w), x - (r['x'] + r['w'])) >= RULES['gap'] or max(r['y'] - (y + h), y - (r['y'] + r['h'])) >= RULES['gap'] for r in rooms):
            rooms.append({'x': x, 'y': y, 'w': w, 'h': h})
    if len(rooms) < RULES['rooms'][0]: return None
    # 片寄りを防ぐ：左右・上下の半分にそれぞれ2部屋以上
    cx = [r['x'] + r['w'] / 2 for r in rooms]; cy = [r['y'] + r['h'] / 2 for r in rooms]
    if sum(c < W / 2 for c in cx) < 2 or sum(c >= W / 2 for c in cx) < 2 or sum(c < H / 2 for c in cy) < 2 or sum(c >= H / 2 for c in cy) < 2: return None
    rooms.sort(key=lambda r: (r['y'] // 8, r['x']))
    for i, r in enumerate(rooms): r['id'] = i
    return [dict(id=r['id'], x=r['x'], y=r['y'], w=r['w'], h=r['h']) for r in rooms]


def corridor(rnd, A, B):
    """A と B の間の通路の候補（直角に1回まで曲がる。ゲームの corridorPath と同じ形）"""
    if A['x'] + A['w'] + 2 <= B['x'] or B['x'] + B['w'] + 2 <= A['x']:   # 横に並ぶ
        if B['x'] < A['x']: A, B = B, A
        ya, yb = A['y'] + rnd.randint(0, A['h'] - 1), B['y'] + rnd.randint(0, B['h'] - 1)
        sx, ex = A['x'] + A['w'], B['x'] - 1
        if ya == yb: return [[sx, ya], [ex, yb]]
        if ex - 1 < sx + 1: return None
        mx = rnd.randint(sx + 1, ex - 1)
        return [[sx, ya], [mx, ya], [mx, yb], [ex, yb]]
    if A['y'] + A['h'] + 2 <= B['y'] or B['y'] + B['h'] + 2 <= A['y']:   # 縦に並ぶ
        if B['y'] < A['y']: A, B = B, A
        xa, xb = A['x'] + rnd.randint(0, A['w'] - 1), B['x'] + rnd.randint(0, B['w'] - 1)
        sy, ey = A['y'] + A['h'], B['y'] - 1
        if xa == xb: return [[xa, sy], [xb, ey]]
        if ey - 1 < sy + 1: return None
        my = rnd.randint(sy + 1, ey - 1)
        return [[xa, sy], [xa, my], [xb, my], [xb, ey]]
    return None


def ok_partial(rooms, corrs):
    try: t = tiles_from(rooms, corrs)
    except ValueError: return False
    m = {'tiles': [''.join(r) for r in t], 'rooms': rooms, 'torches': []}
    bad = ('2×2', '斜め', '縦の壁', '横の壁', '部屋でない', 'rooms に無い')
    return not [e for e in check(m) if any(b in e for b in bad)]


def connect(rnd, rooms):
    n = len(rooms); dist = lambda a, b: abs(a['x'] + a['w'] / 2 - b['x'] - b['w'] / 2) + abs(a['y'] + a['h'] / 2 - b['y'] - b['h'] / 2)
    pairs = sorted(((dist(rooms[i], rooms[j]), i, j) for i in range(n) for j in range(i + 1, n)), key=lambda p: p[0])
    parent = list(range(n))
    def find(a):
        while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
        return a
    corrs, used, extra = [], set(), []
    for d, i, j in pairs:
        if find(i) == find(j): extra.append((d, i, j)); continue
        for _ in range(40):
            c = corridor(rnd, rooms[i], rooms[j])
            if c and ok_partial(rooms, corrs + [c]): corrs.append(c); parent[find(i)] = find(j); used.add((i, j)); break
    if len({find(i) for i in range(n)}) != 1: return None
    loops = 0; target = rnd.randint(1, 2)
    for d, i, j in extra:
        if loops >= target or d > 22: break
        for _ in range(30):
            c = corridor(rnd, rooms[i], rooms[j])
            if c and ok_partial(rooms, corrs + [c]): corrs.append(c); loops += 1; break
    return corrs if loops >= RULES['loops_min'] else None


def place_torches(rnd, t, rooms):
    z = zones(t); fl = lambda x, y: 0 <= x < W and 0 <= y < H and t[y][x] != WALL; out = []
    for r in rooms:
        y = r['y'] - 1
        cand = [x for x in range(r['x'], r['x'] + r['w']) if z[y][x] == 'F' and not (fl(x - 1, y) or fl(x + 1, y) or fl(x - 1, y - 1) or fl(x + 1, y - 1))]
        want = 2 if r['w'] >= 5 else 1
        pick = []
        for x in ([r['x'] + 1, r['x'] + r['w'] - 2] if want == 2 else [r['x'] + r['w'] // 2]):
            best = min(cand, key=lambda c: abs(c - x), default=None)
            if best is not None and best not in pick: pick.append(best)
        out += [{'x': x, 'y': y} for x in sorted(pick)]
    return out


def finish(m, mid, theme, seed):
    t = [list(r) for r in m['tiles']]
    return {'format': 'tsa-fixed-map', 'version': 1, 'id': mid, 'theme': theme, 'seed': seed,
            'w': W, 'h': H, 'imageTile': IMG_TILE, 'gameTile': GAME_TILE,
            'image': 'background.webp', 'imageSize': [W * IMG_TILE, H * IMG_TILE],
            'tiles': m['tiles'], 'zones': zones(t), 'rooms': m['rooms'], 'corridors': m['corridors'], 'torches': m['torches'],
            'loops': count_loops(t, m['rooms'])}


# ---------------------------------------------------------------- 画像
COL = {'.': (236, 230, 214), ',': (206, 196, 172), 'F': (150, 140, 128), 'f': (118, 110, 102), 'r': (72, 66, 62), ' ': (8, 8, 10)}


def render(m, out_dir):
    from PIL import Image, ImageDraw, ImageFont
    T = IMG_TILE; z = m.get('zones') or zones([list(r) for r in m['tiles']])
    im = Image.new('RGB', (W * T, H * T)); g = ImageDraw.Draw(im)
    for y in range(H):
        for x in range(W): g.rectangle((x * T, y * T, (x + 1) * T - 1, (y + 1) * T - 1), fill=COL[z[y][x]])
    for tc in m['torches']:
        cx, cy = tc['x'] * T + T // 2, tc['y'] * T + T // 2
        g.ellipse((cx - 12, cy - 12, cx + 12, cy + 12), fill=(255, 140, 30))
    for i in range(W + 1): g.line((i * T, 0, i * T, H * T), fill=(150, 150, 150))
    for j in range(H + 1): g.line((0, j * T, W * T, j * T), fill=(150, 150, 150))
    os.makedirs(out_dir, exist_ok=True)
    im.save(os.path.join(out_dir, 'blueprint.png'), optimize=True)
    try: f = ImageFont.truetype('DejaVuSans.ttf', 18)
    except Exception:
        try: f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 18)
        except Exception: f = ImageFont.load_default()
    ov = im.copy(); g = ImageDraw.Draw(ov)
    for x in range(W): g.text((x * T + 4, 2), str(x), fill=(255, 220, 120), font=f)
    for y in range(H): g.text((4, y * T + 22), str(y), fill=(255, 220, 120), font=f)
    for r in m['rooms']: g.text((r['x'] * T + 10, r['y'] * T + 26), 'R%d %dx%d' % (r['id'], r['w'], r['h']), fill=(60, 40, 20), font=f)
    ov.resize((W * 32, H * 32), Image.LANCZOS).save(os.path.join(out_dir, 'overview.png'), optimize=True)


def overlay(m, bg_path, out_path):
    from PIL import Image, ImageDraw
    T = IMG_TILE; bg = Image.open(bg_path).convert('RGBA')
    if bg.size != (W * T, H * T): print('注意：背景の大きさ %s（%d×%d のはず）' % (bg.size, W * T, H * T)); bg = bg.resize((W * T, H * T))
    lay = Image.new('RGBA', bg.size, (0, 0, 0, 0)); g = ImageDraw.Draw(lay)
    for i in range(W + 1): g.line((i * T, 0, i * T, H * T), fill=(255, 255, 255, 60))
    for j in range(H + 1): g.line((0, j * T, W * T, j * T), fill=(255, 255, 255, 60))
    t = m['tiles']
    for y in range(H):
        for x in range(W):
            if t[y][x] == WALL: continue
            for dx, dy, l in ((0, -1, (x * T, y * T, (x + 1) * T, y * T)), (0, 1, (x * T, (y + 1) * T, (x + 1) * T, (y + 1) * T)), (-1, 0, (x * T, y * T, x * T, (y + 1) * T)), (1, 0, ((x + 1) * T, y * T, (x + 1) * T, (y + 1) * T))):
                nx, ny = x + dx, y + dy
                if not (0 <= nx < W and 0 <= ny < H) or t[ny][nx] == WALL: g.line(l, fill=(0, 255, 120, 230), width=4)
    for tc in m['torches']:
        cx, cy = tc['x'] * T + T // 2, tc['y'] * T + T // 2
        g.ellipse((cx - 10, cy - 10, cx + 10, cy + 10), outline=(255, 140, 30, 255), width=4)
    Image.alpha_composite(bg, lay).convert('RGB').save(out_path)


# ---------------------------------------------------------------- 入出力
def load(path):
    with open(path, encoding='utf-8') as fp: m = json.load(fp)
    if 'tiles' not in m: m['tiles'] = [''.join(r) for r in tiles_from(m['rooms'], m['corridors'])]
    return m


def save(m, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'layout.json'), 'w', encoding='utf-8') as fp:
        json.dump(m, fp, ensure_ascii=False, indent=1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    g = sub.add_parser('generate'); g.add_argument('--theme', required=True); g.add_argument('--from', dest='start', type=int, default=1)
    g.add_argument('--count', type=int, default=12); g.add_argument('--seed', type=int, default=1); g.add_argument('--out', default='maps')
    c = sub.add_parser('check'); c.add_argument('layout'); c.add_argument('--seam', action='store_true', help='左右2枚に分けるときのつなぎ目の決まりも確かめる')
    r = sub.add_parser('render'); r.add_argument('layout')
    o = sub.add_parser('overlay'); o.add_argument('layout'); o.add_argument('background'); o.add_argument('--out', default=None)
    a = ap.parse_args()
    if a.cmd == 'generate':
        for k in range(a.start, a.start + a.count):
            mid = '%s-%02d' % (a.theme, k); m = generate(a.theme, a.seed + k, mid)
            d = os.path.join(a.out, a.theme, mid); save(m, d); render(m, d)
            print('OK', mid, '部屋%d 輪%d 松明%d' % (len(m['rooms']), m['loops'], len(m['torches'])))
    elif a.cmd == 'check':
        m = load(a.layout); errs = check(m, a.seam)
        print('OK' if not errs else 'NG'); [print('  ' + e) for e in errs]; sys.exit(1 if errs else 0)
    elif a.cmd == 'render':
        m = load(a.layout); render(m, os.path.dirname(a.layout) or '.'); print('OK')
    elif a.cmd == 'overlay':
        m = load(a.layout); out = a.out or os.path.join(os.path.dirname(a.layout) or '.', 'overlay.png'); overlay(m, a.background, out); print('OK', out)


if __name__ == '__main__':
    main()
