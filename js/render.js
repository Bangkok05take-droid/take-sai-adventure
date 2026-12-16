/* 描画（ダンジョンと村）。ゲームの状態は読むだけで変更しない。
 * 地形は「探索済みになったマスだけ」を1枚のキャンバスに描きためて使い回し、
 * 毎フレームは見える範囲を1回転送＋キャラ・動くものだけを描く（スマホで軽く）。 */
(function (TS) {
  'use strict';
  const D = TS.Data, G = TS.Game, DG = TS.Dungeon, SP = TS.Sprites;
  const RD = { fx: [], lastMove: 0 };
  const TILE = 32;

  RD.addFx = function (f) { return TS.FX ? TS.FX.add(RD, f) : (f.t0 = performance.now(), RD.fx.push(f), f); };
  RD.clearFx = function () { RD.fx = []; };
  /* ボス撃破後の帰還口：金の魔法陣（assets/rooms/gold-circle.png）。床の上・道具とキャラクターの下に、横長のまま描く（回転させない）。
   * 幅は約1.3マス、中心はマスの中心。出現（RD.portalShown から0.45秒）：透明→表示・0.8→1.0倍。待機：2秒周期で不透明度0.7〜1.0、
   * 小さな金の粒（5個）が上へ流れて消える。帰る演出（fx portalgo）の最初の0.25秒は明るくなる。操作の判定は今までどおり1マス */
  RD.GOLD_CIRCLE = { w: 1.3, appear: 450, period: 2000, motes: 5 };
  RD.drawGoldCircle = function (g, run, ox, oy, ts, k, now) {
    const pos = run.portal, m = run.map;
    if (!pos || !run.explored[pos.y * m.w + pos.x]) return;
    const img = SP.art.rooms && SP.art.rooms.goldCircle, C = RD.GOLD_CIRCLE;
    const cx = ox + (pos.x + 0.5) * ts, cy = oy + (pos.y + 0.5) * ts;
    const key = run.seed + ':' + run.floor + ':' + pos.x + ',' + pos.y, sh = RD.portalShown;
    const ap = sh && sh.key === key ? Math.min(1, (now - sh.t0) / C.appear) : 1;   // 開いた直後だけ出現の動き（読み込み直したときは最初から表示）
    const go = RD.fx.find((f) => f.t === 'portalgo'), gt = go ? (now - go.t0) / 1000 : -1;
    let alpha = 0.85 + 0.15 * Math.sin(now / C.period * Math.PI * 2);   // 0.7〜1.0
    alpha *= ap;
    const sc = 0.8 + 0.2 * ap, w = ts * C.w * sc;
    if (img) {
      const h = w * img.height / img.width;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      // 白い床（33階・白い異空間）：魔法陣が床の金の模様にまぎれないよう、控えめな暗い金の下敷きの影と、少し濃い色で描く（形は変えない）
      const white = G.themeOf(run) === 'void';
      if (white) {
        g.globalAlpha = 0.5 * ap; g.fillStyle = 'rgba(90,60,10,0.45)';
        g.beginPath(); g.ellipse(cx, cy + h * 0.04, w * 0.5, h * 0.52, 0, 0, Math.PI * 2); g.fill();
        g.filter = 'brightness(0.7) saturate(1.4)';
      }
      g.globalAlpha = Math.min(1, alpha); g.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      g.filter = 'none';
      // 帰る演出：0〜0.25秒で明るく（金色を足す。白一色にはしない）、そのあとも明るいまま
      if (gt >= 0) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.55 * Math.min(1, gt / 0.25); g.drawImage(img, cx - w / 2, cy - h / 2, w, h); g.globalCompositeOperation = 'source-over'; }
      g.globalAlpha = 1; g.imageSmoothingEnabled = false;
    } else {   // 絵が読めないとき：金の楕円の線
      g.strokeStyle = 'rgba(255,214,90,' + alpha.toFixed(3) + ')'; g.lineWidth = 2 * k;
      g.beginPath(); g.ellipse(cx, cy, w / 2, w * 0.28, 0, 0, Math.PI * 2); g.stroke();
    }
    // 金の粒：魔法陣の上から上へ流れて消える（出現の間は少しだけ）
    const n = ap < 1 ? 3 : C.motes;
    for (let i = 0; i < n; i++) {
      const per = 1600 + i * 170, a = ((now + i * 487) % per) / per, x = cx + (((i * 37) % 11) / 10 - 0.5) * w * 0.7, y = cy - a * ts * 0.9;
      g.globalAlpha = (1 - a) * 0.9 * ap; g.fillStyle = i % 2 ? '#ffe9a8' : '#ffd24a';
      g.fillRect(Math.round(x - k), Math.round(y - k), Math.max(1, Math.round(2 * k)), Math.max(1, Math.round(2 * k)));
    }
    g.globalAlpha = 1;
  };
  /* 帰る演出の光の柱（0.25〜0.65秒）：たけを包む細い半透明の金・クリーム色の柱と、上る粒。キャラクターの前に重ねる */
  RD.drawPortalPillar = function (g, cx, footY, ts, k, t, now) {
    if (t < 0.2) return;
    const a = t < 0.35 ? (t - 0.2) / 0.15 : t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.3);
    const w = ts * 0.62, h = ts * 2.6, top = footY - h;
    g.globalCompositeOperation = 'lighter';
    const gr = g.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
    gr.addColorStop(0, 'rgba(255,200,80,0)'); gr.addColorStop(0.5, 'rgba(255,236,170,' + (0.42 * a).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(255,200,80,0)');
    g.fillStyle = gr; g.fillRect(cx - w / 2, top, w, h);
    for (let i = 0; i < 8; i++) {
      const per = 520 + i * 60, p = ((now + i * 211) % per) / per, x = cx + (((i * 53) % 13) / 12 - 0.5) * w * 0.8, y = footY - p * h;
      g.globalAlpha = a * (1 - p); g.fillStyle = i % 2 ? '#fff0c0' : '#ffd860';
      g.fillRect(Math.round(x - k), Math.round(y - k), Math.max(1, Math.round(2 * k)), Math.max(1, Math.round(3 * k)));
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  };
  RD.stepDur = 110; // 1マス分の移動を見せる時間（UIが歩き・ダッシュに合わせて設定）

  // ---- 移動の補間（描画だけ。ターン処理とは独立） ----
  const anims = {};
  let animKey = '';
  function lerpPos(id, x, y, now) {
    let a = anims[id];
    if (!a) a = anims[id] = { x, y, fx: x, fy: y, t0: 0, dur: 1 };
    if (a.x !== x || a.y !== y) {
      const c = interp(a, now);
      const jump = Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) > 1.6; // 階段・ワープなどは一瞬で
      a.fx = jump ? x : c.x; a.fy = jump ? y : c.y; a.x = x; a.y = y; a.t0 = now; a.dur = RD.stepDur;
    }
    return interp(a, now);
  }
  function interp(a, now) {
    const t = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
    return { x: a.fx + (a.x - a.fx) * t, y: a.fy + (a.y - a.fy) * t };
  }
  RD.moving = (now) => { const a = anims.p; return !!a && now - a.t0 < a.dur; };
  RD.noteMove = function () { RD.lastMove = performance.now(); RD.stepCount = (RD.stepCount || 0) + 1; };
  /* 歩行のコマ：1マスの移動を前半・後半に分け、「左足→通過→右足→通過」をくり返す（2マスで1周）。
   * 止まったら待機。向きだけ変えたときは歩かない（移動していないので待機のまま）。
   * prog：このマスの移動の進み具合（0〜1）、steps：これまでの歩数。戻り値は idle / w1 / w2 のどれか */
  RD.walkFrame = function (set, moving, prog, steps) {
    if (!moving) return set.idle;
    const half = (steps * 2 + (prog >= 0.5 ? 1 : 0)) % 4;
    return half === 0 ? set.w1 : half === 2 ? set.w2 : set.idle;
  };
  /* 攻撃のコマ：構え（0〜25%）→ 振り抜き（25〜80%。命中の点滅・数字はこの間に出る）→ 待機 */
  RD.attackFrame = function (set, a) { return a < 0.25 ? set.a1 : a < 0.8 ? set.a2 : set.idle; };

  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    return { g, W: w, H: h, dpr };
  }

  // ---------------- 地形のキャッシュ ----------------
  let layer = null;
  function getLayer(run) {
    const key = run.seed + ':' + run.floor + ':' + run.map.w + 'x' + run.map.h;
    if (!layer || layer.key !== key || layer.map !== run.map) {
      const m = run.map, c = document.createElement('canvas');
      c.width = m.w * TILE; c.height = m.h * TILE;
      // 部屋の番号（見せ場を決める）と、水面にする壁の岸からの距離（1〜2）
      const roomGrid = new Int16Array(m.w * m.h).fill(-1), ring = new Uint8Array(m.w * m.h);
      (m.rooms || []).forEach((r, i) => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) roomGrid[y * m.w + x] = i; });
      for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
        if (m.tiles[y * m.w + x] !== DG.WALL) continue;
        let d = 0;
        for (let r = 1; r <= 2 && !d; r++) for (let dy = -r; dy <= r && !d; dy++) for (let dx = -r; dx <= r; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && m.tiles[ny * m.w + nx] !== DG.WALL) { d = r; break; }
        }
        ring[y * m.w + x] = d;
      }
      layer = { key, map: m, canvas: c, g: c.getContext('2d'), drawn: new Uint8Array(m.w * m.h), torches: [], water: [], glows: [], roomGrid, ring };
      layer.g.imageSmoothingEnabled = false;
    }
    return layer;
  }
  RD.resetLayer = () => { layer = null; };
  /* 固定マップ（run.map.fixed）の背景の絵：その階に入ったときに読む（最初にまとめて読まない）。読めるまでは今のタイルで描く */
  const fixedImgs = {};
  function fixedImage(id) {
    const F = D.FIXED_MAPS && D.FIXED_MAPS[id]; if (!F) return null;
    let im = fixedImgs[id];
    if (!im) { im = fixedImgs[id] = new Image(); im.decoding = 'async'; im.src = F.image; }
    return im.complete && im.naturalWidth ? im : null;
  }
  RD.fixedImage = fixedImage;
  /* 固定マップの見える所：探索したマス（入った部屋は壁まで）と、探索した床のまわり1マス。それ以外は黒（境目はなめらかに）。
   * 1マス1点の小さな絵を作って、なめらかに引き伸ばして重ねる */
  let fogCv = null;
  function fixedRevealed(run, x, y) {
    const m = run.map, i = y * m.w + x;
    if (run.explored[i]) return true;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && run.explored[ny * m.w + nx] && m.tiles[ny * m.w + nx] !== DG.WALL) return true;
    }
    return false;
  }
  function drawFixedFog(g, run, ox, oy, ts) {
    const m = run.map, W2 = m.w + 2, H2 = m.h + 2;   // まわりに1マスの黒い縁（絵の端もなめらかに暗く）
    if (!fogCv || fogCv.width !== W2 || fogCv.height !== H2) { fogCv = document.createElement('canvas'); fogCv.width = W2; fogCv.height = H2; }
    const fg = fogCv.getContext('2d'), id = fg.createImageData(W2, H2), d = id.data;
    for (let y = -1; y <= m.h; y++) for (let x = -1; x <= m.w; x++) {
      const k = ((y + 1) * W2 + x + 1) * 4, open = x >= 0 && y >= 0 && x < m.w && y < m.h && fixedRevealed(run, x, y);
      d[k + 3] = open ? 0 : 255;
    }
    fg.putImageData(id, 0, 0);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(fogCv, ox - ts, oy - ts, W2 * ts, H2 * ts);
    g.imageSmoothingEnabled = false;
  }
  // 探索済みの床と、そのまわりの壁（水の地域は岸から2マスまでの水面）を描く
  function known(run, L, x, y, reach) {
    const m = run.map, i = y * m.w + x;
    if (run.explored[i]) return true;
    if (m.tiles[i] !== DG.WALL) return false;
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && run.explored[ny * m.w + nx] && m.tiles[ny * m.w + nx] !== DG.WALL) return true;
    }
    return false;
  }
  function paintTile(run, L, x, y) {
    const theme = G.themeOf(run);
    const r = TS.Tiles.paint(run, L, x, y, theme);
    if (r.torch) L.torches.push({ x, y });
    if (r.water) L.water.push({ x, y });
    if (r.glow) L.glows.push({ x, y });
    L.drawn[y * run.map.w + x] = 1;
  }

  /* 30階の玉座の間の背景：絵の 64px を1マス（ts）に拡大・縮小して、見える範囲だけ転送する。
   * 細かい絵なので、ここだけなめらかに拡大する。絵の下端（入口の通路の先）は背景色へなじませる。炎の位置にゆらぐ明かりを重ねる */
  // T：絵とマスの対応（D.THRONE_ROOM・D.BARAN_ROOM）。T.throne があれば、玉座の絵を壇の上に重ねる（当たり判定は無い）
  function drawThroneBg(g, img, ox, oy, ts, W, H, now, TH, T) {
    T = T || D.THRONE_ROOM;
    const sc = ts / T.tile;
    const dx = ox - T.imgX * sc, dy = oy - T.imgY * sc;
    const sx = Math.max(0, -dx / sc), sy = Math.max(0, -dy / sc);
    const sw = Math.min(T.imgW, (W - dx) / sc) - sx, sh = Math.min(T.imgH, (H - dy) / sc) - sy;
    if (sw > 0 && sh > 0) {
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(img, sx, sy, sw, sh, dx + sx * sc, dy + sy * sc, sw * sc, sh * sc);
      g.imageSmoothingEnabled = false;
    }
    const thImg = T.throne && SP.art.rooms && SP.art.rooms[T.throne.img];
    if (thImg) {
      const th = T.throne.h * sc, tw = th * thImg.width / thImg.height;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(thImg, dx + T.throne.cx * sc - tw / 2, dy + T.throne.foot * sc - th, tw, th);
      g.imageSmoothingEnabled = false;
    }
    if (T.under) return;   // パーツ方式のプレビュー：透明な所は今の描き方。下の端をなじませる帯・炎の明かりは要らない
    const fy = dy + (T.imgH - 110) * sc, gr = g.createLinearGradient(0, fy, 0, dy + T.imgH * sc);
    gr.addColorStop(0, TH.bg + '00'); gr.addColorStop(1, TH.bg);
    g.fillStyle = gr; g.fillRect(dx, fy, T.imgW * sc, 110 * sc);
    g.globalCompositeOperation = 'lighter';
    T.flames.forEach(([fx, fy2], i) => {
      const cx = dx + fx * sc, cy = dy + fy2 * sc, r = ts * (1.1 + 0.08 * Math.sin(now / 190 + i * 1.7));
      if (cx < -r || cy < -r || cx > W + r || cy > H + r) return;
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, 'rgba(255,170,80,' + (0.16 + 0.05 * Math.sin(now / 130 + i)).toFixed(3) + ')'); rg.addColorStop(1, 'rgba(255,120,40,0)');
      g.fillStyle = rg; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
    g.globalCompositeOperation = 'source-over';
  }

  /* 33階・真大魔王バーンの白い異空間（地域 'void'。登場ムービーの白い空間とつなぐ）。
   * 壁や天井は描かず、白い霧の中に、通れるマス（床・通路）だけを白い大理石の板として浮かべる。通れる所の縁には細い影の線。
   * 地図・当たり判定は変えない（描き方だけ）。ボス部屋の奥（上の縁の外）に、融合後で空席になった水晶の玉座。
   * 板と玉座はドット（1マス32ドット）で一度だけ描いて、拡大して使う（ゲームのほかの地形と同じ細かさ） */
  const VOID = { tiles: null, throne: null };
  function voidTile(v) {
    const c = document.createElement('canvas'); c.width = c.height = TILE;
    const g = c.getContext('2d'), base = ['#eef0f5', '#e8ebf2', '#f3f4f8', '#e4e8ef'][v];
    g.fillStyle = base; g.fillRect(0, 0, TILE, TILE);
    // 大理石の目地（板の継ぎ目）と、淡い筋
    g.fillStyle = '#d3d8e3'; g.fillRect(0, TILE - 1, TILE, 1); g.fillRect(TILE - 1, 0, 1, TILE);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, TILE - 1, 1); g.fillRect(0, 0, 1, TILE - 1);
    if (v === 1 || v === 3) {   // 淡い筋は半分の板だけ
      g.fillStyle = 'rgba(186,196,214,0.32)';
      let x = (SP.hash(v, 1, 9) % 16) + 8, y = 8;
      for (let i = 0; i < 14 && y < TILE - 6; i++) { g.fillRect(x, y, 1, 1); x += (SP.hash(v, i, 4) % 3) - 1; y += 1; }
    }
    g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(4 + v * 5, 6 + v * 3, 3, 1);
    return c;
  }
  function voidThrone() {
    // 水晶の玉座（空席）：横64・縦88ドット。足元（段の下端）が y=87
    const c = document.createElement('canvas'); c.width = 64; c.height = 88;
    const g = c.getContext('2d');
    const poly = (pts, fill) => { g.fillStyle = fill; g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.closePath(); g.fill(); };
    const A = 'rgba(214,236,255,0.78)', B = 'rgba(184,214,246,0.82)', C = 'rgba(244,250,255,0.92)', E = 'rgba(150,186,230,0.9)';
    // 背もたれの水晶の柱（中央が高い）
    poly([[24, 30], [28, 6], [32, 0], [36, 6], [40, 30]], A);
    poly([[14, 34], [17, 14], [20, 8], [23, 16], [24, 34]], B); poly([[40, 34], [41, 16], [44, 8], [47, 14], [50, 34]], B);
    poly([[6, 44], [8, 26], [11, 20], [14, 28], [15, 44]], A); poly([[49, 44], [50, 28], [53, 20], [56, 26], [58, 44]], A);
    poly([[28, 30], [31, 4], [32, 2], [33, 4], [36, 30]], C);
    // 背もたれの板・座面・ひじ掛け
    poly([[16, 34], [48, 34], [46, 58], [18, 58]], B);
    poly([[20, 36], [44, 36], [42, 56], [22, 56]], 'rgba(232,244,255,0.6)');
    poly([[10, 58], [54, 58], [52, 66], [12, 66]], C);
    poly([[6, 50], [16, 50], [16, 66], [6, 66]], A); poly([[48, 50], [58, 50], [58, 66], [48, 66]], A);
    // 段
    poly([[4, 66], [60, 66], [62, 76], [2, 76]], B); poly([[0, 76], [64, 76], [64, 88], [0, 88]], A);
    // 光の縁（左上から光）
    g.fillStyle = 'rgba(255,255,255,0.95)';
    for (const [x, y, w, h] of [[29, 8, 1, 20], [18, 16, 1, 16], [9, 26, 1, 16], [12, 58, 40, 1], [4, 66, 54, 1], [1, 76, 60, 1], [20, 36, 1, 18]]) g.fillRect(x, y, w, h);
    g.fillStyle = E;
    for (const [x, y, w, h] of [[16, 58, 32, 1], [46, 34, 1, 24], [57, 50, 1, 16], [62, 66, 1, 10], [0, 87, 64, 1]]) g.fillRect(x, y, w, h);
    return c;
  }
  function drawVoidBg(g, run, ox, oy, ts, k, W, H, now, x0, y0, x1, y1) {
    if (!VOID.tiles) { VOID.tiles = [0, 1, 2, 3].map(voidTile); VOID.throne = voidThrone(); }
    const m = run.map;
    // 遠景：上が明るく、下がわずかに青い白。壁や天井の線は描かない
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#f6f7fb'); sky.addColorStop(0.55, '#e9ecf3'); sky.addColorStop(1, '#dde2ec');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    // ゆっくり流れる薄霧（世界に固定して、少し遅れて動く）
    for (let i = 0; i < 7; i++) {
      const h1 = SP.hash(i, 3, 17), r = ts * (3 + (h1 % 4));
      const cx = ((ox * 0.6 + (h1 % 997) * ts * 0.05 + now * 0.004 * ts / 32 * (1 + i % 3)) % (W + r * 2) + (W + r * 2)) % (W + r * 2) - r;
      const cy = (((h1 >> 10) % 1000) / 1000) * H + oy * 0.2 % H;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    // 空席の水晶の玉座：ボス部屋の上の縁の外、中央（通れないマスの上に立つ。当たり判定は無い）
    const A = run.bossFight || m.rooms[1] || m.rooms[0];
    if (A && !(m.bg && D[m.bg] && D[m.bg].under)) {   // パーツ方式のプレビュー（上部の絵に玉座がある）では描かない
      const tw = 64 * k * 1.25, th = 88 * k * 1.25, cx = ox + (A.x + A.w / 2) * ts, by = oy + A.y * ts + ts * 0.15;
      const halo = g.createRadialGradient(cx, by - th * 0.55, 0, cx, by - th * 0.55, th * 0.8);
      halo.addColorStop(0, 'rgba(200,230,255,0.55)'); halo.addColorStop(1, 'rgba(200,230,255,0)');
      g.fillStyle = halo; g.fillRect(cx - th, by - th * 1.4, th * 2, th * 1.6);
      g.globalAlpha = 0.9 + 0.08 * Math.sin(now / 900);
      g.drawImage(VOID.throne, Math.round(cx - tw / 2), Math.round(by - th), Math.round(tw), Math.round(th));
      g.globalAlpha = 1;
    }
    // 通れるマス（見たことのある所）：白い大理石の板。縁は細い影で区切る（どこまで歩けるか分かるように）
    const pass = (x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h && m.tiles[y * m.w + x] !== DG.WALL;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!pass(x, y) || !run.explored[y * m.w + x]) continue;
      const sx = ox + x * ts, sy = oy + y * ts;
      g.drawImage(VOID.tiles[SP.hash(x, y, 5) & 3], sx, sy, ts, ts);
      g.fillStyle = 'rgba(120,132,160,0.55)';
      if (!pass(x, y - 1)) g.fillRect(sx, sy, ts, Math.round(k));
      if (!pass(x - 1, y)) g.fillRect(sx, sy, Math.round(k), ts);
      if (!pass(x + 1, y)) g.fillRect(sx + ts - Math.round(k), sy, Math.round(k), ts);
      if (!pass(x, y + 1)) { g.fillRect(sx, sy + ts - Math.round(k), ts, Math.round(k)); g.fillStyle = 'rgba(150,160,190,0.22)'; g.fillRect(sx, sy + ts, ts, Math.round(k * 4)); }
    }
    // 床に映る玉座の淡い光
    if (A) {
      const cx = ox + (A.x + A.w / 2) * ts, cy = oy + (A.y + 0.6) * ts, r = ts * 2.2;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, 'rgba(190,225,255,0.35)'); gr.addColorStop(1, 'rgba(190,225,255,0)');
      g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }

  /* 壁の外の背景（2026年10月22日・仮）：地域の壁の上面の絵（2×2マスの2枚）を並べた 128×128 を暗くして、地図の座標に固定してくり返す。
   * 地図の外も同じ柄で、地図の端から外へ3マスかけて少しずつ暗くする（境界の四角が見えないように）。専用の素材（512×512）が届いたら差し替え */
  const backdropCache = {};
  // 画面の倍率 k に合わせて縮めた1枚（模様で塗るより、1枚ずつ並べて貼る方が軽かった）
  function backdropPattern(g, theme, k) {
    const key = theme + ':' + k;
    if (backdropCache[key] !== undefined) return backdropCache[key];
    const A = SP.art.dungeon && SP.art.dungeon[theme], cav = A && A.cavern && A.cavern[0], tops = A && A.top;
    // 専用の背景（地下の遺跡の岩盤と霧 cavern）があればそれを 128×128 に。無ければ仮：壁の上面の絵を並べて暗くしたもの
    if (!cav && (!tops || !tops.length || !tops.every(Boolean))) return null;   // 読み込み中は単色のまま（次のフレームで作り直す）
    const DP = (D.DUNGEON_DEPTH && D.DUNGEON_DEPTH[theme]) || {}, n = Math.round((cav ? (DP.size || 128) : 128) * k), c = document.createElement('canvas'); c.width = c.height = n; const cg = c.getContext('2d');
    if (cav) { cg.imageSmoothingEnabled = true; cg.imageSmoothingQuality = 'high'; cg.drawImage(cav, 0, 0, n, n); cg.fillStyle = 'rgba(2,3,8,' + (DP.dark || 0) + ')'; cg.fillRect(0, 0, n, n); }
    else {
      cg.imageSmoothingEnabled = false; const q = n / 2;
      for (let j = 0; j < 4; j++) cg.drawImage(tops[(j + (j >> 1)) % tops.length], (j & 1) * q, (j >> 1) * q, q, q);
      cg.fillStyle = 'rgba(4,3,6,' + ((D.DUNGEON_BACKDROP_DARK || 0.6)) + ')'; cg.fillRect(0, 0, n, n);
    }
    return (backdropCache[key] = c);
  }
  /* 奥行き（地下の遺跡。ZIP ruins_depth_v1）：描いた地形（探索した床とまわりの壁）の下向きの辺から、正面の外壁を下へ（2マス幅・約2.7マス）、
   * 4マスおきに支柱（4マス）。描いたかどうかだけで決め、長さはいつも同じ（未探索の地形は見ない）。あとから描く地形がこの上に重なる。
   * 外壁はマップ全体の偶数マスにそろえた2マス幅の絵の左右半分、支柱は x が4の倍数＋（行ごとの固定のずれ）の所 */
  function drawDepth(g, run, theme, L, ox, oy, ts, k, x0, y0, x1, y1) {
    const A = SP.art.dungeon && SP.art.dungeon[theme], F = A && A.foundation && A.foundation[0], P = A && A.pillar && A.pillar[0];
    if (!F) return;
    const m = run.map, drawn = (x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h && L.drawn[y * m.w + x];
    g.save(); g.imageSmoothingEnabled = false;   // 最近傍（絵の左右半分を切って並べるので、なめらかにすると継ぎ目に線が出る）
    const fh = Math.round(F.height * k), pins = [], edge = (x, y) => drawn(x, y) && !drawn(x, y + 1), pin = (x, y) => ((x + (SP.hash(0, y, 7) >>> 0)) & 3) === 0;
    const H = A.hang && A.hang.every(Boolean) ? A.hang : null, hangs = [];
    for (let y = Math.max(0, y0 - 4); y <= y1; y++) for (let x = x0 - 1; x <= x1; x++) {
      if (!edge(x, y)) continue;
      const sx = ox + x * ts, sy = oy + (y + 1) * ts;
      g.drawImage(F, (x & 1) * 32, 0, 32, F.height, sx, sy, ts, fh);
      if (P && pin(x, y)) pins.push([sx + ts / 2, sy]);
      // 飾り（控えめ）：2マス分の外壁が両方そろい、そこに支柱が無い所の約7分の1。外壁の上端から下げる（床には出ない）
      if (H && !(x & 1) && edge(x + 1, y) && !pin(x, y) && !pin(x + 1, y)) { const h = SP.hash(x >> 1, y, 8) >>> 0; if (h % 7 === 0) hangs.push([sx + ts, sy, H[(h >>> 3) % H.length]]); }
    }
    for (const [cx, sy] of pins) g.drawImage(P, Math.round(cx - P.width * k / 2), sy, Math.round(P.width * k), Math.round(P.height * k));
    for (const [cx, sy, im] of hangs) g.drawImage(im, Math.round(cx - im.width * k / 2), sy + Math.round(2 * k), Math.round(im.width * k), Math.round(im.height * k));
    g.restore();
  }
  function drawBackdrop(g, run, theme, ox, oy, ts, k, W, H) {
    if (!D.DUNGEON_BACKDROP || !D.DUNGEON_BACKDROP[theme]) return false;
    const t = backdropPattern(g, theme, k); if (!t) return false;
    const m = run.map, n = t.width;
    for (let y = ((oy % n) + n) % n - n; y < H; y += n) for (let x = ((ox % n) + n) % n - n; x < W; x += n) g.drawImage(t, x, y);
    // 地図の外：端から外へ3マスかけて少しずつ暗く（最大 +0.25）。辺は線のグラデーション、角は丸いグラデーション（どちらも端より先は最大の暗さ）。
    // 1フレームに8回塗るだけ（細かく塗り分けると重かった）
    const mx0 = ox, my0 = oy, mx1 = ox + m.w * ts, my1 = oy + m.h * ts, R = 3 * ts, c0 = 'rgba(2,1,4,0)', c1 = 'rgba(2,1,4,0.25)';
    const lin = (ax, ay, bx, by, rx, ry, rw, rh) => { if (rw <= 0 || rh <= 0) return; const gr = g.createLinearGradient(ax, ay, bx, by); gr.addColorStop(0, c0); gr.addColorStop(1, c1); g.fillStyle = gr; g.fillRect(rx, ry, rw, rh); };
    const rad = (cx, cy, rx, ry, rw, rh) => { if (rw <= 0 || rh <= 0) return; const gr = g.createRadialGradient(cx, cy, 0, cx, cy, R); gr.addColorStop(0, c0); gr.addColorStop(1, c1); g.fillStyle = gr; g.fillRect(rx, ry, rw, rh); };
    const L0 = Math.max(0, mx0), T0 = Math.max(0, my0), R0 = Math.min(W, mx1), B0 = Math.min(H, my1);
    lin(mx0, 0, mx0 - R, 0, 0, T0, mx0, B0 - T0);                 // 左
    lin(mx1, 0, mx1 + R, 0, mx1, T0, W - mx1, B0 - T0);          // 右
    lin(0, my0, 0, my0 - R, L0, 0, R0 - L0, my0);                 // 上
    lin(0, my1, 0, my1 + R, L0, my1, R0 - L0, H - my1);          // 下
    rad(mx0, my0, 0, 0, mx0, my0); rad(mx1, my0, mx1, 0, W - mx1, my0);
    rad(mx0, my1, 0, my1, mx0, H - my1); rad(mx1, my1, mx1, my1, W - mx1, H - my1);
    return true;
  }
  // 描いた地形の外側の縁：背景へなじむよう、描いていないとなりのマスへ半マスの影（描いたかどうかだけで決める＝未探索の情報は出さない）
  const shadeCache = {};
  function shadeStrips(ts) {   // 4方向の影の帯（半マス）。マスの大きさごとに1回だけ作る
    if (shadeCache[ts]) return shadeCache[ts];
    const h = Math.round(ts / 2), mk = (w, hh, ax, ay, bx, by) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; const cg = c.getContext('2d');
      const gr = cg.createLinearGradient(ax, ay, bx, by); gr.addColorStop(0, 'rgba(3,2,5,0.55)'); gr.addColorStop(1, 'rgba(3,2,5,0)'); cg.fillStyle = gr; cg.fillRect(0, 0, w, hh); return c; };
    return (shadeCache[ts] = { h, W: mk(h, ts, h, 0, 0, 0), E: mk(h, ts, 0, 0, h, 0), N: mk(ts, h, 0, h, 0, 0), S: mk(ts, h, 0, 0, 0, h) });
  }
  function edgeShade(g, m, L, ox, oy, ts, x0, y0, x1, y1, noBottom) {
    const drawn = (x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h && L.drawn[y * m.w + x];
    const st = shadeStrips(ts), h = st.h;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!drawn(x, y)) continue;
      const sx = ox + x * ts, sy = oy + y * ts;
      if (!drawn(x - 1, y)) g.drawImage(st.W, sx - h, sy);
      if (!drawn(x + 1, y)) g.drawImage(st.E, sx + ts, sy);
      if (!drawn(x, y - 1)) g.drawImage(st.N, sx, sy - h);
      if (!noBottom && !drawn(x, y + 1)) g.drawImage(st.S, sx, sy + ts);   // 下へ伸びる外壁がある地域は、外壁の上に影を落とさない
    }
  }


  // ---------------- ダンジョン ----------------
  RD.drawDungeon = function (canvas, S, now) {
    const run = S.run;
    const { g, W, H, dpr } = fit(canvas);
    const theme = G.themeOf(run);
    const TH = SP.themeColors[theme];
    g.fillStyle = TH.bg; g.fillRect(0, 0, W, H);
    // 1マスの大きさ：横9.5マス・縦7.5マス程度が見えるように。16px刻みにしてドットの乱れを抑える
    const ts = Math.max(TILE, Math.floor(Math.min(W / 9.5, H / 7.5) / 16) * 16);
    const k = ts / TILE;
    const m = run.map, p = run.player;
    const key = run.seed + ':' + run.floor;
    if (key !== animKey) { for (const k of Object.keys(anims)) delete anims[k]; animKey = key; }
    let pp = lerpPos('p', p.x, p.y, now);
    // 変身中のギガブレイク：突進の演出の間は、演出の時間で始まり → 止まる所へ一気に動く（画面もついていく）
    { const gd = RD.fx.find((f) => f.t === 'gigaDash' && f.id === 'p' && now - f.t0 < f.dur); if (gd) { const t = Math.min(1, (now - gd.t0) / gd.move); pp = { x: gd.from.x + (gd.to.x - gd.from.x) * t, y: gd.from.y + (gd.to.y - gd.from.y) * t }; } }
    // 強いボスの攻撃だけ、画面を少し揺らす（「演出：控えめ」では揺らさない）
    const shk = TS.FX ? TS.FX.shakeOffset(RD, now, k) : [0, 0];
    let ox = Math.round(W / 2 - (pp.x + 0.5) * ts) + shk[0], oy = Math.round(H / 2 - (pp.y + 0.5) * ts) + shk[1];
    /* 背景の絵の部屋（30階の玉座の間・通常バラン戦）：絵の外（黒）が画面に出ないよう、絵の上下の端で見る位置を止める
     * （たけが入口・前室のような絵の端にいるとき、たけは画面の中央より下に見える）。絵が画面より小さい向きは止めない */
    const bgCam = m.throne ? D.THRONE_ROOM : m.bg ? D[m.bg] : null;
    if (bgCam) {
      const sc = ts / bgCam.tile, top = oy - bgCam.imgY * sc, bot = top + bgCam.imgH * sc;
      if (bgCam.imgH * sc >= H) { if (bot < H) oy += Math.round(H - bot); else if (top > 0) oy -= Math.round(top); }
    }
    const x0 = Math.max(0, Math.floor(-ox / ts)), x1 = Math.min(m.w - 1, Math.ceil((W - ox) / ts));
    const y0 = Math.max(0, Math.floor(-oy / ts)), y1 = Math.min(m.h - 1, Math.ceil((H - oy) / ts));
    const L = getLayer(run);
    // 水の地域は岸から2マスまで水面を描く。3マスの高さの壁の描き方（v2）の地域は、水を壁の絵に描き込んであるので1マス（壁のまわりだけ）
    const reach = TS.Tiles.isWaterTheme(theme) && !(D.DUNGEON_ART && D.DUNGEON_ART[theme] === 'v2') ? 2 : 1;
    // 新しく見えたマスを描く。重くならないよう1フレームの時間に上限を設け、たけに近いマスから描く
    // 30階の玉座の間：背景の絵をそのまま敷く（タイルは描かない。通れる所・壁は D.THRONE_ROOM の地図のとおり）
    // 通常バラン戦の部屋（m.bg：D.BARAN_ROOM）も同じように背景の絵を敷く
    const bgDef = m.throne ? D.THRONE_ROOM : m.bg ? D[m.bg] : null;
    const throneBg = bgDef && SP.art.rooms && SP.art.rooms[bgDef.bg || 'throneBg'];
    const voidBg = theme === 'void';   // 33階・真大魔王バーンの白い異空間（タイルは描かず drawVoidBg）
    const fixedBg = m.fixed && !throneBg ? fixedImage(m.fixed) : null;   // 固定マップの背景の絵（読めるまでは null＝今のタイル）
    const todo = [];
    const underTiles = !!(throneBg && bgDef.under === 'tiles');   // パーツ方式のプレビュー：床の外にその地域のタイル
    if ((!throneBg || underTiles) && !voidBg && !fixedBg) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!L.drawn[y * m.w + x] && known(run, L, x, y, reach)) todo.push([x, y]);
    if (todo.length) {
      todo.sort((a, b) => Math.max(Math.abs(a[0] - p.x), Math.abs(a[1] - p.y)) - Math.max(Math.abs(b[0] - p.x), Math.abs(b[1] - p.y)));
      const t0 = performance.now();
      for (let i = 0; i < todo.length; i++) { if (i >= 12 && performance.now() - t0 > 7) break; paintTile(run, L, todo[i][0], todo[i][1]); }
    }
    // 壁の外の背景（D.DUNGEON_BACKDROP の地域だけ）：地形と関係ない同じ柄を地図に固定して敷く（未探索の所も同じ柄＝部屋・通路は分からない）
    const backdrop = !throneBg && !voidBg && !fixedBg && drawBackdrop(g, run, theme, ox, oy, ts, k, W, H);
    if (backdrop) drawDepth(g, run, theme, L, ox, oy, ts, k, x0, y0, x1, y1);
    // 見える範囲を1回で転送
    if (throneBg) {
      // under：透明な所に、今の描き方を先に描く（パーツ方式のプレビュー。'void'＝白い異空間、'tiles'＝その地域のタイル）
      if (bgDef.under === 'void' && voidBg) drawVoidBg(g, run, ox, oy, ts, k, W, H, now, x0, y0, x1, y1);
      if (underTiles) g.drawImage(L.canvas, x0 * TILE, y0 * TILE, (x1 - x0 + 1) * TILE, (y1 - y0 + 1) * TILE, ox + x0 * ts, oy + y0 * ts, (x1 - x0 + 1) * ts, (y1 - y0 + 1) * ts);
      drawThroneBg(g, throneBg, ox, oy, ts, W, H, now, TH, bgDef);
    }
    else if (voidBg) drawVoidBg(g, run, ox, oy, ts, k, W, H, now, x0, y0, x1, y1);
    else if (fixedBg) {   // 固定マップ：背景の絵（1マス64px）を1マス ts に縮めて敷く（なめらかに）→ 見ていない所を黒で隠す
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      const IT = fixedBg.naturalWidth / m.w, cw = x1 - x0 + 1, chh = y1 - y0 + 1;   // 画面に見える所だけ切り出して描く（スマホで軽く）
      g.drawImage(fixedBg, x0 * IT, y0 * IT, cw * IT, chh * IT, ox + x0 * ts, oy + y0 * ts, cw * ts, chh * ts);
      g.imageSmoothingEnabled = false;
      drawFixedFog(g, run, ox, oy, ts);
    }
    else g.drawImage(L.canvas, x0 * TILE, y0 * TILE, (x1 - x0 + 1) * TILE, (y1 - y0 + 1) * TILE, ox + x0 * ts, oy + y0 * ts, (x1 - x0 + 1) * ts, (y1 - y0 + 1) * ts);
    if (backdrop) edgeShade(g, m, L, ox, oy, ts, x0, y0, x1, y1, !!(SP.art.dungeon[theme] && SP.art.dungeon[theme].foundation));
    // 動く地形：たいまつ・階段・帰還の祠・帰還口
    const fr = (ms, n) => Math.floor(now / ms) % n;
    const inView = (t) => t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1;
    // 水面のきらめき（ゆっくり動く短い光の線）
    g.fillStyle = 'rgba(220,250,255,0.55)';
    for (const t of L.water) {
      if (!inView(t)) continue;
      for (let j = 0; j < 2; j++) {
        const h = SP.hash(t.x, t.y, j + 3), ph = ((now / 2600 + (h & 255) / 255) % 1);
        const lx = (h >> 8) % 20 + 4 + ph * 6, ly = (h >> 16) % 22 + 5;
        g.globalAlpha = Math.sin(ph * Math.PI) * 0.8;
        g.fillRect(Math.round(ox + t.x * ts + lx * k), Math.round(oy + t.y * ts + ly * k), Math.round(5 * k), Math.max(1, Math.round(k)));
      }
    }
    g.globalAlpha = 1;
    for (const t of L.torches) if (inView(t)) g.drawImage(SP.tiles[theme].torch[(fr(160, 3) + t.x) % 3], ox + t.x * ts, oy + t.y * ts, ts, ts);
    // たいまつ・結晶のほのかな明かり
    g.globalCompositeOperation = 'lighter';
    for (const t of L.torches.concat(L.glows)) {
      if (!inView(t)) continue;
      const cx = ox + (t.x + 0.5) * ts, cy = oy + (t.y + 0.4) * ts, r = ts * (1.5 + 0.06 * Math.sin(now / 230 + t.x));
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, TH.light + '30'); gr.addColorStop(1, TH.light + '00');
      g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    g.globalCompositeOperation = 'source-over';
    const special = (pos, img) => { if (pos && run.explored[pos.y * m.w + pos.x]) g.drawImage(img, ox + pos.x * ts, oy + pos.y * ts, ts, ts); };
    special(run.stairs, SP.tiles.stairs);
    special(run.returnPoint, SP.tiles.returnPoint[fr(600, 2)]);
    if (run.portal) RD.drawGoldCircle(g, run, ox, oy, ts, k, now);
    /* 時空の亀裂（30階：大魔王バーン撃破後、版3の探索の35階：真大魔王バーン撃破後）。素材の絵（assets/rooms/time-crack.png）を、
     * 足元のマスの下端にそろえて縦長に立てる（約2.4マスの高さ。上は玉座の段・壁にかかる）。撃破後ムービーの間は出さない（ムービーで亀裂が開く） */
    const crackImg = SP.art.rooms && SP.art.rooms.crack;
    if (run.crack && crackImg && !run.postMovie && run.explored[run.crack.y * m.w + run.crack.x]) {
      const pul = 0.5 + 0.5 * Math.sin(now / 420), h = ts * (2.4 + 0.04 * pul), w = h * crackImg.width / crackImg.height;
      const cx = ox + (run.crack.x + 0.5) * ts, by = oy + (run.crack.y + 1) * ts + ts * 0.12;
      const gr = g.createRadialGradient(cx, by - ts * 0.6, 0, cx, by - ts * 0.6, ts * 1.4);
      gr.addColorStop(0, 'rgba(200,110,255,' + (0.22 + 0.12 * pul).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(120,40,190,0)');
      g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.fillRect(cx - ts * 1.4, by - ts * 2, ts * 2.8, ts * 2.8); g.globalCompositeOperation = 'source-over';
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.globalAlpha = 0.88 + 0.12 * pul; g.drawImage(crackImg, cx - w / 2, by - h, w, h); g.globalAlpha = 1;
      g.imageSmoothingEnabled = false;
    } else if (run.crack && !crackImg && !run.postMovie && run.explored[run.crack.y * m.w + run.crack.x]) {   // 絵を読み込めないとき：仮の絵
      const cx = ox + (run.crack.x + 0.5) * ts, cy = oy + (run.crack.y + 0.5) * ts, wob = Math.sin(now / 260) * 0.06;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, ts * 0.6);
      gr.addColorStop(0, 'rgba(255,170,255,0.55)'); gr.addColorStop(0.5, 'rgba(120,40,170,0.45)'); gr.addColorStop(1, 'rgba(40,0,60,0)');
      g.fillStyle = gr; g.fillRect(cx - ts, cy - ts, ts * 2, ts * 2);
      g.fillStyle = '#12001c'; g.strokeStyle = '#d27bff'; g.lineWidth = Math.max(1, ts / 16);
      g.beginPath();
      const pts = [[0, -0.45], [0.12, -0.2], [0.04, -0.05], [0.16 + wob, 0.12], [0.02, 0.45], [-0.1, 0.15], [-0.03, 0.0], [-0.15 - wob, -0.18]];
      pts.forEach(([x, y], i) => { const px = cx + x * ts, py = cy + y * ts; if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      g.closePath(); g.fill(); g.stroke();
    }
    // 道具（お宝は宝箱、ほかはアイコン。少し浮かせて背景から目立たせる）
    for (const f of run.floorItems) {
      if (!run.explored[f.y * m.w + f.x]) continue;
      const sx = ox + f.x * ts, sy = oy + f.y * ts;
      if (f.item && G.def(f.item).type === 'treasure') {
        const shine = (fr(450, 4) + f.x) % 4 === 0, ci = SP.chestIcon(ts);
        if (!ci) { g.drawImage(SP.tiles.chest[shine ? 1 : 0], sx, sy, ts, ts); continue; }
        // 宝箱：影で床に置き、1マスいっぱいに描く（ときどき金具がきらっと光る）
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.beginPath(); g.ellipse(sx + ts / 2, sy + ts * 0.82, ts * 0.42, ts * 0.09, 0, 0, Math.PI * 2); g.fill();
        g.drawImage(ci, sx, sy + Math.round(ts * 0.06), ts, ts);
        if (shine) {
          const u = Math.max(1, Math.round(ts / 24)), x = sx + Math.round(ts * 0.74), y = sy + Math.round(ts * 0.24);
          g.fillStyle = '#fff6b0'; g.fillRect(x - u * 2, y, u * 5, u); g.fillRect(x, y - u * 2, u, u * 5);
          g.fillStyle = '#ffffff'; g.fillRect(x, y, u, u);
        }
        continue;
      }
      const sz = Math.round(ts * 0.68), pad = Math.round((ts - sz) / 2);
      const img = f.gold ? SP.goldIcon(sz) : SP.iconFor(G.def(f.item));
      // 置かれた道具：明るい台座の円と影で床から浮かせ、種類の形が分かる大きさで描く
      g.fillStyle = 'rgba(255,246,210,0.22)';
      g.beginPath(); g.ellipse(sx + ts / 2, sy + ts * 0.74, ts * 0.36, ts * 0.17, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.beginPath(); g.ellipse(sx + ts / 2, sy + ts * 0.8, ts * 0.24, ts * 0.075, 0, 0, Math.PI * 2); g.fill();
      g.drawImage(img, sx + pad, sy + pad - Math.round(k * (1 + fr(500, 2))), sz, sz);
    }
    // 見えていない探索済みの場所は暗く（白い異空間では、白い霧で淡くする）
    g.fillStyle = voidBg ? 'rgba(214,220,232,0.55)' : 'rgba(4,2,10,0.52)';
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if ((voidBg ? run.explored[y * m.w + x] && m.tiles[y * m.w + x] !== DG.WALL : fixedBg ? fixedRevealed(run, x, y) : L.drawn[y * m.w + x]) && !G.isVisible(run, x, y)) g.fillRect(ox + x * ts, oy + y * ts, ts, ts);
    }
    // 霧（まわり2マスだけ見える）。この上に予告・床の印を描くので、霧の中でも危険は分かる
    if (run.fog > 0) {
      const cx = ox + (pp.x + 0.5) * ts, cy = oy + (pp.y + 0.5) * ts;
      const fg = g.createRadialGradient(cx, cy, ts * 1.6, cx, cy, ts * 3.2);
      fg.addColorStop(0, 'rgba(200,190,230,0)'); fg.addColorStop(1, 'rgba(120,110,150,0.88)');
      g.fillStyle = fg; g.fillRect(0, 0, W, H);
    }
    // 予告攻撃の範囲（赤く点滅）。ボスの予告は霧の中でも見える
    // 2026年10月24日：明るい床（レンガの回廊 v2）でも分かるよう、塗りを濃い赤に・暗い外枠＋明るい内枠に強めた。枠は人物や道具の絵の上にもう一度描く（下）
    const pulse = 0.32 + 0.25 * Math.sin(now / 120);
    const tele = run.enemies.filter((e) => e.charge && (e.boss || G.isVisible(run, e.x, e.y)));
    for (const e of tele) {
      // 白い異空間では、白い床の上でも分かるよう濃い赤と暗い縁にする
      g.fillStyle = voidBg ? `rgba(225,20,40,${pulse + 0.18})` : `rgba(220,16,24,${pulse + 0.14})`;
      for (const t of e.charge.tiles) g.fillRect(ox + t.x * ts + k, oy + t.y * ts + k, ts - 2 * k, ts - 2 * k);
      g.strokeStyle = voidBg ? 'rgba(130,0,20,0.9)' : 'rgba(70,0,6,0.9)'; g.lineWidth = 1.5 * k;
      for (const t of e.charge.tiles) g.strokeRect(ox + t.x * ts + 1.25 * k, oy + t.y * ts + 1.25 * k, ts - 2.5 * k, ts - 2.5 * k);
      g.strokeStyle = voidBg ? 'rgba(255,200,200,0.9)' : 'rgba(255,215,205,0.95)'; g.lineWidth = k;
      for (const t of e.charge.tiles) g.strokeRect(ox + t.x * ts + 3 * k, oy + t.y * ts + 3 * k, ts - 6 * k, ts - 6 * k);
    }
    // 床の危険（炎・氷・罠・雷）：色つきの印と、発動までにたけが動ける回数の数字。霧の中でも見える
    if (run.hazards && run.hazards.length) {
      const HC = { fire: [255, 110, 40], ice: [110, 210, 255], trap: [200, 90, 255], bolt: [255, 230, 80] };
      const hzOutline = !!(m.bg && D[m.bg] && D[m.bg].hazardOutline);   // フレイザードの部屋（氷と溶岩の絵）だけ
      g.textAlign = 'center'; g.font = `bold ${Math.round(ts * 0.42)}px sans-serif`;
      for (const h of run.hazards) {
        if (!run.explored[h.y * run.map.w + h.x]) continue;   // まだ見ていない場所の印は描かない（暗い所に数字だけ並ぶのを防ぐ）
        const c = HC[h.kind] || HC.fire, x = ox + h.x * ts, y = oy + h.y * ts, n = h.t - 1;
        g.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${(n <= 0 ? 0.55 : 0.28) + 0.12 * Math.sin(now / 140)})`;
        g.fillRect(x + k, y + k, ts - 2 * k, ts - 2 * k);
        g.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.95)`; g.lineWidth = k;
        g.strokeRect(x + 1.5 * k, y + 1.5 * k, ts - 3 * k, ts - 3 * k);
        if (hzOutline) { g.strokeStyle = 'rgba(15,10,20,0.85)'; g.strokeRect(x + 0.5 * k, y + 0.5 * k, ts - k, ts - k); }   // 氷・溶岩の絵の上でも分かる暗い外枠
        if (h.name === '魔法陣の炎') { // 大魔王バーンの魔法陣（マスの中だけに描く）
          g.strokeStyle = `rgba(255,200,120,${0.75 + 0.2 * Math.sin(now / 160)})`; g.lineWidth = k;
          g.beginPath(); g.arc(x + ts / 2, y + ts / 2, ts * 0.36, 0, Math.PI * 2); g.stroke();
          g.beginPath(); for (let i = 0; i <= 5; i++) { const t = i * 4 * Math.PI / 5 - Math.PI / 2 + now / 2000; const px = x + ts / 2 + Math.cos(t) * ts * 0.32, py = y + ts / 2 + Math.sin(t) * ts * 0.32; if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.stroke();
        }
        if (h.kind === 'trap') { g.strokeStyle = 'rgba(255,255,255,0.7)'; g.beginPath(); g.moveTo(x + ts * 0.3, y + ts * 0.3); g.lineTo(x + ts * 0.7, y + ts * 0.7); g.moveTo(x + ts * 0.7, y + ts * 0.3); g.lineTo(x + ts * 0.3, y + ts * 0.7); g.stroke(); }
        // 発動までの数字は、人物やボスの絵の上に描く（あとで1回だけ）
      }
      g.textAlign = 'left';
    }
    const shadow = (cx, cy, rw) => { g.fillStyle = 'rgba(0,0,0,0.38)'; g.beginPath(); g.ellipse(cx, cy, rw, rw * 0.32, 0, 0, Math.PI * 2); g.fill(); };
    // 謎の旅商人（たけの方を向く。見本に無い向きは左右反転で作った横向きだけ）
    const mc = run.merchant;
    if (mc && G.isVisible(run, mc.x, mc.y) && SP.art && SP.art.chars && SP.art.chars.merchant && SP.art.chars.merchant.front) {
      const a = SP.art.chars.merchant, dx = p.x - mc.x, dy = p.y - mc.y;
      const img = dy < 0 && Math.abs(dy) >= Math.abs(dx) ? a.back : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? a.sideR : a.side) : a.front;
      const sx = ox + mc.x * ts, sy = oy + mc.y * ts;
      shadow(sx + ts / 2, sy + ts * 0.9, ts * 0.32);
      RD.drawChar(g, img || a.front, sx + ts / 2, sy + ts - k, k, Math.floor(now / 700) % 2);
      // 話しかけられる印（金の袋のふきだし）
      const bx = sx + ts * 0.5, by = sy - ts * 0.72 + Math.sin(now / 300) * k;
      g.fillStyle = 'rgba(20,12,30,0.85)'; g.beginPath(); g.arc(bx, by, ts * 0.2, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#e2b23c'; g.lineWidth = k; g.stroke();
      g.fillStyle = '#ffe08a'; g.font = `bold ${Math.round(ts * 0.24)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('商', bx, by + k * 0.5); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }
    // 敵（奥の行から順に描く。大きなボスの絵が手前の敵を隠さない）
    for (const e of run.enemies.slice().sort((a, b) => a.y - b.y)) {
      if (!G.isVisible(run, e.x, e.y)) continue;
      // 化けているミミック：床のお宝（宝箱）と同じ見た目（HPの棒・状態の印も出さない）
      if (e.disguised) {
        const sx = ox + e.x * ts, sy = oy + e.y * ts, ci = SP.chestIcon(ts);
        if (ci) { g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.ellipse(sx + ts / 2, sy + ts * 0.82, ts * 0.42, ts * 0.09, 0, 0, Math.PI * 2); g.fill(); g.drawImage(ci, sx, sy + Math.round(ts * 0.06), ts, ts); }
        else g.drawImage(SP.tiles.chest[0], sx, sy, ts, ts);
        continue;
      }
      const ep = lerpPos('e' + e.id, e.x, e.y, now);
      let sx = Math.round(ox + ep.x * ts), sy = Math.round(oy + ep.y * ts);
      const l = lungeOffset(e.id, now, ts);
      sx += l[0]; sy += l[1];
      // 生き物ごとの動き（実際にマスを移動している間だけ。待機中は動かない＝ターンも進まない）
      const ea = anims['e' + e.id], emov = ea && now - ea.t0 < ea.dur, et = emov ? (now - ea.t0) / ea.dur : 0;
      const kind = D.ENEMIES[e.type].sprite;
      // 竜魔神バランのギガブレイク：突進の演出の間は、演出の時間で始まり → 止まる所へ一気に動く（ゲームの位置はもう止まった所）
      const gd = kind === 'dragonbaran' ? RD.fx.find((f) => f.t === 'gigaDash' && f.id === e.id && now - f.t0 < f.dur) : null;
      if (gd) { const t = Math.min(1, (now - gd.t0) / gd.move); sx = Math.round(ox + (gd.from.x + (gd.to.x - gd.from.x) * t) * ts); sy = Math.round(oy + (gd.from.y + (gd.to.y - gd.from.y) * t) * ts); }
      if (emov && kind === 'frog') sy -= Math.round(Math.sin(et * Math.PI) * ts * 0.28);              // 蛙：短い跳躍
      else if (emov && kind === 'turtle') { sx += Math.round(Math.sin(et * Math.PI * 4) * k); sy -= (Math.floor(et * 4) % 2) * Math.round(k); }   // 亀：のそのそ足運び
      else if (emov && (kind === 'monkey' || kind === 'thief')) sy -= (Math.floor(et * 4) % 2) * Math.round(k * 2);  // 猿：軽い足運び
      const aim = RD.fx.find((f) => f.t === 'aim' && f.id === e.id && now - f.t0 < f.dur);
      if (aim) { const a = (now - aim.t0) / aim.dur, s = a < 0.6 ? -a / 0.6 : -(1 - a) / 0.4; sx += Math.round(aim.dx * s * ts * 0.12); sy += Math.round(aim.dy * s * ts * 0.12) - Math.round(k * 2 * (a < 0.6 ? 1 : 0)); }   // 吹き矢の構え：のけぞって狙う
      const frames = SP.enemyFrames(kind);
      let img = frames[e.sleep ? 0 : (Math.floor(now / (D.ENEMIES[e.type].ai === 'fast' ? 160 : 420) + e.id) % frames.length)];
      /* 通常の敵15種の技のコマ（見た目だけ。判定はゲーム側で1回だけ済んでいる）：
       * 予告中（e.charge）は「技の準備」、技の演出（RD.fx の eact：攻撃・射撃・大技の発動・盗み・回復）の間は「準備 → 発動」 */
      const eact = RD.fx.find((f) => f.t === 'eact' && f.id === e.id && f.x === e.x && f.y === e.y && now - f.t0 - (f.delay || 0) >= 0 && now - f.t0 - (f.delay || 0) < f.dur);
      if (e.charge && !e.sleep && SP.enemyAction(kind, 'prep')) img = SP.enemyAction(kind, 'prep', SP.enemyFlip(kind, (G.DIRS[e.dir] || [0])[0]));
      else if (eact && SP.enemyAction(kind, 'prep')) img = SP.enemyAction(kind, now - eact.t0 - (eact.delay || 0) < eact.prep ? 'prep' : 'act', eact.flip);
      // 防御中（あくまのきし e.guard）：防御のポーズ。盾をたけの方へ向ける。防御が終われば待機に戻る
      else if (e.guard > 0 && SP.enemyAction(kind, 'guard')) img = SP.enemyAction(kind, 'guard', SP.enemyFlip(kind, Math.sign(p.x - e.x) || (G.DIRS[e.dir] || [0])[0], 'guard'));
      // 天地魔闘の構え（e.stance）：専用のポーズの絵（待機の絵と同じ大きさ・足元）。構えが終われば e.stance が 0 になり、待機の絵に戻る（読み込み直しでも同じ）
      if (e.stance > 0 && SP.bossPose(kind, 'stance')) img = SP.bossPose(kind, 'stance');
      // 竜魔神バランの技のポーズ：ギガブレイクの溜め（剣を頭上に）→ 突進・斬撃（突進の演出の間。左へは反転）、ドルオーラの構え（予告から放ち終わるまで）
      if (kind === 'dragonbaran') {
        const fire = RD.fx.some((f) => f.t === 'dbDoruora' && f.id === e.id && now - f.t0 < f.dur);
        const gs = RD.fx.find((f) => f.t === 'gigaSweep' && f.id === e.id && now - f.t0 < f.dur);   // なぎ払い：たけの方を向く（真上・真下はそのまま左向き）
        // 突進の向き：真上・真下は背面・正面の絵、横・斜めは横向きの絵（左へは反転）
        const dashPose = (d) => d[0] === 0 && d[1] > 0 ? 'dashDown' : d[0] === 0 && d[1] < 0 ? 'dashUp' : d[0] < 0 ? 'dashL' : 'dash';
        const dp = gd ? dashPose(gd.dir) : gs ? (gs.dir[0] > 0 ? 'sweepR' : 'sweep') : e.charge && e.charge.fx === 'giga' ? 'sword' : (e.charge && e.charge.fx === 'doruora') || fire ? 'doruora' : null;
        if (dp && SP.bossPose(kind, dp)) img = SP.bossPose(kind, dp);
      }
      const hit = hitFx(e.x, e.y, 'enemy', now);
      const big = (img.logical || img.width) / TILE;   // 細かく持っている絵（隠しダンジョンの強敵・通常の敵15種）は枠の大きさで（占有は1マスのまま）
      if (img.logical && !img.sheet) { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; }   // 通常の敵15種は最近傍（ドット絵のまま）
      const dw = ts * big;
      // 絵の上端：コマの足元（footY）があれば、たけと同じ足元の高さ（マスの下端の1ドット上）にそろえる
      const ty0 = img.footY ? sy + ts - k - dw * img.footY / img.height : sy + ts - dw;
      const bodyTop = img.sheet ? sy + ts - k - img.bodyH * k : sy + ts - dw;   // 本体のてっぺん（「！」・状態の印の位置）
      const isClone = !!D.ENEMIES[e.type].clone;
      // ボスの立っているマス（当たり判定）を足元の円で示す
      const rare = !!D.ENEMIES[e.type].rare;   // レア敵（メタルキング）：大きな絵（約2×2マス）でも、立っているマス（当たり判定）が分かるよう足元に輪
      if (e.boss || isClone || rare) {
        g.strokeStyle = e.boss || rare ? 'rgba(255,214,90,0.85)' : 'rgba(255,214,90,0.5)'; g.lineWidth = k * 1.5;
        g.beginPath(); g.ellipse(sx + ts / 2, sy + ts * 0.82, ts * 0.46, ts * 0.17, 0, 0, Math.PI * 2); g.stroke();
      }
      // 分身には影がない（観察すると本体が分かる手がかり）。ゆらゆらと透ける
      if (!isClone) shadow(sx + ts / 2, sy + ts * 0.9, ts * 0.32 * (img.sheet ? (img.bodyH > 32 ? 1.15 : 0.8) : Math.min(big, 1.4)));
      let shake = hit ? Math.round(Math.sin(now / 20) * k * 2) : 0;
      // 見本のボスの絵：待機は1ドットの上下動、攻撃予告は小刻みに震えて赤く点滅
      let lift = 0;
      if (img.art) {
        if (e.charge) shake += Math.round(Math.sin(now / 35) * k);
        else if (!hit && !e.sleep && !img.sheet) lift = (Math.floor(now / 520 + e.id) % 2) * Math.round(k);   // 待機の2コマがある絵は上下させない
      }
      // 天地魔闘の構えの間：控えめな光（tenchi_mato の 00）を体の後ろに
      if (e.stance > 0 && TS.FX && TS.FX.stanceGlow) TS.FX.stanceGlow(g, sx + ts / 2, ty0 + dw * 0.55, ts, k, now);
      if (kind === 'dragonbaran' && TS.FX && TS.FX.dragonBack) TS.FX.dragonBack(g, e, sx + ts / 2, sy + ts, ts, k, now);   // 竜闘気の炎（体の後ろ）
      if (rare && e.charge && TS.FX && TS.FX.ionaAura) TS.FX.ionaAura(g, sx + ts / 2, ty0 + dw * 0.55, ts, now);   // イオナズンの予告中：魔力の光
      if (isClone) g.globalAlpha = 0.78 + 0.18 * Math.sin(now / 160 + e.id);
      g.drawImage(img, sx + (ts - dw) / 2 + shake, ty0 - lift, dw, dw);
      g.globalAlpha = 1;
      if (img.art && e.charge) { g.globalAlpha = 0.25 + 0.25 * Math.sin(now / 120); g.drawImage(SP.tinted(img, '#ff2a2a'), sx + (ts - dw) / 2 + shake, ty0 - lift, dw, dw); g.globalAlpha = 1; }
      if (kind === 'dragonbaran' && TS.FX && TS.FX.dragonFront) TS.FX.dragonFront(g, e, sx + ts / 2, sy + ts, ts, k, now);   // 技の溜め・竜闘気の炎の手前側
      if (isClone && G.hasCharm(run, 'truesight')) badge(g, '幻', sx + ts / 2, sy + ts - dw * 0.55, ts, k, '#c8f0ff', '#102040');
      if (hit) { g.globalAlpha = img.art ? 0.65 : 0.6; if (img.art) g.drawImage(SP.tinted(img, '#ffffff'), sx + (ts - dw) / 2 + shake, ty0, dw, dw); else { g.globalCompositeOperation = 'lighter'; g.drawImage(img, sx + (ts - dw) / 2 + shake, sy + ts - dw, dw, dw); g.globalCompositeOperation = 'source-over'; } g.globalAlpha = 1; }
      g.imageSmoothingEnabled = false;
      if (e.charge) badge(g, '！', sx + ts / 2, bodyTop - ts * 0.05, ts, k, '#ff5050', '#400');
      else if (e.rest > 0) { g.font = `bold ${Math.round(ts * 0.3)}px sans-serif`; g.fillStyle = '#bde0ff'; g.fillText('…', sx + ts * 0.65, sy + ts * 0.2); }
      // 状態異常のしるし（眠り＝月、鈍足＝砂時計）。頭の上に横に並べ、重ならないようにする
      const st = [];
      if (e.sleep > 0) st.push('sleep');
      if (e.slow > 0) st.push('slow');
      if (e.guard > 0 && !SP.enemyAction(kind, 'guard')) st.push('guard');   // 防御のポーズの絵が無いときだけ、盾の印
      if (st.length) RD.drawStatus(g, st, sx + ts / 2, img.sheet ? bodyTop - ts * 0.18 : sy + ts - dw * (img.art ? 0.78 : 0.95) - ts * 0.18, k, now);
      if (e.hp < e.maxhp && !e.boss) {
        g.fillStyle = '#000'; g.fillRect(sx + 2 * k, sy + ts - 3 * k, ts - 4 * k, 3 * k);
        g.fillStyle = '#ff5050'; g.fillRect(sx + 2 * k, sy + ts - 3 * k, Math.max(1, (ts - 4 * k) * e.hp / e.maxhp), 2 * k);
      }
    }
    // 人物・道具・ボスの絵に隠れた床の予告は、枠をもう一度上から描く（敵や道具と重なっても範囲が分かるように）
    if (tele.length) {
      g.lineWidth = k * 1.5;
      g.strokeStyle = `rgba(255,60,60,${0.6 + 0.3 * Math.sin(now / 120)})`;
      for (const e of tele) for (const t of e.charge.tiles) g.strokeRect(ox + t.x * ts + 2 * k, oy + t.y * ts + 2 * k, ts - 4 * k, ts - 4 * k);
    }
    // 大きなボスの絵に隠れた床の危険の印も、枠をもう一度上から描く
    if (run.enemies.some((e) => e.boss)) {
      g.lineWidth = k * 1.5;
      if (run.hazards && run.hazards.length) for (const h of run.hazards) { if (!run.explored[h.y * run.map.w + h.x]) continue; g.strokeStyle = 'rgba(255,240,200,0.7)'; g.strokeRect(ox + h.x * ts + 2 * k, oy + h.y * ts + 2 * k, ts - 4 * k, ts - 4 * k); }
    }
    // 床の危険の数字（発動までにたけが動ける回数）：マスの中央に1回だけ、絵の上に描く
    if (run.hazards && run.hazards.length) {
      g.textAlign = 'center'; g.font = `bold ${Math.round(ts * 0.38)}px sans-serif`;
      for (const h of run.hazards) {
        if (!run.explored[h.y * run.map.w + h.x]) continue;
        const x = ox + h.x * ts + ts / 2, y = oy + h.y * ts + ts * 0.66, n = String(Math.max(0, h.t - 1));
        g.lineWidth = k * 2.5; g.strokeStyle = '#1a0a10'; g.strokeText(n, x, y); g.fillStyle = '#ffffff'; g.fillText(n, x, y);
      }
      g.textAlign = 'left';
    }
    // たけ（歩くと足踏み、攻撃でポーズ、ダメージで揺れる）
    {
      const l = lungeOffset('p', now, ts);
      // 8方向：ななめは左右の横向きの絵を使う（ななめ専用の絵は無い）
      const set0 = SP.s.take[G.faceOf(p.dir)] || SP.s.take.down;
      const set = set0.art && set0.nw && !G.equipped(run.bag, 'weapon') ? set0.nw : set0;   // 武器なしは剣のない絵
      const atkFx = RD.fx.find((f) => f.t === 'patk' && now - f.t0 < f.dur);
      const attacking = !!atkFx || RD.fx.some((f) => f.t === 'lunge' && f.id === 'p' && now - f.t0 < 180);
      const pa = anims.p, moving = !!pa && now - pa.t0 < pa.dur;
      const walking = moving;
      const flying = G.sets(run).all3;
      // 3点セット：滑空（2026年11月4日）。移動中は歩きのコマを使わず（足を動かさない）、進む向きへ少し傾けて滑るように。
      //  傾きは短くなめらかに変え、止まると元の姿勢へ。上下の揺れ（浮遊）は止まっている間だけ。見た目だけ（位置・速さ・判定は変えない）
      const G2 = RD.glide || (RD.glide = { ang: 0, t: now, until: 0, dx: 0 });
      if (moving) { G2.until = now + 140; G2.dx = Math.sign(pa.x - pa.fx); }   // 連続の移動（ダッシュ）の切れ目で姿勢が戻りすぎないよう、少し保つ
      const gliding = flying && now < G2.until && !atkFx;
      const target = gliding ? G2.dx * RD.GLIDE.tilt * Math.PI / 180 : 0;   // 横・ななめの移動だけ傾ける。真上・真下は向きの絵のまま
      G2.ang += (target - G2.ang) * (1 - Math.exp(-Math.max(0, now - G2.t) / RD.GLIDE.ease)); G2.t = now;
      if (!flying) G2.ang = 0;
      let img;
      // 飛行のポーズは滑空中（移動中）だけ。止まって浮いている間は今までどおりの立ち絵（2026年11月4日のご指示）。どちらも足は動かさない
      if (flying && set.art && set.idle && !atkFx) img = gliding ? (set.fly || set.idle) : set.idle;
      else if (set.art && set.idle) img = atkFx ? RD.attackFrame(set, (now - atkFx.t0) / atkFx.dur) : RD.walkFrame(set, moving, moving ? (now - pa.t0) / pa.dur : 0, RD.stepCount || 0);
      else img = attacking ? set.atk : flying ? set.walk[0] : set.walk[walking ? (Math.floor(now / 85) % 4) : (Math.floor(now / 600) % 2 ? 0 : 2)];
      const hurt = hitFx(p.x, p.y, 'player', now);
      // 浮かせる高さ：滑空中は一定、止まっている間だけ小さくゆっくり上下（揺れは止まった瞬間から少しずつ戻す）
      const bobAmt = gliding ? 0 : Math.min(1, (now - G2.until) / 300);
      const fly = flying ? Math.round((5 + Math.sin(now / 420) * 1.5 * Math.max(0, bobAmt)) * k) : 0;
      const sx = Math.round(ox + pp.x * ts + l[0] + (hurt ? Math.sin(now / 18) * k * 2 : 0)), sy = Math.round(oy + pp.y * ts + l[1]) - fly;
      shadow(sx + ts / 2, sy + fly + ts * 0.92, ts * (fly ? 0.24 : 0.3));
      // 見本から作った絵（52×64、足元そろえ）は1マスより背が高いので、足元をマスの下端に合わせて描く
      // 変身中（D.FORMS）：そのボスの絵（今ある絵をそのまま。足元をマスの下端に）。判定・位置は同じ
      const fmS = run.form && D.FORMS[run.form] && D.FORMS[run.form].sprite;
      // 向きの絵があればそれを使う（上＝後ろ向き、左右・斜め＝横向き。下は今までの正面の絵）
      const fmD = fmS && G.DIRS[p.dir], fmPose = fmD ? (fmD[0] === 0 && fmD[1] < 0 ? 'back' : fmD[0] < 0 ? 'side' : fmD[0] > 0 ? 'sideR' : null) : null;
      // 大技のギガブレイク（突進の演出の間）：突進のポーズ（真上・真下は背面・正面、横・斜めは横向き。左へは反転）
      const pgd = fmS === 'dragonbaran' && RD.fx.find((f) => f.t === 'gigaDash' && f.id === 'p' && now - f.t0 < f.dur);
      const dashP = pgd ? (pgd.dir[0] === 0 && pgd.dir[1] > 0 ? 'dashDown' : pgd.dir[0] === 0 && pgd.dir[1] < 0 ? 'dashUp' : pgd.dir[0] < 0 ? 'dashL' : 'dash') : null;
      const fmImg = fmS && ((dashP && SP.bossPose(fmS, dashP)) || (fmPose && SP.bossPose(fmS, fmPose)) || (SP.enemyFrames(fmS) || [])[0]);
      const drawP0 = fmImg ? () => {
        const dw = ts * (fmImg.logical || fmImg.width) / 32, ty = fmImg.footY ? sy + ts - k - dw * fmImg.footY / fmImg.height : sy + ts - dw;
        if (fmImg.logical) { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; }
        g.drawImage(fmImg, sx + (ts - dw) / 2, ty, dw, dw); g.imageSmoothingEnabled = false;
      } : () => set.art ? RD.drawChar(g, img, sx + ts / 2, sy + ts - k, k, 0) : g.drawImage(img, sx, sy, ts, ts);
      // 傾け：体の中心（足元から体の高さの半分ほど上）を軸に回す（足元・位置がずれない）
      const drawP = () => {
        if (Math.abs(G2.ang) < 0.002) { drawP0(); return; }
        const pcx = sx + ts / 2, pcy = set.art ? sy + ts - k - RD.GLIDE.center * k : sy + ts / 2;
        g.save(); g.translate(pcx, pcy); g.rotate(G2.ang); g.translate(-pcx, -pcy); drawP0(); g.restore();
      };
      // 帰還口から帰る演出（portalgo）：光の柱の間に、たけが薄くなる
      const pgo = RD.fx.find((f) => f.t === 'portalgo'), pgt = pgo ? (now - pgo.t0) / 1000 : 0;
      if (pgo) g.globalAlpha = pgt < 0.25 ? 1 : Math.max(0.12, 1 - (pgt - 0.25) / 0.4 * 0.88);
      drawP();
      g.globalAlpha = 1;
      if (pgo) RD.drawPortalPillar(g, sx + ts / 2, sy + ts * 0.86, ts, k, pgt, now);
      if (hurt) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.55; drawP(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
      // たけの状態異常のしるし（毒＝しずく、拘束＝鎖）
      { const st = []; if (p.poison) st.push('poison'); if (p.bound > 0) st.push('bound'); if (st.length) RD.drawStatus(g, st, sx + ts / 2, sy + ts - (set.art ? 66 : 34) * k, k, now); }
      if (p.bound > 0) { // 拘束：闇の糸
        g.strokeStyle = 'rgba(190,150,255,0.9)'; g.lineWidth = k * 1.5;
        for (let i = 0; i < 3; i++) { g.beginPath(); g.ellipse(sx + ts / 2, sy + ts * (0.45 + i * 0.16), ts * 0.36, ts * 0.08, 0.2 * Math.sin(now / 200 + i), 0, Math.PI * 2); g.stroke(); }
      }
      // 向きのマーカー（向き変更中は目の前のマスも光らせる）
      const [ddx, ddy] = G.DIRS[p.dir];
      if (RD.facingMode) {
        g.strokeStyle = `rgba(150,210,255,${0.6 + 0.3 * Math.sin(now / 150)})`; g.lineWidth = 2 * k;
        g.strokeRect(sx + ddx * ts + 2 * k, sy + ddy * ts + 2 * k, ts - 4 * k, ts - 4 * k);
      }
      let dx = ddx, dy = ddy;
      const len = Math.hypot(dx, dy); dx /= len; dy /= len;
      const cx = sx + ts / 2 + dx * ts * 0.58, cy = sy + ts / 2 + dy * ts * 0.58, a = RD.facingMode ? 4.5 : 3.4;
      g.beginPath();
      g.moveTo(cx + dx * a * k, cy + dy * a * k);
      g.lineTo(cx - dy * a * 0.85 * k - dx * a * 0.6 * k, cy + dx * a * 0.85 * k - dy * a * 0.6 * k);
      g.lineTo(cx + dy * a * 0.85 * k - dx * a * 0.6 * k, cy - dx * a * 0.85 * k - dy * a * 0.6 * k);
      g.closePath();
      g.lineWidth = k; g.strokeStyle = '#1a1030'; g.fillStyle = RD.facingMode ? '#9ad0ff' : '#fff6dc';
      g.fill(); g.stroke();
    }
    drawFx(g, now, ox, oy, ts, k);
    // ボスのHP
    // ボス戦が始まってから（部屋に入るまでは出さない）
    const boss = (!run.bossFight || run.bossFight.engaged) && run.enemies.find((e) => e.boss && (G.isVisible(run, e.x, e.y) || (run.fog > 0 && e.awake) || (run.bossFight && run.bossFight.engaged)));
    // 最後の試練の間（ボス2体）：それぞれのHPを左右に並べる
    const bossBars = boss ? (run.trial ? run.enemies.filter((e) => e.boss) : [boss]) : [];
    bossBars.forEach((bb, i) => {
      const n = bossBars.length, bw = n > 1 ? W * 0.44 : W * 0.6, bx = n > 1 ? W * (i ? 0.53 : 0.03) : (W - bw) / 2, by = H - 14 * dpr;
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(bx - 2 * dpr, by - 16 * dpr, bw + 4 * dpr, 26 * dpr);
      g.fillStyle = '#fff'; g.font = `bold ${11 * dpr}px sans-serif`; g.textAlign = 'center';
      g.fillText(D.ENEMIES[bb.type].name, bx + bw / 2, by - 4 * dpr); g.textAlign = 'left';
      g.fillStyle = '#400'; g.fillRect(bx, by, bw, 6 * dpr);
      g.fillStyle = '#ff6a3a'; g.fillRect(bx, by, bw * Math.max(0, bb.hp) / bb.maxhp, 6 * dpr);
    });
    if (S.settings.minimap) drawMinimap(g, run, W, H, dpr, S.settings.minimap === 2);
  };

  /* 状態異常のしるし：色だけでなく形で区別する小さなアイコン（9×9ドットの丸い台の上）。
   * sleep：三日月　slow：砂時計　poison：しずく　bound：鎖の輪。複数は横に並べる */
  RD.drawStatus = function (g, list, cx, cy, k, now) {
    const S = 10 * k, x0 = cx - (list.length * S) / 2 + S / 2;
    list.forEach((kind, i) => {
      const x = Math.round(x0 + i * S), y = Math.round(cy + (kind === 'sleep' ? Math.sin(now / 400) * k : 0));
      g.fillStyle = 'rgba(16,10,28,0.85)'; g.beginPath(); g.arc(x, y, 4.6 * k, 0, Math.PI * 2); g.fill();
      g.lineWidth = Math.max(1, k * 0.8);
      if (kind === 'sleep') {
        g.fillStyle = '#ffe9a0'; g.beginPath(); g.arc(x, y, 3 * k, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(16,10,28,1)'; g.beginPath(); g.arc(x + 1.4 * k, y - 0.9 * k, 2.5 * k, 0, Math.PI * 2); g.fill();
      } else if (kind === 'slow') {
        g.strokeStyle = '#d8c0ff'; g.beginPath(); g.moveTo(x - 2.4 * k, y - 3 * k); g.lineTo(x + 2.4 * k, y - 3 * k); g.lineTo(x - 2.4 * k, y + 3 * k); g.lineTo(x + 2.4 * k, y + 3 * k); g.closePath(); g.stroke();
        g.fillStyle = '#ffd890'; g.fillRect(x - 1.4 * k, y + 1.4 * k, 2.8 * k, 1.2 * k);
      } else if (kind === 'poison') {
        g.fillStyle = '#a8f070'; g.beginPath(); g.moveTo(x, y - 3.2 * k); g.quadraticCurveTo(x + 3 * k, y + 0.5 * k, x, y + 3 * k); g.quadraticCurveTo(x - 3 * k, y + 0.5 * k, x, y - 3.2 * k); g.fill();
        g.fillStyle = '#5a2a8a'; g.fillRect(x - 0.6 * k, y - 0.2 * k, 1.2 * k, 1.6 * k);
      } else if (kind === 'guard') {   // 盾
        g.fillStyle = '#9ad0ff'; g.beginPath(); g.moveTo(x - 3 * k, y - 3 * k); g.lineTo(x + 3 * k, y - 3 * k); g.lineTo(x + 3 * k, y); g.lineTo(x, y + 3.4 * k); g.lineTo(x - 3 * k, y); g.closePath(); g.fill();
      } else if (kind === 'bound') {
        g.strokeStyle = '#c8a8ff'; g.beginPath(); g.ellipse(x - 1.4 * k, y, 1.8 * k, 1.2 * k, 0, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.ellipse(x + 1.4 * k, y, 1.8 * k, 1.2 * k, 0, 0, Math.PI * 2); g.stroke();
      }
    });
  };
  function badge(g, text, x, y, ts, k, col, stroke) {
    g.font = `bold ${Math.round(ts * 0.5)}px sans-serif`; g.textAlign = 'center';
    g.lineWidth = k * 2; g.strokeStyle = stroke; g.strokeText(text, x, y);
    g.fillStyle = col; g.fillText(text, x, y); g.textAlign = 'left';
  }
  function hitFx(x, y, target, now) {
    return RD.fx.some((f) => { const age = now - f.t0 - (f.delay || 0); return f.t === 'flash' && f.target === target && (target === 'player' || (f.x === x && f.y === y)) && age >= 0 && age < (f.dur || 200); });
  }
  function lungeOffset(id, now, ts) {
    for (const f of RD.fx) {
      // たけの通常攻撃：構え（少し引く）→ 踏み込み → 元の位置へ。見た目だけでマスは動かない
      if (f.t === 'patk' && id === 'p') {
        const a = (now - f.t0) / f.dur;
        if (a < 0 || a >= 1) continue;
        const s = a < 0.25 ? -0.08 * (a / 0.25) : a < 0.5 ? -0.08 + 0.43 * ((a - 0.25) / 0.25) : 0.35 * (1 - (a - 0.5) / 0.5) * (1 - (a - 0.5) / 0.5);
        return [f.dx * s * ts, f.dy * s * ts];
      }
      if (f.t !== 'lunge' || f.id !== id) continue;
      const a = (now - f.t0 - (f.delay || 0)) / 140;   // delay：技の準備のコマのあとに踏み込む（通常の敵15種）
      if (a < 0 || a >= 1) continue;
      const s = Math.sin(a * Math.PI) * ts * 0.3;
      return [f.dx * s, f.dy * s];
    }
    return [0, 0];
  }

  function drawFx(g, now, ox, oy, ts, k) {
    RD.fx = RD.fx.filter((f) => now - f.t0 - (f.delay || 0) < (f.dur || 800));
    const view = { ox, oy, ts, k, now };
    for (const f of RD.fx) {
      const age = now - f.t0 - (f.delay || 0);
      if (age < 0) continue;                       // 遅れて始まる演出（斬撃のあとに出る数字など）
      const a = age / (f.dur || 800);
      if (TS.FX && TS.FX.draw[f.t]) { TS.FX.draw[f.t](g, f, a, view); continue; }
      if (f.t === 'num') {
        // ダメージなどの数字：小さめで、敵の頭の上へ短く浮かぶ（敵の姿や予告を長く隠さない）
        g.font = `bold ${Math.round(ts * (f.small ? 0.26 : 0.36))}px sans-serif`;
        g.textAlign = 'center';
        const x = ox + (f.x + 0.5) * ts + (f.dx || 0) * ts, y = oy + f.y * ts - ts * 0.1 - a * ts * 0.45;
        g.globalAlpha = a < 0.7 ? 1 : (1 - a) / 0.3;
        g.lineWidth = k * 3; g.strokeStyle = '#000'; g.strokeText(f.text, x, y);
        g.fillStyle = f.color || '#fff'; g.fillText(f.text, x, y);
        g.textAlign = 'left'; g.globalAlpha = 1;
      } else if (f.t === 'thrown') {
        // 投げた道具：絵が直線に飛び、少し回りながら弧を描く
        const d = D.ITEMS[f.id]; if (!d) continue;
        const img = SP.iconFor(d), sz = Math.round(ts * 0.6);
        const x = ox + (f.from.x + (f.to.x - f.from.x) * a + 0.5) * ts, y = oy + (f.from.y + (f.to.y - f.from.y) * a + 0.5) * ts - Math.sin(a * Math.PI) * ts * 0.35;
        g.save(); g.imageSmoothingEnabled = false; g.translate(Math.round(x), Math.round(y)); g.rotate(a * Math.PI * 2);
        g.drawImage(img, -sz / 2, -sz / 2, sz, sz); g.restore();
      } else if (f.t === 'bolt') {
        g.globalAlpha = 1 - a;
        g.strokeStyle = '#fff36a'; g.lineWidth = k * 4;
        g.beginPath();
        g.moveTo(ox + (f.from.x + 0.5) * ts, oy + (f.from.y + 0.5) * ts);
        const n = 6;
        for (let i = 1; i <= n; i++) {
          const tx = f.from.x + (f.to.x - f.from.x) * i / n, ty = f.from.y + (f.to.y - f.from.y) * i / n;
          const j = (i < n) ? (Math.random() - 0.5) * ts * 0.4 : 0;
          g.lineTo(ox + (tx + 0.5) * ts + j, oy + (ty + 0.5) * ts + j);
        }
        g.stroke(); g.globalAlpha = 1;
      } else if (f.t === 'dart') {
        const x = f.from.x + (f.to.x - f.from.x) * Math.min(1, a * 2), y = f.from.y + (f.to.y - f.from.y) * Math.min(1, a * 2);
        if (a < 0.5) { g.fillStyle = f.color || '#f0e0b0'; g.fillRect(ox + (x + 0.5) * ts - 3 * k, oy + (y + 0.5) * ts - k, 6 * k, 3 * k); }
      } else if (f.t === 'burst') { // 攻撃が発動したマス
        const col = f.kind === 'ice' ? '170,230,255' : f.kind === 'bolt' ? '255,240,120' : f.kind === 'trap' ? '220,150,255' : '255,200,120';
        g.fillStyle = `rgba(${col},${0.75 * (1 - a)})`;
        const pad = ts * 0.15 * a;
        for (const t of f.tiles) g.fillRect(ox + t.x * ts + pad, oy + t.y * ts + pad, ts - pad * 2, ts - pad * 2);
      } else if (f.t === 'bossdie') { // ボスの撃破：白く光りながら床へ沈んで消え、光の粒が立ちのぼる
        const fr = SP.s.enemy[f.sprite]; if (!fr) continue;
        const img = fr[0], dw = ts * (img.logical || img.width) / TILE, x = ox + (f.x + 0.5) * ts - dw / 2, foot = oy + (f.y + 1) * ts, top = foot - dw;
        g.save(); g.beginPath(); g.rect(x - ts, top - ts, dw + 2 * ts, foot - top + ts); g.clip();
        const sink = a * a * dw * 0.55;
        g.globalAlpha = Math.max(0, 1 - a * 1.1); g.drawImage(img, x, top + sink, dw, dw);
        g.globalAlpha = Math.max(0, 1 - a) * (0.5 + 0.5 * Math.abs(Math.sin(a * 18))); g.drawImage(SP.tinted(img, '#ffffff'), x, top + sink, dw, dw);
        g.restore(); g.globalAlpha = 1;
        g.fillStyle = '#ffe8a0';
        for (let i = 0; i < 14; i++) { const h = (i * 97) % 100 / 100, px = x + dw * (0.2 + 0.6 * h), py = foot - ts * 0.3 - a * ts * (1 + h * 1.5); g.globalAlpha = Math.max(0, 1 - a); g.fillRect(px, py, 3 * k, 3 * k); }
        g.globalAlpha = 1;
      } else if (f.t === 'sparkle') {
        g.fillStyle = f.color || '#9effa0';
        for (let i = 0; i < 8; i++) {
          const ang = i / 8 * Math.PI * 2 + a * 3;
          const r = ts * (0.2 + a * 0.4);
          g.globalAlpha = 1 - a;
          g.fillRect(ox + (f.x + 0.5) * ts + Math.cos(ang) * r - k, oy + (f.y + 0.5) * ts + Math.sin(ang) * r - a * ts * 0.3 - k, 3 * k, 3 * k);
        }
        g.globalAlpha = 1;
      } else if (f.t === 'blast') {
        g.globalAlpha = Math.max(0, 0.8 - a);
        g.fillStyle = '#ffd0a0';
        for (const t of f.tiles) g.fillRect(ox + t.x * ts, oy + t.y * ts, ts, ts);
        g.globalAlpha = 1;
      } else if (f.t === 'banner') {
        g.font = `bold ${Math.round(ts * 0.5)}px sans-serif`;
        g.textAlign = 'center';
        const x = ox + (f.x + 0.5) * ts, y = oy + f.y * ts - ts * 0.2 - a * ts * 0.4;
        g.globalAlpha = Math.min(1, 2 - a * 2);
        g.lineWidth = k * 3; g.strokeStyle = '#3a2000'; g.strokeText(f.text, x, y);
        g.fillStyle = f.color || '#ffe04a'; g.fillText(f.text, x, y);
        g.globalAlpha = 1; g.textAlign = 'left';
      }
    }
  }

  function drawMinimap(g, run, W, H, dpr, large) {
    const m = run.map;
    const c = large ? Math.floor(Math.min((W - 16 * dpr) / m.w, (H - 16 * dpr) / m.h)) : Math.max(2, Math.floor(Math.min(W * 0.4 / m.w, H * 0.3 / m.h)));
    const mw = m.w * c, mh = m.h * c;
    const x0 = large ? Math.round((W - mw) / 2) : 6 * dpr, y0 = large ? Math.round((H - mh) / 2) : 6 * dpr;
    g.fillStyle = large ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.35)';
    g.fillRect(x0 - 3 * dpr, y0 - 3 * dpr, mw + 6 * dpr, mh + 6 * dpr);
    g.fillStyle = 'rgba(160,220,255,0.55)';
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const i = y * m.w + x;
      if (run.explored[i] && m.tiles[i] !== DG.WALL) g.fillRect(x0 + x * c, y0 + y * c, c, c);
    }
    const dot = (pos, col, s) => { if (!pos) return; g.fillStyle = col; g.fillRect(x0 + pos.x * c - (s - 1) * c / 2, y0 + pos.y * c - (s - 1) * c / 2, c * s, c * s); };
    if (run.stairs && run.explored[run.stairs.y * m.w + run.stairs.x]) dot(run.stairs, '#ffffff', 1.6);
    if (run.returnPoint && run.explored[run.returnPoint.y * m.w + run.returnPoint.x]) dot(run.returnPoint, '#6ae0ff', 1.6);
    if (run.crack && !run.postMovie && run.explored[run.crack.y * m.w + run.crack.x]) dot(run.crack, '#d27bff', 1.6);
    if (run.portal) dot(run.portal, '#ffd84a', 1.8);
    for (const f of run.floorItems) if (run.explored[f.y * m.w + f.x]) dot(f, '#7cff7c', 1);
    for (const e of run.enemies) if (G.isVisible(run, e.x, e.y)) dot(e, '#ff4a4a', 1.2);
    // 気配察知：この階の生きている敵すべてに印（未探索の場所でも印だけ。地形は明かさない）
    if (run.sense === run.floor) for (const e of run.enemies) if (!G.isVisible(run, e.x, e.y)) {
      const x = x0 + e.x * c + c / 2, y = y0 + e.y * c + c / 2, r = Math.max(2, c * 0.8);
      g.strokeStyle = '#ff8a6a'; g.lineWidth = Math.max(1, c * 0.35); g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#ff5a4a'; g.fillRect(x - c * 0.4, y - c * 0.4, c * 0.8, c * 0.8);
    }
    dot(run.player, '#ffd84a', 1.6);
  }

  // ---------------- 村 ----------------
  const VL = () => TS.Village;
  let vcache = null;
  RD.villageLevels = function (V) {
    return {
      stage: V.stage,
      storage: V.storageLv || (V.stage >= 2 ? 2 : 1),
      smith: V.smithLv !== undefined ? V.smithLv : (V.stage >= 3 ? 1 : 0),
      diner: !!V.diner, museum: !!V.museum, decor: Object.assign({}, V.decor || {}),
      donated: Object.keys(V.donated || {}).length, cleared: !!V.cleared, legacy: !!V.legacyClear10,
      chapter: (V.story && V.story.chapter) || 1, ending: !!(V.story && V.story.endingDone), legacy30: !!V.legacyClear30,
      gateOpen: !!(V.story && V.story.defeated && V.story.defeated.truevearn && V.story.defeated.dragonbaran),   // 最後の試練の間の扉が開いた（光る）
      pickups: TS.Game.villagePickups ? TS.Game.villagePickups(V) : [],   // 村で拾える品（拾うと消える）
    };
  };

  /* 人物の絵（見本から作った 52×64 の絵）を、足元 (fx, fy) にそろえて描く。k：1ドットの大きさ */
  // 3点セットの滑空の傾き：tilt＝横移動の傾き（度）、ease＝傾きが変わる速さ（ミリ秒。小さいほど速い）、center＝回す軸の足元からの高さ（ドット）
  RD.GLIDE = { tilt: 20, ease: 55, center: 28 };
  RD.drawChar = function (g, img, fx, fy, k, bob) {
    const B = (TS.ASSETS && TS.ASSETS.charBox) || { w: 52, h: 64, foot: 62 };
    g.drawImage(img, Math.round(fx - B.w / 2 * k), Math.round(fy - (B.foot + (bob || 0)) * k), Math.round(img.width * k), Math.round(img.height * k));
  };

  /* 村（歩ける1画面）。地面の1枚の上に、建物・木・小物・人物を足元の高さ順に重ねる。
   * W：たけの位置と向き（UI が動かす）。戻り値：タップ判定用の範囲と、画面の座標→マスの変換 */
  let rmq = null;
  /* 噴水の水流と波紋（ZIP take-sai-fountain-endgame-v1 の fountain-overlay.js の描き方と数値をそのまま移したもの）。
   * 世界の座標で描く（カメラの位置 ox・oy と倍率 k は、ここで1回だけかける）。時間は描画ループの now（新しいタイマーは作らない）。
   * 波紋：外側の水盤の楕円で切り抜き、さらに噴水の絵の「外側の水面」の点だけに残す（段の石・前の石縁には出ない＝石縁が手前）。
   * 動きを減らす設定では、水流の伸び縮みと波紋を止める（水流の絵は出す） */
  let fountainMask = null;
  function fountainWaterMask(img, seed) {
    if (fountainMask && fountainMask.img === img) return fountainMask.cv;
    const W = img.width, H = img.height, d = img.getContext('2d').getImageData(0, 0, W, H).data;
    const isWater = (i) => d[i * 4 + 3] > 0 && d[i * 4 + 1] > d[i * 4] + 25 && d[i * 4 + 2] > d[i * 4] + 15;
    const on = new Uint8Array(W * H), st = [seed[1] * W + seed[0]];
    while (st.length) { const i = st.pop(); if (on[i] || !isWater(i)) continue; on[i] = 1; const x = i % W, y = (i / W) | 0;
      if (x > 0) st.push(i - 1); if (x < W - 1) st.push(i + 1); if (y > 0) st.push(i - W); if (y < H - 1) st.push(i + W); }
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'), m = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) if (on[i]) m.data[i * 4 + 3] = 255;
    g.putImageData(m, 0, 0);
    fountainMask = { img, cv };
    return cv;
  }
  let rippleCv = null;
  function drawFountainFx(g, o, ox, oy, k, now) {
    const F = TS.ASSETS.village.decor.fountainFx, spray = SP.art.village.deco_fountain_spray;
    if (!F || !spray) return;
    const t = REDUCED() ? 0 : now / 1000, still = REDUCED();
    // 波紋（水盤の水面だけ）
    if (!still) {
      const S = k * 2, W = o.w, H = o.h;
      if (!rippleCv) rippleCv = document.createElement('canvas');
      if (rippleCv.width !== W * S || rippleCv.height !== H * S) { rippleCv.width = W * S; rippleCv.height = H * S; }
      const r = rippleCv.getContext('2d');
      r.setTransform(1, 0, 0, 1, 0, 0); r.globalCompositeOperation = 'source-over'; r.globalAlpha = 1; r.clearRect(0, 0, W * S, H * S);
      r.setTransform(S, 0, 0, S, 0, 0);
      const [cx, cy, rx, ry] = F.basin;
      r.save(); r.beginPath(); r.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); r.clip();
      r.strokeStyle = '#d4fbff'; r.lineWidth = Math.max(0.5, rx * 0.018);
      for (let i = 0; i < 3; i++) {
        const p = ((t * 0.55 + i / 3) % 1 + 1) % 1;
        r.globalAlpha = 0.24 * (1 - p);
        r.beginPath(); r.ellipse(cx, cy, rx * (0.18 + 0.8 * p), ry * (0.18 + 0.8 * p), 0, 0, Math.PI * 2); r.stroke();
      }
      r.restore();
      r.setTransform(1, 0, 0, 1, 0, 0); r.globalAlpha = 1; r.globalCompositeOperation = 'destination-in'; r.imageSmoothingEnabled = false;
      r.drawImage(fountainWaterMask(o.img, F.basinSeed), 0, 0, W * S, H * S);
      r.globalCompositeOperation = 'source-over';
      g.drawImage(rippleCv, Math.round(ox + o.x * k), Math.round(oy + o.y * k), W * k, H * k);
    }
    // 水流：下端中央を吹き出し口に。幅は水盤の幅×0.46、不透明度0.82、縦にだけ小さく伸び縮み
    const w = o.w * F.width, h = w * spray.height / spray.width, sy = 1 + (still ? 0 : 0.025 * Math.sin(t * 4));
    g.save();
    g.translate(ox, oy); g.scale(k, k);
    g.globalAlpha *= F.alpha; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.translate(o.x + F.nozzle[0], o.y + F.nozzle[1]); g.scale(1, sy);
    g.drawImage(spray, -w / 2, -h, w, h);
    g.restore();
  }
  const REDUCED = () => { try { if (!rmq) rmq = window.matchMedia('(prefers-reduced-motion: reduce)'); return rmq.matches; } catch (e) { return false; } };
  RD.drawVillage = function (canvas, V, now, W8) {
    const { g, W, H } = fit(canvas);
    const VLm = VL(), T = VLm.T;
    const lv = RD.villageLevels(V);
    const key = JSON.stringify(lv) + (SP.art && SP.art.ready ? '/art' : '');   // 素材の絵が読み込めたら作り直す
    if (!vcache || vcache.key !== key) vcache = Object.assign({ key }, VLm.build(lv));
    const vc = vcache;
    // 1ドットの大きさは整数倍（にじませない）。横11マス・縦9マスほどが見える大きさ
    const k = Math.max(1, Math.floor(Math.min(W / 11, H / 9) / T));
    const wp = W8 ? RD.walkerPos(W8, now) : { x: VLm.START.x, y: VLm.START.y };
    // 村の奥の遺跡の1枚絵（vc.gate）：地図の上に絵の分（約8マス）だけ広げて、カメラで上まで見られるようにする（地図の座標・当たりは今までどおり）
    const top = vc.gate ? Math.round(-vc.gate.top * k) : 0;
    const mapW = vc.W * k, mapH = vc.H * k + top;
    const cxw = (wp.x + 0.5) * T * k, cyw = (wp.y + 0.5) * T * k + top;
    const ox = mapW <= W ? Math.round((W - mapW) / 2) : Math.round(Math.min(0, Math.max(W - mapW, W / 2 - cxw)));
    const oy = (mapH <= H ? Math.round((H - mapH) / 2) : Math.round(Math.min(0, Math.max(H - mapH, H * 0.55 - cyw)))) + top;
    g.fillStyle = '#4a7a34'; g.fillRect(0, 0, W, H);
    g.drawImage(vc.ground, ox, oy, vc.W * k, vc.H * k);
    if (vc.gate) {   // 地面の上・建物や人物の下。縦横比はそのまま（村の幅に合わせて拡大・縮小だけ）
      const gi = SP.art.rooms[vc.gate.img];
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      const G8 = vc.gate, dh = (G8.clipY - G8.top) * k, sh = gi.height * (G8.clipY - G8.top) / G8.h;   // 村の広場の行（clipY）から下は描かない
      g.drawImage(gi, 0, 0, gi.width, sh, ox, oy + G8.top * k, G8.w * k, dh);
      g.imageSmoothingEnabled = false;
    }
    // 水面のきらめき
    g.fillStyle = 'rgba(230,250,255,0.7)';
    for (let i = 0; i < 26; i++) {
      const x = ((i * 97 + now / 40) % vc.W), y = 22 * T + 12 + (i * 37) % 80;
      g.globalAlpha = 0.35 + 0.35 * Math.sin(now / 500 + i);
      g.fillRect(ox + Math.round(x) * k, oy + y * k, 5 * k, k);
    }
    g.globalAlpha = 1;
    // 重ねる物を集める
    const list = [];
    for (const o of vc.objs) list.push({ y: o.sortY, o });
    const pal = SP.art && SP.art.chars ? SP.art.chars : {};
    const bob2 = (i) => (Math.floor(now / 520 + i) % 2);
    for (const n of vc.npcs) {
      const a = pal[n.who];
      let img = a && a.front;
      // たけが近くにいれば、そちらを向く（背面の絵があるときは上を向く）
      if (a && W8 && Math.abs(W8.x - n.x) + Math.abs(W8.y - n.y) <= 2 && W8.y < n.y && a.back) img = a.back;
      list.push({ y: (n.y + 1) * T - 1, char: img, fx: n.x, fy: n.y, bob: bob2(n.x), who: n.who });
    }
    // 子供（素材の絵は向きの静止画。たけが近くに来たらそちらを向く）と猫（座る・眠る。黒猫は2マスを行き来する）
    const VA = TS.ASSETS && TS.ASSETS.village, VART = (SP.art && SP.art.village) || {};
    const near = [];
    for (const kd of vc.kids) {
      if (kd.cv) { list.push({ y: (kd.y + 1) * T - 1, small: kd.cv, fx: kd.x, fy: kd.y, bob: bob2(kd.y) }); near.push({ kind: 'kid', id: kd.id, x: kd.x, y: kd.y, w: 22, h: 38 }); continue; }
      let face = kd.face;
      if (W8) { const dx = wp.x - kd.x, dy = wp.y - kd.y; if (Math.abs(dx) + Math.abs(dy) <= 2) face = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy < 0 ? 'back' : 'front'); }
      const img = VART[VA.kids[kd.id] + '_' + face] || VART[VA.kids[kd.id] + '_front'];
      list.push({ y: (kd.y + 1) * T - 1, sprite: img, anchor: VA.kidAnchor, fx: kd.x, fy: kd.y, shadow: 8 });
      near.push({ kind: 'kid', id: kd.id, x: kd.x, y: kd.y, w: 22, h: 38 });
    }
    for (const ct of vc.cats) {
      const p = RD.catPose(ct, now);
      if (ct.cv) list.push({ y: (ct.y + 1) * T - 2, small: ct.cv, fx: p.x, fy: ct.y, bob: 0 });
      else list.push({ y: (ct.y + 1) * T - 2, sprite: VART[VA.cats[ct.id] + '_' + p.pose], anchor: VA.catAnchor, fx: p.x, fy: ct.y, shadow: 6 });
      near.push({ kind: 'cat', id: ct.id, x: p.x, y: ct.y, w: 24, h: 22 });
    }
    // ティウの相棒のオオカミ（素材の絵があるときだけ。読み込めなければ描かない）
    if (VA && VA.wolf && VART[VA.wolf.name]) {
      const wf = VLm.WOLF;
      list.push({ y: (wf.y + 1) * T - 1.5, sprite: VART[VA.wolf.name], anchor: VA.wolf.anchor, fx: wf.x, fy: wf.y, shadow: 14 });
      near.push({ kind: 'wolf', id: 'wolf', x: wf.x, y: wf.y, w: 44, h: 38 });
    }
    // たけ
    {
      // 村でも同じ歩行コマ（左足・通過・右足・通過）。止まると待機。武器を装備していなければ剣のない絵
      const dir = W8 ? W8.dir : 'up';
      const set0 = SP.s.take[dir === 'up' ? 'up' : dir === 'left' ? 'left' : dir === 'right' ? 'right' : 'down'];
      const set = set0 && set0.nw && !G.equipped(V.bag, 'weapon') ? set0.nw : set0;
      const moving = !!(W8 && W8.moving && now - W8.t0 < W8.dur);
      let img = null;
      if (set && set.art && set.idle) img = RD.walkFrame(set, moving, moving ? (now - W8.t0) / W8.dur : 0, W8 ? (W8.steps || 0) : 0);
      else { const t = pal.take; img = t && (dir === 'up' ? t.back : dir === 'left' ? t.side : dir === 'right' ? t.sideR : t.front); }
      list.push({ y: (wp.y + 1) * T - 0.5, char: img, fx: wp.x, fy: wp.y, bob: 0, take: true, dir });
    }
    // ヤナイの記念像（青銅の像）：台座と同じ重なり順
    if (SP.art && SP.art.statue && vc.statue) list.push({ y: 13 * T - 0.9, statue: true });
    list.sort((a, b) => a.y - b.y);
    for (const it of list) {
      if (it.statue) { const s = SP.art.statue, B = TS.ASSETS.charBox; g.drawImage(s, Math.round(ox + vc.statue[0] * k - B.w / 2 * k), Math.round(oy + vc.statue[1] * k - B.foot * k), s.width * k, s.height * k); continue; }
      if (it.o) {
        const o = it.o;
        if (o.img) {
          // 舟だけ、ゆっくり上下（描く位置だけ。動きを減らす設定では止める）
          const bob = o.bob && !REDUCED() ? Math.round(Math.sin(now / o.bob.period * Math.PI * 2) * o.bob.amp * k) : 0;
          const x = Math.round(ox + o.x * k), y = Math.round(oy + o.y * k) + bob, w = Math.round(ox + (o.x + o.w) * k) - x, h = Math.round(oy + (o.y + o.h) * k) - (y - bob);
          if (o.src) g.drawImage(o.img, o.src[0], o.src[1], o.src[2], o.src[3], x, y, w, h); else g.drawImage(o.img, x, y, w, h);
          if (o.fountainFx) drawFountainFx(g, o, ox, oy, k, now);
          continue;
        }
        if (o.crop) g.drawImage(o.cv, o.crop[0], o.crop[1], o.crop[2], o.crop[3], ox + o.x * k, oy + o.y * k, o.crop[2] * k, o.crop[3] * k);
        else g.drawImage(o.cv, ox + o.x * k, oy + o.y * k, o.cv.width * k, o.cv.height * k);
        continue;
      }
      const fx = ox + (it.fx + 0.5) * T * k, fy = oy + (it.fy + 1) * T * k - 2 * k;
      g.fillStyle = 'rgba(20,14,30,0.28)'; g.beginPath(); g.ellipse(fx, fy, (it.shadow || 11) * k, (it.shadow ? it.shadow * 0.32 : 3.5) * k, 0, 0, Math.PI * 2); g.fill();
      if (it.anchor) { if (it.sprite) g.drawImage(it.sprite, Math.round(fx - it.anchor[0] * k), Math.round(fy + 2 * k - it.anchor[1] * k), it.sprite.width * k, it.sprite.height * k); continue; }
      if (it.small) { g.drawImage(it.small, Math.round(fx - it.small.width / 2 * k), Math.round(fy - (it.small.height - 1 + it.bob) * k), it.small.width * k, it.small.height * k); continue; }
      if (it.char) RD.drawChar(g, it.char, fx, fy + 2 * k, k, it.bob);
      else if (it.take) g.drawImage(SP.s.take[it.dir === 'up' ? 'up' : it.dir] ? SP.s.take[it.dir].walk[0] : SP.s.take.down.walk[0], Math.round(fx - 16 * k), Math.round(fy - 30 * k), 32 * k, 32 * k);
    }
    // 灯り・湯気・煙
    g.globalCompositeOperation = 'lighter';
    for (const [lx, ly, r] of vc.lights) {
      const fl = 0.8 + 0.2 * Math.sin(now / 300 + lx), x = ox + lx * k, y = oy + ly * k, rr = r * k * 1.4;
      const gr = g.createRadialGradient(x, y, 0, x, y, rr);
      gr.addColorStop(0, `rgba(255,200,110,${0.22 * fl})`); gr.addColorStop(1, 'rgba(255,200,110,0)');
      g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2);
    }
    g.globalCompositeOperation = 'source-over';
    for (const [x0, y0, kind] of vc.smoke.map((s) => [s[0], s[1], 'smoke']).concat(vc.steam.map((s) => [s[0], s[1], s[2] || 'steam']))) {
      for (let i = 0; i < 3; i++) {
        const t = ((now / (kind === 'fountain' ? 600 : 1500)) + i / 3) % 1;
        if (kind === 'fountain') { g.fillStyle = 'rgba(210,245,255,0.9)'; g.fillRect(ox + (x0 + (i - 1) * 8 * t) * k, oy + (y0 - Math.sin(t * Math.PI) * 14) * k, 2 * k, 2 * k); continue; }
        g.fillStyle = kind === 'smoke' ? `rgba(210,210,220,${0.6 * (1 - t)})` : `rgba(255,255,255,${0.6 * (1 - t)})`;
        g.beginPath(); g.arc(ox + (x0 + Math.sin(t * 6 + i) * 3) * k, oy + (y0 - t * 24) * k, (3 + t * 5) * k, 0, Math.PI * 2); g.fill();
      }
    }
    // 名札（文字は絵に焼き込まず、画面の文字として描く）
    const dpr = W / Math.max(1, canvas.clientWidth);
    g.font = `bold ${Math.round(11 * dpr)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [t, x, y] of vc.labels) {
      const nm = TS.Names.fill(t);   // 名札の {sai} などは、いまの名前に
      const tw = g.measureText(nm).width + 10 * dpr, px = ox + x * k, py = oy + y * k, hh = Math.round(16 * dpr);
      g.fillStyle = 'rgba(10,32,40,0.86)'; g.fillRect(Math.round(px - tw / 2), Math.round(py - hh / 2), Math.round(tw), hh);
      g.fillStyle = 'rgba(226,178,60,0.95)'; g.fillRect(Math.round(px - tw / 2), Math.round(py + hh / 2) - dpr, Math.round(tw), dpr);
      g.fillStyle = '#fff4dc'; g.fillText(nm, px, py);
    }
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    // 行き先の印
    if (W8 && W8.goal) { const gx = ox + (W8.goal.x + 0.5) * T * k, gy = oy + (W8.goal.y + 0.7) * T * k; g.strokeStyle = `rgba(255,240,160,${0.5 + 0.4 * Math.sin(now / 150)})`; g.lineWidth = k; g.beginPath(); g.ellipse(gx, gy, 9 * k, 4 * k, 0, 0, Math.PI * 2); g.stroke(); }
    // タップ判定（画面のCSSピクセル）
    const cw = W / canvas.clientWidth;
    const hits = [];
    const rect = (id, x, y, w, h, kind) => hits.push({ id, kind, x: (ox + x * k) / cw, y: (oy + y * k) / cw, w: w * k / cw, h: h * k / cw });
    for (const n of vc.npcs) rect(n.fac, n.x * T - 4, (n.y + 1) * T - 56, T + 8, 56, 'npc');
    // 子供・猫：絵の大きさに合わせた小さめの範囲（施設の建物より先に調べる。大人の人より後）
    for (const n of near) rect(n.id, (n.x + 0.5) * T - n.w / 2, (n.y + 1) * T - n.h, n.w, n.h, n.kind);
    for (const f of vc.fac) { const up = f.dock ? 0 : 30; rect(f.id, f.fp[0] * T, f.fp[1] * T - up, f.fp[2] * T, f.fp[3] * T + up, 'fac'); }   // 船着き場は桟橋と舟だけ（岸の道は含めない）
    if (vc.yanai) rect('statue', 9 * T, 11 * T - 60, 2 * T, 2 * T + 60, 'statue');   // マスターヤナイの像は、建てたあとだけ話しかけられる
    if (vc.gate) {   // 最後の試練の間の扉（扉の絵の範囲と、石段のいちばん上）
      const G8 = vc.gate, dx = G8.w * 680 / 1536, dw = G8.w * 175 / 1536, dt = G8.top + G8.h * 300 / 1024;
      rect('gate', dx, dt, dw, (G8.doorRow + 1) * T - dt, 'gate');
    } else { rect('site', 1 * T, 1 * T - 10, 5 * T, 3 * T + 10, 'site'); rect('site', 14 * T, 1 * T - 10, 5 * T, 3 * T + 10, 'site'); }
    return { hits, tile: (cx, cy) => ({ x: Math.floor((cx * cw - ox) / (T * k)), y: Math.floor((cy * cw - oy) / (T * k)) }), fac: vc.fac, solid: vc.solid, pickups: vc.pickups || [], gate: vc.gate };
  };
  /* 猫の今の姿勢と位置（時間だけで決める。タイマーを使わないので、村の画面を離れたり裏に回ったりすると止まる）。
   * 黒猫：座る（4秒）→ 右へ歩く（1.6秒）→ 座る（4秒）→ 左へ歩く。茶白：ふだんは座り、ときどき丸くなって眠る。三毛：眠る */
  RD.catPose = function (ct, now) {
    if (ct.walk) {
      const [a, b] = ct.walk, cyc = 11200, t = (now + ct.x * 997) % cyc;
      if (t < 4000) return { x: a, pose: 'sit' };
      if (t < 5600) return { x: a + (b - a) * (t - 4000) / 1600, pose: 'right' };
      if (t < 9600) return { x: b, pose: 'sit' };
      return { x: b - (b - a) * (t - 9600) / 1600, pose: 'left' };
    }
    if (ct.pose === 'sit') return { x: ct.x, pose: (now % 26000) > 19000 ? 'sleep' : 'sit' };
    return { x: ct.x, pose: ct.pose };
  };
  // 歩いている途中の位置（マスの間をなめらかに）
  RD.walkerPos = function (w, now) {
    if (!w.moving || !w.from) return { x: w.x, y: w.y };
    const t = Math.min(1, (now - w.t0) / w.dur);
    return { x: w.from.x + (w.x - w.from.x) * t, y: w.from.y + (w.y - w.from.y) * t };
  };

  TS.Render = RD;
})(globalThis.TS = globalThis.TS || {});
