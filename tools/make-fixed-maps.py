# 固定マップ（ChatGPT 制作の完成背景＋地図データ）をゲームのデータにする：python3 -I tools/make-fixed-maps.py
#  入力：assets/maps/<地域>/<地図ID>/layout.json（tools/fixed-map-kit の形式。maptool.py check が OK のもの）、background.webp、torch-anchors.json（あれば）
#  出力：js/fixedmaps.js（D.FIXED_MAPS）。どの階で使うかは js/fixedmaps.js の下の D.FIXED_MAP_FLOORS（手で書く所は残す）
import glob, json, os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
maps = {}
for p in sorted(glob.glob(os.path.join(ROOT, 'assets/maps/*/*/layout.json'))):
    d = json.load(open(p, encoding='utf-8')); base = os.path.relpath(os.path.dirname(p), ROOT).replace(os.sep, '/')
    assert d.get('format') == 'tsa-fixed-map' and d['w'] * d['imageTile'] == d['imageSize'][0], p
    m = {'theme': d['theme'], 'w': d['w'], 'h': d['h'], 'tiles': d['tiles'], 'rooms': d['rooms'],
         'image': base + '/' + d.get('image', 'background.webp'), 'imageSize': d['imageSize']}
    ta = os.path.join(os.path.dirname(p), 'torch-anchors.json')
    if os.path.exists(ta): m['flames'] = json.load(open(ta))['flameCentersPx']   # 背景に描かれた炎の中心（画像px）
    maps[d['id']] = m
out = os.path.join(ROOT, 'js/fixedmaps.js')
keep = ''
if os.path.exists(out):
    s = open(out, encoding='utf-8').read(); i = s.find('// ---- 使う階')
    if i >= 0: keep = s[i:]
if not keep:
    keep = "// ---- 使う階（手で書く。ほかの階は今までどおり自動生成）\n  D.FIXED_MAP_FLOORS = { 1: ['brick-01'] };\n})(globalThis.TS = globalThis.TS || {});\n"
with open(out, 'w', encoding='utf-8') as fp:
    fp.write('/* 固定マップ（2026年12月16日〜）：ChatGPT が作った完成背景（1枚の絵）と、通れるマスのデータ。tools/make-fixed-maps.py が作る（このファイルの上の部分は手で直さない）。\n'
             ' * tiles：# 壁（通れない）・. 部屋の床・, 通路の床。通れる・通れないはこれだけで決まる（絵からは作らない）。\n'
             ' * image：背景の絵（横 w×64・縦 h×64 px。マス (x, y) は絵の x*64〜、y*64〜）。flames：絵に描かれた炎の中心（絵のpx） */\n'
             '(function (TS) {\n  \'use strict\';\n  const D = TS.Data;\n  D.FIXED_MAPS = ' + json.dumps(maps, ensure_ascii=False) + ';\n  ' + keep)
print('OK', ', '.join(maps))
