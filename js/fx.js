/* 戦闘・道具・ボスの演出（見た目だけ。ゲームの数値や判定には一切さわらない）。
 * 演出は RD.fx に { t: 種類, t0: 開始時刻, dur: 長さms, delay: 遅れms, ... } で積み、毎フレーム時刻から描く。
 * ・時刻だけで描くので、描画のフレーム数や処理速度で結果は変わらない（敵の行動回数にも影響しない）。
 * ・演出は入力を止めない・ためない（演出中に押しても、その場でふつうに1回だけ処理される）。
 * ・「演出：控えめ」では画面の揺れ・強い点滅をやめ、粒の数を半分にする。粒の数には上限がある。
 * 光は左上から。色だけでなく形でも区別できるようにする。 */
(function (TS) {
  'use strict';
  const FX = { draw: {} };
  const MAX_FX = 48;                       // 同時に描く演出の上限（スマホ向け）
  FX.calm = () => !!(TS.UI && TS.UI.S && TS.UI.S.settings && TS.UI.S.settings.fx === 'calm');
  FX.n = (n) => (FX.calm() ? Math.max(2, Math.ceil(n / 2)) : n);   // 粒の数
  // 決まった並びの疑似乱数（毎フレーム同じ形を描く。Math.random で毎回ちらつかせない）
  const rnd = (seed, i) => { let t = (seed * 374761393 + i * 668265263) >>> 0; t = Math.imul(t ^ (t >>> 13), 1274126177); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };
  let seedN = 1;
  FX.add = function (RD, f) {
    f.t0 = performance.now();
    if (f.seed === undefined) f.seed = seedN++;
    if (RD.fx.length >= MAX_FX) RD.fx.splice(0, RD.fx.length - MAX_FX + 1);   // 古いものから捨てる
    RD.fx.push(f);
    return f;
  };
  /* 画面の揺れ（強いボスの攻撃だけ。控えめでは揺らさない） */
  FX.shake = function (RD, amp, dur) { if (FX.calm()) return; FX.add(RD, { t: 'shake', amp, dur: dur || 260 }); };
  FX.shakeOffset = function (RD, now, k) {
    let x = 0, y = 0;
    for (const f of RD.fx) {
      if (f.t !== 'shake') continue;
      const a = (now - f.t0) / f.dur;
      if (a < 0 || a >= 1) continue;
      const m = f.amp * k * (1 - a);
      x += Math.round(Math.sin(now / 23 + f.seed) * m); y += Math.round(Math.cos(now / 29 + f.seed) * m * 0.6);
    }
    return [x, y];
  };

  // 便利：マスの中心
  const cx = (v, x) => v.ox + (x + 0.5) * v.ts, cy = (v, y) => v.oy + (y + 0.5) * v.ts;
  const ease = (a) => 1 - (1 - a) * (1 - a);

  /* ---------- たけの通常攻撃 ---------- */
  // 剣の斬撃：攻撃の向き（8方向）に沿った三日月の弧。敵のマスの上に短く出る
  FX.draw.slash = function (g, f, a, v) {
    const ang = Math.atan2(f.dy, f.dx), x = cx(v, f.x) - f.dx * v.ts * 0.15, y = cy(v, f.y) - f.dy * v.ts * 0.15 - v.ts * 0.1;
    const r = v.ts * 0.6, sweep = Math.PI * 0.95, start = ang - sweep / 2;
    const head = start + sweep * Math.min(1, a * 1.6);           // 弧が振り抜かれる
    const tail = start + sweep * Math.max(0, a * 1.6 - 0.55);
    if (head <= tail) return;
    g.lineCap = 'round';
    g.globalAlpha = Math.max(0, 1 - a) * 0.55; g.strokeStyle = '#9fd8ff'; g.lineWidth = v.k * 7;
    g.beginPath(); g.arc(x, y, r, tail, head); g.stroke();
    g.globalAlpha = Math.max(0, 1 - a); g.strokeStyle = '#ffffff'; g.lineWidth = v.k * 3;
    g.beginPath(); g.arc(x, y, r, tail, head); g.stroke();
    g.globalAlpha = 1; g.lineCap = 'butt';
  };
  // 素手の打撃：小さな衝撃の星と輪
  FX.draw.punch = function (g, f, a, v) {
    const x = cx(v, f.x) - f.dx * v.ts * 0.2, y = cy(v, f.y) - f.dy * v.ts * 0.2 - v.ts * 0.1, r = v.ts * (0.12 + 0.3 * ease(a));
    g.globalAlpha = 1 - a; g.strokeStyle = '#fff2c0'; g.lineWidth = v.k * 1.5;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) { const t = i / 6 * Math.PI * 2 + 0.3, l = r * 1.25; g.fillRect(x + Math.cos(t) * l - v.k, y + Math.sin(t) * l - v.k, 2 * v.k, 2 * v.k); }
    g.globalAlpha = 1;
  };
  /* 通常の敵15種の技のコマ（盗み・逃走など）を、その場に残して見せる。敵がそのマスにいる間は render.js の敵の描画がコマを替えるので、ここでは描かない。
   * 盗んで見えない所へ移った（おどるほうせき）など、敵がもうそのマスにいないときだけ、元のマスにコマを描いて消す */
  FX.draw.eact = function (g, f, a, v) {
    const SP = TS.Sprites, run = TS.UI && TS.UI.S && TS.UI.S.run;
    if (run && run.enemies.some((o) => o.id === f.id && o.x === f.x && o.y === f.y)) return;
    const age = a * f.dur, img = SP.enemyAction(f.sprite, age < f.prep ? 'prep' : 'act', f.flip); if (!img) return;
    const dw = v.ts * img.logical / 32, top = v.oy + (f.y + 1) * v.ts - v.k - dw * img.footY / img.height;
    g.globalAlpha = a < 0.75 ? 1 : (1 - a) / 0.25;
    g.drawImage(img, cx(v, f.x) - dw / 2, top, dw, dw);
    g.globalAlpha = 1;
  };
  // 通常の敵の撃破：縦につぶれながら白く消える（短く）
  FX.draw.die = function (g, f, a, v) {
    const SP = TS.Sprites, fr = SP.s.enemy[f.sprite]; if (!fr) return;
    const img = fr[0], dw = v.ts * (img.logical || img.width) / 32, x = cx(v, f.x) - dw / 2;
    // 足元のあるコマ（通常の敵15種）は、コマの足元をたけと同じ高さに（コマの下の透明な余白の分だけ下げる）
    const foot = v.oy + (f.y + 1) * v.ts + (img.footY ? dw * (1 - img.footY / img.height) - v.k : 0);
    const h = dw * (1 - a * 0.8);
    g.globalAlpha = 1 - a; g.drawImage(SP.tinted(img, '#ffffff'), x + dw * a * 0.15, foot - h, dw * (1 - a * 0.3), h);
    g.globalAlpha = 1;
  };
  // 回復：やわらかい緑の光が足元から上へ
  FX.draw.healrise = function (g, f, a, v) {
    const x = cx(v, f.x), foot = v.oy + (f.y + 0.95) * v.ts, n = FX.n(10);
    const gr = g.createLinearGradient(0, foot, 0, foot - v.ts * 1.6);
    gr.addColorStop(0, `rgba(140,255,150,${0.35 * (1 - a)})`); gr.addColorStop(1, 'rgba(140,255,150,0)');
    g.fillStyle = gr; g.fillRect(x - v.ts * 0.35, foot - v.ts * 1.6, v.ts * 0.7, v.ts * 1.6);
    g.fillStyle = f.color || '#b8ffb0';
    for (let i = 0; i < n; i++) {
      const p = (a + rnd(f.seed, i)) % 1, px = x + (rnd(f.seed, i + 50) - 0.5) * v.ts * 0.6, py = foot - p * v.ts * 1.5;
      g.globalAlpha = Math.sin(p * Math.PI) * (1 - a * 0.5); g.fillRect(px, py, 2 * v.k, 3 * v.k);
    }
    g.globalAlpha = 1;
  };
  // 杖の稲妻。staff：細い青白、king：太い金と青白。命中したときだけ先端に小さな電撃
  FX.draw.bolt2 = function (g, f, a, v) {
    const king = f.kind === 'king';
    const x0 = cx(v, f.from.x), y0 = cy(v, f.from.y) - v.ts * 0.2, x1 = cx(v, f.to.x), y1 = cy(v, f.to.y) - v.ts * 0.2;
    const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(3, Math.round(len / (v.ts * 0.35)));
    const nx = -(y1 - y0) / (len || 1), ny = (x1 - x0) / (len || 1);
    const flick = Math.floor(a * 6);                               // 時間で3段階に形を変える（ちらつきは控えめ）
    const pts = [[x0, y0]];
    for (let i = 1; i < n; i++) { const j = (rnd(f.seed + flick, i) - 0.5) * v.ts * (king ? 0.45 : 0.3); pts.push([x0 + (x1 - x0) * i / n + nx * j, y0 + (y1 - y0) * i / n + ny * j]); }
    pts.push([x1, y1]);
    const line = (w, col, al) => { g.globalAlpha = al; g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts) g.lineTo(p[0], p[1]); g.stroke(); };
    const fade = 1 - a;
    g.lineJoin = 'round';
    if (king) { line(v.k * 9, '#ffcf40', 0.35 * fade); line(v.k * 5, '#8fdcff', 0.7 * fade); line(v.k * 2.2, '#fffbe0', fade); }
    else { line(v.k * 5, '#6ad0ff', 0.3 * fade); line(v.k * 1.6, '#e8f8ff', fade); }
    g.globalAlpha = 1;
    if (f.hit) { // 命中地点の電撃
      g.strokeStyle = king ? '#ffe680' : '#bff0ff'; g.lineWidth = v.k * (king ? 2 : 1.5);
      for (let i = 0; i < (king ? 7 : 5); i++) {
        const t = rnd(f.seed, 90 + i) * Math.PI * 2, l = v.ts * (0.2 + 0.25 * rnd(f.seed, 120 + i)) * (0.6 + a);
        g.globalAlpha = fade; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 + Math.cos(t) * l * 0.5 + 2 * v.k, y1 + Math.sin(t) * l * 0.5); g.lineTo(x1 + Math.cos(t) * l, y1 + Math.sin(t) * l); g.stroke();
      }
      g.globalAlpha = 1;
    }
  };

  /* ---------- 道具 ---------- */
  // 鈍足の粉：粉が対象へ飛び、着いたら紫の粉が広がる
  FX.draw.powder = function (g, f, a, v) {
    const n = FX.n(10), x0 = cx(v, f.from.x), y0 = cy(v, f.from.y) - v.ts * 0.2;
    const fly = Math.min(1, a / 0.45), spread = Math.max(0, (a - 0.45) / 0.55);
    for (const t of f.targets) {
      const x1 = cx(v, t.x), y1 = cy(v, t.y) - v.ts * 0.2;
      if (fly < 1) {
        g.fillStyle = '#c9a0ff';
        for (let i = 0; i < 5; i++) { const q = Math.max(0, fly - i * 0.06); g.globalAlpha = 0.9; g.fillRect(x0 + (x1 - x0) * q - v.k, y0 + (y1 - y0) * q - Math.sin(q * Math.PI) * v.ts * 0.4 - v.k, 2 * v.k, 2 * v.k); }
      } else {
        for (let i = 0; i < n; i++) {
          const ang = rnd(f.seed, i) * Math.PI * 2, r = v.ts * (0.15 + 0.45 * rnd(f.seed, i + 30)) * ease(spread);
          g.globalAlpha = 1 - spread; g.fillStyle = i % 3 ? '#a070e0' : '#e0c8ff';
          g.fillRect(x1 + Math.cos(ang) * r - v.k, y1 + Math.sin(ang) * r * 0.7 - spread * v.ts * 0.2 - v.k, 2 * v.k, 2 * v.k);
        }
      }
    }
    if (!f.targets.length) { // だれにも届かない：足元で散るだけ
      for (let i = 0; i < n; i++) { const ang = rnd(f.seed, i) * Math.PI * 2, r = v.ts * 0.5 * ease(a); g.globalAlpha = 1 - a; g.fillStyle = '#b090e0'; g.fillRect(x0 + Math.cos(ang) * r, y0 + Math.sin(ang) * r * 0.6, 2 * v.k, 2 * v.k); }
    }
    g.globalAlpha = 1;
  };
  // 眠り：淡い紫の粒と「Zzz」
  FX.draw.zzz = function (g, f, a, v) {
    for (const t of f.targets) {
      const x = cx(v, t.x), y = v.oy + t.y * v.ts;
      g.fillStyle = '#d8c8ff';
      for (let i = 0; i < FX.n(6); i++) { const p = (a + rnd(f.seed, i)) % 1; g.globalAlpha = (1 - a) * Math.sin(p * Math.PI); g.fillRect(x + (rnd(f.seed, i + 9) - 0.5) * v.ts * 0.8, y + v.ts * 0.8 - p * v.ts, 2 * v.k, 2 * v.k); }
      g.globalAlpha = 1 - a; g.font = `bold ${Math.round(v.ts * 0.3)}px sans-serif`; g.textAlign = 'center';
      g.lineWidth = v.k * 2; g.strokeStyle = '#201040'; g.strokeText('Zzz', x + v.ts * 0.2, y - a * v.ts * 0.4); g.fillStyle = '#e8dcff'; g.fillText('Zzz', x + v.ts * 0.2, y - a * v.ts * 0.4);
      g.textAlign = 'left';
    }
    g.globalAlpha = 1;
  };
  // 食事：小さな湯気と、あたたかい光
  FX.draw.steam = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    const gr = g.createRadialGradient(x, y, 0, x, y, v.ts * 0.7);
    gr.addColorStop(0, `rgba(255,210,140,${0.35 * (1 - a)})`); gr.addColorStop(1, 'rgba(255,210,140,0)');
    g.fillStyle = gr; g.fillRect(x - v.ts, y - v.ts, v.ts * 2, v.ts * 2);
    for (let i = 0; i < 3; i++) {
      const p = Math.min(1, a * 1.3 + i * 0.12);
      g.globalAlpha = 0.6 * (1 - p); g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(x + (i - 1) * v.ts * 0.18 + Math.sin(p * 6 + i) * v.k * 2, y - v.ts * 0.4 - p * v.ts * 0.6, v.k * (2 + p * 3), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  };
  // 帰還の巻物：足元に青緑の魔法陣 → 光の柱（帰還が成立したときだけ）
  FX.draw.circle = function (g, f, a, v) {
    const x = cx(v, f.x), y = v.oy + (f.y + 0.85) * v.ts, r = v.ts * 0.75 * Math.min(1, a * 2.5);
    g.save(); g.translate(x, y); g.scale(1, 0.45);
    g.strokeStyle = '#5ff0d8'; g.lineWidth = v.k * 1.5; g.globalAlpha = 0.9;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(0, 0, r * 0.72, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 6; i++) { const t = i / 6 * Math.PI * 2 + a * 2; g.beginPath(); g.moveTo(Math.cos(t) * r * 0.72, Math.sin(t) * r * 0.72); g.lineTo(Math.cos(t + Math.PI * 2 / 3) * r * 0.72, Math.sin(t + Math.PI * 2 / 3) * r * 0.72); g.stroke(); }
    g.restore();
    if (a > 0.35) { // 光の柱
      const b = (a - 0.35) / 0.65, w = v.ts * 0.5 * (1 - b * 0.5);
      const gr = g.createLinearGradient(0, y, 0, y - v.ts * 2.4);
      gr.addColorStop(0, `rgba(160,255,240,${0.6 * Math.sin(b * Math.PI)})`); gr.addColorStop(1, 'rgba(160,255,240,0)');
      g.fillStyle = gr; g.fillRect(x - w / 2, y - v.ts * 2.4, w, v.ts * 2.4);
    }
    g.globalAlpha = 1;
  };
  // 雷鳴の巻物：見えている敵それぞれに空から雷
  FX.draw.thunder = function (g, f, a, v) {
    for (const [i, t] of f.targets.entries()) {
      const x = cx(v, t.x), y1 = cy(v, t.y), y0 = y1 - v.ts * 3;
      const al = a < 0.5 ? 1 : 1 - (a - 0.5) * 2;
      g.globalAlpha = al; g.strokeStyle = '#fff36a'; g.lineWidth = v.k * 3; g.beginPath(); g.moveTo(x, y0);
      for (let s = 1; s <= 5; s++) g.lineTo(x + (rnd(f.seed + i, s) - 0.5) * v.ts * 0.5 * (s < 5 ? 1 : 0), y0 + (y1 - y0) * s / 5);
      g.stroke();
      g.fillStyle = '#fffbe0'; g.globalAlpha = al * 0.6; g.beginPath(); g.arc(x, y1, v.ts * 0.3 * (1 + a), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  };
  // けむり玉：灰色の煙
  FX.draw.smoke = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    for (let i = 0; i < FX.n(7); i++) {
      const t = rnd(f.seed, i) * Math.PI * 2, r = v.ts * 0.5 * ease(a) * (0.5 + rnd(f.seed, i + 7));
      g.globalAlpha = 0.55 * (1 - a); g.fillStyle = i % 2 ? '#d8d8e0' : '#a8a8b8';
      g.beginPath(); g.arc(x + Math.cos(t) * r, y + Math.sin(t) * r * 0.6 - a * v.ts * 0.3, v.ts * (0.15 + 0.15 * a), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  };
  // みとおしの巻物：たけから広がる青い輪
  FX.draw.reveal = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    g.globalAlpha = 1 - a; g.strokeStyle = f.color || '#8fd8ff'; g.lineWidth = v.k * 2;
    g.beginPath(); g.arc(x, y, v.ts * 4 * ease(a), 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;
  };
  // どくけし・きりばらい：白と水色の粒が渦を巻いて消える
  FX.draw.cleanse = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    for (let i = 0; i < FX.n(10); i++) {
      const t = i / 10 * Math.PI * 2 + a * 5, r = v.ts * (0.45 - 0.25 * a);
      g.globalAlpha = 1 - a; g.fillStyle = i % 2 ? '#ffffff' : '#9ff0ff';
      g.fillRect(x + Math.cos(t) * r - v.k, y + Math.sin(t) * r * 0.7 - a * v.ts * 0.4 - v.k, 2 * v.k, 2 * v.k);
    }
    g.globalAlpha = 1;
  };
  // ドロップ：落ちた道具の位置に小さな光
  FX.draw.loot = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    g.globalAlpha = 1 - a; g.strokeStyle = '#ffe58a'; g.lineWidth = v.k * 1.5;
    const r = v.ts * 0.35 * ease(a);
    g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
    g.globalAlpha = 1;
  };

  /* ---------- ボスの技（予告と同じマスの上だけに出す） ---------- */
  const tileFill = (g, v, tiles, col, al) => { g.globalAlpha = al; g.fillStyle = col; for (const t of tiles) g.fillRect(v.ox + t.x * v.ts, v.oy + t.y * v.ts, v.ts, v.ts); g.globalAlpha = 1; };
  // 土煙（クロコダインの斧・突進）
  FX.draw.dust = function (g, f, a, v) {
    for (const [j, t] of f.tiles.entries()) {
      const x = cx(v, t.x), y = v.oy + (t.y + 0.85) * v.ts;
      for (let i = 0; i < FX.n(4); i++) {
        const s = rnd(f.seed + j, i), r = v.ts * (0.15 + 0.4 * ease(a)) * (0.6 + s);
        g.globalAlpha = 0.5 * (1 - a); g.fillStyle = i % 2 ? '#b89a70' : '#8a7050';
        g.beginPath(); g.arc(x + (s - 0.5) * v.ts * 0.8, y - a * v.ts * 0.4 * s, r * 0.45, 0, Math.PI * 2); g.fill();
      }
    }
    g.globalAlpha = 1;
  };
  // 重い衝撃：ひび割れの光と輪
  FX.draw.impact = function (g, f, a, v) {
    tileFill(g, v, f.tiles, '#fff0c8', 0.55 * (1 - a));
    const t = f.center || f.tiles[0]; if (!t) return;
    const x = cx(v, t.x), y = cy(v, t.y);
    g.globalAlpha = 1 - a; g.strokeStyle = f.color || '#ffd890'; g.lineWidth = v.k * 3;
    g.beginPath(); g.ellipse(x, y + v.ts * 0.3, v.ts * (0.4 + 1.2 * ease(a)), v.ts * (0.2 + 0.5 * ease(a)), 0, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;
  };
  // 炎の粒（上へ）と氷のかけら（下へ・ひし形）
  FX.draw.embers = function (g, f, a, v) {
    for (const [j, t] of f.tiles.entries()) {
      const x = v.ox + t.x * v.ts, y = v.oy + t.y * v.ts;
      g.globalAlpha = 0.5 * (1 - a); g.fillStyle = '#ff7a30'; g.fillRect(x + 2 * v.k, y + 2 * v.k, v.ts - 4 * v.k, v.ts - 4 * v.k);
      for (let i = 0; i < FX.n(3); i++) {
        const s = rnd(f.seed + j, i), p = (a + s * 0.5) % 1;
        g.globalAlpha = 1 - a; g.fillStyle = i % 2 ? '#ffd040' : '#ff5020';
        g.beginPath(); g.moveTo(x + v.ts * s, y + v.ts * (1 - p)); g.lineTo(x + v.ts * s + 3 * v.k, y + v.ts * (1 - p) + 6 * v.k); g.lineTo(x + v.ts * s - 3 * v.k, y + v.ts * (1 - p) + 6 * v.k); g.fill();
      }
    }
    g.globalAlpha = 1;
  };
  FX.draw.shards = function (g, f, a, v) {
    for (const [j, t] of f.tiles.entries()) {
      const x = v.ox + t.x * v.ts, y = v.oy + t.y * v.ts;
      g.globalAlpha = 0.45 * (1 - a); g.fillStyle = '#a8e8ff'; g.fillRect(x + 2 * v.k, y + 2 * v.k, v.ts - 4 * v.k, v.ts - 4 * v.k);
      for (let i = 0; i < FX.n(3); i++) {
        const s = rnd(f.seed + j, i), px = x + v.ts * (0.15 + 0.7 * s), py = y + v.ts * (0.2 + 0.6 * a * (0.5 + s)), r = 3 * v.k;
        g.globalAlpha = 1 - a; g.fillStyle = '#e8faff'; g.beginPath(); g.moveTo(px, py - r * 1.6); g.lineTo(px + r, py); g.lineTo(px, py + r * 1.6); g.lineTo(px - r, py); g.fill();
      }
    }
    g.globalAlpha = 1;
  };
  // 罠の発動（キルバーン）：紫の破裂と×印
  FX.draw.trapburst = function (g, f, a, v) {
    for (const t of f.tiles) {
      const x = cx(v, t.x), y = cy(v, t.y), r = v.ts * 0.45 * ease(a);
      g.globalAlpha = 1 - a; g.strokeStyle = '#e0a0ff'; g.lineWidth = v.k * 2;
      g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke();
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
  };
  // 鎌の弧（キルバーン）
  FX.draw.scythe = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y) - v.ts * 0.3, ang = Math.atan2(f.dy, f.dx);
    g.globalAlpha = 1 - a; g.strokeStyle = '#c8b8ff'; g.lineWidth = v.k * 3; g.lineCap = 'round';
    g.beginPath(); g.arc(x, y, v.ts * 0.8, ang - 1.4 + a * 0.6, ang + 0.2 + a * 1.2); g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = v.k; g.beginPath(); g.arc(x, y, v.ts * 0.8, ang - 0.6 + a * 0.6, ang + 0.2 + a * 1.2); g.stroke();
    g.globalAlpha = 1; g.lineCap = 'butt';
  };
  // 残像（キルバーンの分身の入れ替わり）
  FX.draw.afterimage = function (g, f, a, v) {
    const SP = TS.Sprites, fr = SP.s.enemy[f.sprite]; if (!fr) return;
    const img = fr[0], dw = v.ts * (img.logical || img.width) / 32;
    g.globalAlpha = 0.45 * (1 - a); g.drawImage(SP.tinted(img, '#b8a0ff'), cx(v, f.x) - dw / 2, v.oy + (f.y + 1) * v.ts - dw, dw, dw); g.globalAlpha = 1;
  };
  // 剣閃（バラン）：予告の列にそって鋭い光の線
  FX.draw.swordflash = function (g, f, a, v) {
    if (!f.tiles.length) return;
    const t0 = f.tiles[0], t1 = f.tiles[f.tiles.length - 1];
    const x0 = cx(v, t0.x), y0 = cy(v, t0.y), x1 = cx(v, t1.x), y1 = cy(v, t1.y);
    const p = Math.min(1, a * 2.5);
    g.globalAlpha = 1 - a; g.strokeStyle = '#d8f0ff'; g.lineWidth = v.k * 6; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + (x1 - x0) * p, y0 + (y1 - y0) * p); g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = v.k * 2; g.stroke();
    g.globalAlpha = 1;
  };
  // 落雷（バランの雷・雷の床）
  FX.draw.boltstrike = function (g, f, a, v) {
    tileFill(g, v, f.tiles, '#fff6a0', 0.45 * (1 - a));
    for (const [i, t] of f.tiles.entries()) {
      if (i % 2 && FX.calm()) continue;
      const x = cx(v, t.x), y1 = cy(v, t.y), y0 = y1 - v.ts * 1.6;
      g.globalAlpha = 1 - a; g.strokeStyle = '#fff36a'; g.lineWidth = v.k * 2; g.beginPath(); g.moveTo(x, y0);
      for (let s = 1; s <= 4; s++) g.lineTo(x + (rnd(f.seed + i, s) - 0.5) * v.ts * 0.4 * (s < 4 ? 1 : 0), y0 + (y1 - y0) * s / 4);
      g.stroke();
    }
    g.globalAlpha = 1;
  };
  // 闇の糸（ミストバーンの拘束）：たけに巻きつく紫の糸
  FX.draw.chains = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    g.globalAlpha = 1 - a * 0.5; g.strokeStyle = '#9a70e0'; g.lineWidth = v.k * 2;
    for (let i = 0; i < 3; i++) { g.beginPath(); g.ellipse(x, y - v.ts * 0.2 + i * v.ts * 0.18, v.ts * (0.5 - a * 0.1), v.ts * 0.1, 0.3 * Math.sin(a * 6 + i), 0, Math.PI * 2); g.stroke(); }
    g.globalAlpha = 1;
  };
  // 暗い霧（ミストバーン）
  FX.draw.darkfog = function (g, f, a, v) {
    const x = cx(v, f.x), y = cy(v, f.y);
    for (let i = 0; i < FX.n(8); i++) {
      const t = rnd(f.seed, i) * Math.PI * 2, r = v.ts * 1.6 * ease(a) * (0.4 + rnd(f.seed, i + 3));
      g.globalAlpha = 0.35 * (1 - a); g.fillStyle = '#3a2a5a';
      g.beginPath(); g.arc(x + Math.cos(t) * r, y + Math.sin(t) * r * 0.6, v.ts * 0.4, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  };
  // 炎の帯（バーンの火の鳥・滅びの炎）：予告の列にそって炎が走る
  FX.draw.flamewave = function (g, f, a, v) {
    const n = f.tiles.length;
    for (const [i, t] of f.tiles.entries()) {
      const on = Math.min(1, Math.max(0, a * 2.2 - i / Math.max(1, n) * 0.8));
      if (!on) continue;
      const x = v.ox + t.x * v.ts, y = v.oy + t.y * v.ts;
      g.globalAlpha = 0.6 * on * (1 - a); g.fillStyle = f.color || '#ff6a20'; g.fillRect(x + v.k, y + v.k, v.ts - 2 * v.k, v.ts - 2 * v.k);
      g.globalAlpha = (1 - a); g.fillStyle = '#ffd860';
      g.beginPath(); g.moveTo(x + v.ts * 0.5, y + v.ts * (0.1 + 0.2 * rnd(f.seed, i))); g.lineTo(x + v.ts * 0.8, y + v.ts * 0.85); g.lineTo(x + v.ts * 0.2, y + v.ts * 0.85); g.fill();
    }
    g.globalAlpha = 1;
  };

  /* カイザーフェニックス（大魔王バーンの火の鳥。絵は assets/fx/kaiser-phoenix.png、下向きの絵を攻撃の向きへ回す）。
   * 見た目だけ。当たり・ダメージはゲーム側で決まっていて、ここでは触らない。羽ばたきの別の絵は使わず、静止画の移動・拡縮・透明度で動かす。
   *  ① gather：バーンの前（攻撃の向きへ0.6マス）に小さな炎の光が集まる
   *  ② fly：火の鳥が翼を広げた姿で現れ（少し小さい所から大きく）、当たる所（たけ、外れなら列の端）まで飛ぶ。薄い残像と少しの火の粉
   *  ③ 当たる所で短い炎の閃光。火の鳥は少し広がりながら消える
   * f：{ from, to（マス）, dx, dy（向き）, gather, fly（ms）, dur } */
  FX.draw.kphoenix = function (g, f, a, v) {
    const img = TS.Sprites && TS.Sprites.art.fx && TS.Sprites.art.fx.kaiserPhoenix;
    const el = a * f.dur, G0 = f.gather, F0 = f.fly, len = Math.hypot(f.dx, f.dy) || 1, ux = f.dx / len, uy = f.dy / len;
    const sx = cx(v, f.from.x) + ux * v.ts * 0.6, sy = cy(v, f.from.y) + uy * v.ts * 0.6 - v.ts * 0.2;
    const ex = cx(v, f.to.x), ey = cy(v, f.to.y) - v.ts * 0.15;
    const ang = Math.atan2(uy, ux) - Math.PI / 2;   // 絵は下向き（0, 1）
    const W = v.ts * 2.2, H = img ? W * img.height / img.width : W;   // 翼を広げた幅は約2.2マス（見た目だけ。当たりは予告の列のまま）
    g.save();
    g.globalCompositeOperation = 'lighter';
    // ① 炎の光が集まる
    if (el < G0 + 80) {
      const t = Math.min(1, el / G0), n = FX.n(10);
      for (let i = 0; i < n; i++) {
        const th = rnd(f.seed, i) * Math.PI * 2, r = v.ts * (0.95 - 0.85 * ease(t)) * (0.6 + 0.4 * rnd(f.seed, i + 20));
        g.globalAlpha = Math.min(1, t * 1.6) * (el > G0 ? 1 - (el - G0) / 80 : 1);
        g.fillStyle = i % 3 ? '#ffb040' : '#fff0a0';
        g.beginPath(); g.arc(sx + Math.cos(th) * r, sy + Math.sin(th) * r * 0.8, v.k * (1.6 + 1.2 * rnd(f.seed, i + 40)), 0, Math.PI * 2); g.fill();
      }
      const gr = g.createRadialGradient(sx, sy, 0, sx, sy, v.ts * (0.25 + 0.35 * t));
      gr.addColorStop(0, 'rgba(255,240,170,' + (0.75 * t).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(255,120,30,0)');
      g.globalAlpha = 1; g.fillStyle = gr; g.fillRect(sx - v.ts, sy - v.ts, v.ts * 2, v.ts * 2);
    }
    // ② 飛ぶ（はじめ少し速度をためて、だんだん速く）
    const pos = (t) => { const k = t * t * 0.35 + t * 0.65; return [sx + (ex - sx) * k, sy + (ey - sy) * k]; };
    const ft = (el - G0) / F0;
    if (ft >= 0 && img) {
      const t = Math.min(1, ft);
      // 火の粉：飛んだ跡に少しだけ残り、上へ舞って消える
      const n = FX.n(12);
      for (let i = 0; i < n; i++) {
        const born = i / n, age = (Math.min(ft, 1.6) - born) * F0 / 380;
        if (born > t || age < 0 || age > 1) continue;
        const [px, py] = pos(born), j = (rnd(f.seed, i + 60) - 0.5) * v.ts * 0.7;
        g.globalAlpha = 0.85 * (1 - age);
        g.fillStyle = i % 2 ? '#ffd060' : '#ff7a30';
        g.beginPath(); g.arc(px - uy * j, py + ux * j - age * v.ts * 0.5, v.k * (1.2 + 1.4 * (1 - age)), 0, Math.PI * 2); g.fill();
      }
      g.imageSmoothingEnabled = true;
      const drawBird = (px, py, sc, al) => {
        g.globalAlpha = al; g.translate(px, py); g.rotate(ang);
        g.drawImage(img, -W * sc / 2, -H * sc * 0.62, W * sc, H * sc);
        g.setTransform(1, 0, 0, 1, 0, 0);
      };
      if (ft < 1) {
        // 薄い残像（少し前の位置）
        for (const [lag, al] of [[0.16, 0.22], [0.3, 0.12]]) { const lt = t - lag; if (lt > 0) { const [px, py] = pos(lt); drawBird(px, py, 0.92, al); } }
        const appear = Math.min(1, ft / 0.22);   // 翼を広げて現れる
        const [px, py] = pos(t);
        g.globalCompositeOperation = 'source-over';
        drawBird(px, py, 0.55 + 0.45 * ease(appear) + 0.04 * Math.sin(el / 45), Math.min(1, appear * 1.4));
      } else {
        // ③ 当たる：火の鳥は少し広がりながら消え、短い炎の閃光
        const ht = Math.min(1, (el - G0 - F0) / Math.max(1, f.dur - G0 - F0));
        g.globalCompositeOperation = 'lighter';
        if (ht < 0.6) drawBird(ex, ey, 1 + 0.35 * ht, 0.9 * (1 - ht / 0.6));
        const r = v.ts * (0.4 + 0.9 * ease(ht));
        const gr = g.createRadialGradient(ex, ey, 0, ex, ey, r);
        gr.addColorStop(0, 'rgba(255,255,220,' + (0.95 * (1 - ht)).toFixed(3) + ')'); gr.addColorStop(0.45, 'rgba(255,170,60,' + (0.7 * (1 - ht)).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(255,80,20,0)');
        g.globalAlpha = 1; g.fillStyle = gr; g.fillRect(ex - r, ey - r, r * 2, r * 2);
      }
      g.imageSmoothingEnabled = false;
    }
    g.restore();
  };

  /* ドラゴンの炎：吐いた所から止まった所まで、炎が伸びる（止まった所より先へは描かない＝当たり判定と同じ）。当たったら止まった所で小さく弾ける */
  FX.draw.breath = function (g, f, a, v) {
    const x0 = cx(v, f.from.x), y0 = cy(v, f.from.y), x1 = cx(v, f.to.x), y1 = cy(v, f.to.y);
    const grow = Math.min(1, a / 0.45), fade = a < 0.6 ? 1 : 1 - (a - 0.6) / 0.4;
    const xe = x0 + (x1 - x0) * grow, ye = y0 + (y1 - y0) * grow;
    g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    g.globalAlpha = 0.55 * fade; g.strokeStyle = '#ff5a20'; g.lineWidth = v.ts * 0.5;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(xe, ye); g.stroke();
    g.globalAlpha = 0.9 * fade; g.strokeStyle = '#ffd860'; g.lineWidth = v.ts * 0.2;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(xe, ye); g.stroke();
    if (grow >= 1) {
      const r = v.ts * (0.25 + 0.4 * Math.min(1, (a - 0.45) / 0.3));
      const gr = g.createRadialGradient(x1, y1, 0, x1, y1, r);
      gr.addColorStop(0, 'rgba(255,240,180,' + (0.9 * fade).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(255,90,20,0)');
      g.globalAlpha = 1; g.fillStyle = gr; g.fillRect(x1 - r, y1 - r, r * 2, r * 2);
    }
    g.restore();
  };

  /* ---- 真大魔王バーンの技（2026年10月21日。演出の方向性はデザイン見本どおり：金白の光に黒紫の縁。白い床に埋もれないよう暗い輪郭を付ける）。
   * 見た目だけ。コマ数・時間は攻撃の回数やターンとは無関係で、当たりはゲーム側で1回だけ決まっている（範囲＝予告のマス） ---- */
  const DARK = '#2a0a3c', MID = '#7a3cc8', GOLD = '#ffd870', CORE = '#fffbe8';
  // 黒紫の縁 → 金 → 白の芯、の3重の線
  const glowStroke = (g, v, w, path) => {
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = DARK; g.lineWidth = v.k * w * 2.2; path(); g.stroke();
    g.strokeStyle = GOLD; g.lineWidth = v.k * w * 1.2; path(); g.stroke();
    g.strokeStyle = CORE; g.lineWidth = v.k * w * 0.5; path(); g.stroke();
  };
  // カラミティエンド：バーンのまわり1マス（8マス）を、上 → 右 → 下 → 左 と時計回りに斬撃が走る（残像が回る）
  FX.draw.cslash = function (g, f, a, v) {
    const x = cx(v, f.c.x), y = cy(v, f.c.y) - v.ts * 0.1, R = v.ts * 1.0;
    tileFill(g, v, f.tiles, '#f0d8ff', 0.45 * (1 - a));
    const head = -Math.PI / 2 + ease(Math.min(1, a / 0.75)) * Math.PI * 2;   // 上から時計回りに1周
    for (let i = 0; i < 5; i++) {   // 残像（後ろほど薄く細い）
      const h = head - i * 0.32, tail = h - 0.9, al = (a < 0.7 ? 1 : (1 - a) / 0.3) * (1 - i * 0.18);
      if (h < -Math.PI / 2 + 0.05) continue;
      g.globalAlpha = Math.max(0, al);
      glowStroke(g, v, 6 - i * 0.9, () => { g.beginPath(); g.arc(x, y, R + i * v.k * 2, Math.max(-Math.PI / 2, tail), h); });
    }
    // 刃先のきらめき
    g.globalAlpha = 1 - a; g.fillStyle = CORE;
    const hx = x + Math.cos(head) * R, hy = y + Math.sin(head) * R;
    g.beginPath(); g.moveTo(hx, hy - 10 * v.k); g.lineTo(hx + 3 * v.k, hy); g.lineTo(hx, hy + 10 * v.k); g.lineTo(hx - 3 * v.k, hy); g.fill();
    g.globalAlpha = 1;
  };
  // カラミティウォール：バーンの足元から外へ、1マスずつ順に地面から衝撃波の壁が噴き上がる（3マス先まで。内側も範囲）
  FX.draw.cwall = function (g, f, a, v) {
    const el = a * f.dur, step = f.step, rise = f.rise;
    for (const t of f.tiles) {
      const r = Math.max(Math.abs(t.x - f.c.x), Math.abs(t.y - f.c.y)), t0 = (r - 1) * step, e = (el - t0) / rise;
      if (e < 0 || e > 1.6) continue;
      const k = Math.min(1, e), fade = e > 1 ? 1 - (e - 1) / 0.6 : 1;
      const bx = v.ox + t.x * v.ts, by = v.oy + (t.y + 0.92) * v.ts, w = v.ts, hgt = v.ts * (0.5 + 0.9 * Math.sin(k * Math.PI * 0.5));
      // 床の光（予告のマスと同じ所だけ）
      g.globalAlpha = 0.4 * fade; g.fillStyle = '#e8c8ff'; g.fillRect(bx, by - v.ts * 0.92, w, v.ts);
      // 地面から立ち上がるとげの壁（黒紫の縁 → 紫 → 金の芯）
      const sp = 3;
      for (let i = 0; i < sp; i++) {
        const s = rnd(f.seed + t.x * 31 + t.y * 17, i), px = bx + w * (0.18 + 0.32 * i) + (s - 0.5) * w * 0.1, ph = hgt * (0.65 + 0.35 * s) * (i === 1 ? 1.15 : 1);
        g.globalAlpha = fade;
        for (const [col, ww] of [[DARK, 0.2], [MID, 0.14], [GOLD, 0.08], [CORE, 0.03]]) {
          g.fillStyle = col; g.beginPath(); g.moveTo(px - w * ww, by); g.lineTo(px, by - ph); g.lineTo(px + w * ww, by); g.closePath(); g.fill();
        }
      }
    }
    g.globalAlpha = 1;
  };
  // 天地魔闘の構えの反撃：はね返した瞬間の強い閃光（バーンとたけの間に金の×と光の放射）
  FX.draw.ccounter = function (g, f, a, v) {
    const bx = cx(v, f.c.x), by = cy(v, f.c.y) - v.ts * 0.3, px = cx(v, f.p.x), py = cy(v, f.p.y) - v.ts * 0.2;
    if (a < 0.25 && !FX.calm()) { g.globalAlpha = 0.5 * (1 - a / 0.25); g.fillStyle = '#fff8e0'; g.fillRect(0, 0, g.canvas.width, g.canvas.height); }   // 画面の閃光（控えめでは出さない）
    g.globalAlpha = a < 0.55 ? 1 : (1 - a) / 0.45;
    for (let i = 0; i < 3; i++) {   // 三方向の光が強く伸びる
      const ang = -Math.PI / 2 + i * Math.PI * 2 / 3, L = v.ts * (0.6 + 1.4 * ease(a));
      glowStroke(g, v, 4, () => { g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + Math.cos(ang) * L, by + Math.sin(ang) * L); });
    }
    const L2 = v.ts * 0.55 * (0.6 + 0.4 * ease(a));   // たけに当たる×の斬撃
    glowStroke(g, v, 4.5, () => { g.beginPath(); g.moveTo(px - L2, py - L2); g.lineTo(px + L2, py + L2); g.moveTo(px + L2, py - L2); g.lineTo(px - L2, py + L2); });
    g.globalAlpha = 1;
  };
  // 天地魔闘の構えの間の印（render.js から毎フレーム）：控えめな三方向の光（上・左下・右下）がゆっくり明滅
  FX.stanceAura = function (g, x, y, ts, k, now) {
    const pulse = 0.8 + 0.2 * Math.sin(now / 260);
    g.save(); g.globalAlpha = pulse;
    const v = { k };
    for (let i = 0; i < 3; i++) {
      const ang = -Math.PI / 2 + i * Math.PI * 2 / 3, r0 = ts * 0.55, r1 = ts * (0.85 + 0.06 * Math.sin(now / 200 + i));
      const ex = x + Math.cos(ang) * r1, ey = y + Math.sin(ang) * r1;
      glowStroke(g, v, 2.2, () => { g.beginPath(); g.moveTo(x + Math.cos(ang) * r0, y + Math.sin(ang) * r0); g.lineTo(ex, ey); });
      g.fillStyle = CORE; g.beginPath(); g.moveTo(ex, ey - 4 * k); g.lineTo(ex + 1.5 * k, ey); g.lineTo(ex, ey + 4 * k); g.lineTo(ex - 1.5 * k, ey); g.fill();
    }
    g.restore();
  };

  /* 真大魔王バーンの技の演出のコマ（ZIP truevearn_effects_v1。assets/fx/truevearn/）。256×256 の中心を、指定のマスの中心（＋縦のずれ）に合わせて
   * size マスの大きさで描く。コマは時間で順に切り替えるだけ（コマ数は攻撃の回数やターンとは無関係。当たりはゲーム側で1回だけ）。
   * f.frames：TS.Sprites.fxFrames のキー、f.from：使う最初のコマ、f.c：中心のマス、f.size：描く大きさ（マス）、f.dy：縦のずれ（マス）、f.flash：最初に画面を短く光らせる */
  FX.draw.vfxFrames = function (g, f, a, v) {
    const fr = TS.Sprites && TS.Sprites.fxFrames(f.frames); if (!fr) return;
    const list = fr.slice(f.from || 0), i = Math.min(list.length - 1, Math.floor(a * list.length)), img = list[i];
    if (f.tiles) tileFill(g, v, f.tiles, '#e8d0ff', 0.3 * (1 - a));   // 実際に当たるマス（予告と同じ範囲）を薄く
    if (f.flash && a < 0.2 && !FX.calm()) { g.globalAlpha = 0.45 * (1 - a / 0.2); g.fillStyle = '#fff8e0'; g.fillRect(0, 0, g.canvas.width, g.canvas.height); }
    const W = v.ts * f.size, x = cx(v, f.c.x) - W / 2, y = cy(v, f.c.y) + (f.dy || 0) * v.ts - W / 2;
    g.globalAlpha = i === list.length - 1 ? Math.min(1, (1 - a) * list.length) : 1;   // 最後のコマで消えていく
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(img, x, y, W, W);
    g.imageSmoothingEnabled = false; g.globalAlpha = 1;
  };
  // 天地魔闘の構えの間：控えめな光（tenchi_mato の 00）をバーンの後ろに（render.js から毎フレーム。絵が無ければコードで描く三方向の光）
  FX.stanceGlow = function (g, x, y, ts, k, now) {
    const fr = TS.Sprites && TS.Sprites.fxFrames('tenchiMato');
    if (!fr) { FX.stanceAura(g, x, y, ts, k, now); return; }
    const W = ts * 3;
    g.save(); g.globalAlpha = 0.8 + 0.15 * Math.sin(now / 300); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(fr[0], x - W / 2, y - W / 2, W, W); g.restore();
  };

  /* ---------------- 竜魔神バランの演出（ZIP baran-images-v2。assets/fx/dragonbaran/ の絵を SP.art.fx.db_* で使う） ----------------
   * 見た目だけ（当たり・ターンはゲーム側で1回だけ済んでいる）。大きさはマスの単位（絵の余白は切ってあるので、絵の幅＝見える幅）。
   * 演出の秒数はターンとは無関係。絵が読めないときは描かない（予告の赤いマス・数字は今までどおり出る） */
  const dbImg = (n) => { const A = TS.Sprites && TS.Sprites.art && TS.Sprites.art.fx; return A ? A['db_' + n] || null : null; };
  FX.DB = { doruoraGather: 140, doruoraPerTile: 90, doruoraFlyMin: 240, doruoraBurst: 300, gigaMove: 120, gigaHold: 380, gigaTrail: 420, sweepHit: 140, sweepDur: 520 };
  // 絵を (x, y) に置く。W：幅（ピクセル）、ang：回す角度、ax・ay：絵の中の基準（0〜1）、flipY：上下反転（左向きの竜の頭が逆さにならないように）
  function dbDraw(g, img, x, y, W, ang, ax, ay, alpha, flipY) {
    if (!img || alpha <= 0) return;
    const H = W * img.height / img.width;
    g.save(); g.translate(x, y); if (ang) g.rotate(ang); if (flipY) g.scale(1, -1);
    g.globalAlpha = Math.min(1, alpha); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(img, -W * (ax == null ? 0.5 : ax), -H * (ay == null ? 0.5 : ay), W, H);
    g.restore();
  }
  // 体の後ろ（render.js から毎フレーム。x：マスの中心、foot：マスの下端）：竜闘気の間の青い炎（2コマを交互に）
  FX.dragonBack = function (g, e, x, foot, ts, k, now) {
    if (!(e.dora > 0)) return;
    const img = dbImg(Math.floor(now / 150) % 2 ? 'aura_1' : 'aura_0');
    dbDraw(g, img, x, foot + ts * 0.05, ts * 2.5, 0, 0.5, 1, 0.85 + 0.15 * Math.sin(now / 180));
  };
  // 体の前：竜闘気の炎の手前側（薄く）、ドルオーラの溜め（両手の前の渦）、ギガブレイクの溜め（頭上の剣に雷が落ちる）
  FX.dragonFront = function (g, e, x, foot, ts, k, now) {
    if (e.dora > 0) { g.save(); g.globalCompositeOperation = 'lighter'; FX.dragonBack(g, e, x, foot, ts, k, now); g.restore(); }
    const c = e.charge;
    if (c && c.fx === 'doruora') dbDraw(g, dbImg('doruora_charge'), x, foot - ts * 0.95, ts * (1.05 + 0.08 * Math.sin(now / 90)), now / 160, 0.5, 0.5, 0.95);
    if (c && c.fx === 'giga') {   // 0.7秒ごとに雷が剣先へ落ちる（落ちている間 0.2秒）
      const ph = now % 700;
      if (ph < 200) {
        const tip = foot - ts * 2.78;
        dbDraw(g, dbImg('giga_bolt'), x, tip, ts * 1.1, 0, 0.5, 1, 1 - ph / 260);
        dbDraw(g, dbImg('giga_impact'), x, tip, ts * 0.7, 0, 0.5, 0.5, 0.9 - ph / 220);
      }
    }
  };
  // 竜闘気の始まり：足元に青い炎の輪が広がる
  FX.draw.doraStart = function (g, f, a, v) {
    dbDraw(g, dbImg('aura_ring'), cx(v, f.x), v.oy + (f.y + 1) * v.ts, v.ts * (1.4 + 1.2 * ease(a)), 0, 0.5, 1, a < 0.6 ? 1 : (1 - a) / 0.4);
  };
  // 竜闘気の終わり：まとっていた炎が外へはじけて消える
  FX.draw.doraBurst = function (g, f, a, v) {
    dbDraw(g, dbImg('aura_burst'), cx(v, f.x), v.oy + (f.y + 1) * v.ts - v.ts * 1.1, v.ts * (1.4 + 1.8 * ease(a)), 0, 0.5, 0.5, 1 - a);
  };
  /* ドルオーラ：両手の渦が光る（gather）→ 竜の頭が太い青い尾を引いて一直線に飛ぶ（fly）→ 着いた所で爆発（burst）。バランは動かない。
   * f.from：バランのマス、f.to：届く所（たけに当たればたけ、外れなら直線の端）、f.dx・f.dy：向き */
  FX.draw.dbDoruora = function (g, f, a, v) {
    const B = FX.DB, age = a * f.dur, ts = v.ts;
    const x0 = cx(v, f.from.x), y0 = v.oy + (f.from.y + 1) * ts - ts * 0.95, x1 = cx(v, f.to.x), y1 = cy(v, f.to.y);
    const ang = Math.atan2(f.dy, f.dx), flip = f.dx < 0;
    if (age < f.gather) { dbDraw(g, dbImg('doruora_charge'), x0, y0, ts * (1.05 + 0.4 * age / f.gather), age / 60, 0.5, 0.5, 1); return; }
    const t = Math.min(1, (age - f.gather) / f.fly), hx = x0 + (x1 - x0) * t, hy = y0 + (y1 - y0) * t;
    const fade = age > f.gather + f.fly ? 1 - (age - f.gather - f.fly) / (f.dur - f.gather - f.fly) : 1;
    // 太い青い尾（バランの手から頭まで）
    g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    for (const [w, col] of [[0.62, 'rgba(40,110,255,0.45)'], [0.4, 'rgba(90,190,255,0.7)'], [0.16, 'rgba(225,250,255,0.95)']]) {
      g.globalAlpha = fade; g.strokeStyle = col; g.lineWidth = ts * w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(hx, hy); g.stroke();
    }
    g.restore();
    if (t < 1) { const fr = Math.floor(age / 70) % 2, M = (TS.ASSETS && TS.ASSETS.dragonFxMeta) || {};
      dbDraw(g, dbImg('doruora_head_' + fr), hx, hy, ts * 1.9, ang, 0.86, (M.mouthY || [0.6, 0.6])[fr], 1, flip); }
    else {
      const b = (age - f.gather - f.fly) / (f.dur - f.gather - f.fly);
      dbDraw(g, dbImg('doruora_burst'), x1, y1, ts * (1.1 + 0.8 * ease(b)), 0, 0.5, 0.5, 1 - b);
    }
  };
  /* ギガブレイク（なぎ払い）：バランのまわりを雷の斬撃の弧がひと回り（予告したマスの上）、当たったマスに衝撃。
   * ポーズは render.js が突進・斬撃の絵にする（専用の絵が届くまで）。f.c：バランのマス、f.tiles：予告したマス、f.hit：当たったマス、f.dir：たけの向き */
  FX.draw.gigaSweep = function (g, f, a, v) {
    const B = FX.DB, age = a * f.dur, ts = v.ts, x = cx(v, f.c.x), y = cy(v, f.c.y);
    const start = Math.atan2(f.dir[1], f.dir[0]) - Math.PI * 0.75, sw = Math.min(1, age / (B.sweepHit * 2));   // たけの向きの少し手前から振り抜く
    for (let i = 0; i < 3; i++) {   // 弧の残像（先頭がいちばん濃い）
      const ang = start + Math.PI * 2 * Math.max(0, sw - i * 0.08);
      dbDraw(g, dbImg('giga_slash'), x + Math.cos(ang) * ts * 0.9, y + Math.sin(ang) * ts * 0.9, ts * 1.3, ang + Math.PI / 2, 0.5, 0.5, (1 - a) * (1 - i * 0.3));
    }
    for (const t of f.tiles) { const d = age - B.sweepHit; if (d >= 0 && d < 260) dbDraw(g, dbImg('giga_bolt'), cx(v, t.x), cy(v, t.y) + ts * 0.35, ts * 0.45, 0, 0.5, 1, 0.6 * (1 - d / 260)); }
    if (f.hit) { const d = age - B.sweepHit; if (d >= 0 && d < 300) dbDraw(g, dbImg('giga_impact'), cx(v, f.hit.x), cy(v, f.hit.y), ts * (1.1 + 0.5 * d / 300), 0, 0.5, 0.5, 1 - d / 300); }
  };
  /* ギガブレイク：f.from → f.to を f.move ミリ秒で一気に（バランの位置と突進のポーズは render.js がこの演出から決める）。
   * 通ったマスに短い雷と斬撃の残像、止まった所で斬撃の弧、当たったマスに衝撃。f.path：通ったマス、f.hit：当たったマス（無ければ null） */
  FX.draw.gigaDash = function (g, f, a, v) {
    const B = FX.DB, age = a * f.dur, ts = v.ts, n = Math.max(1, f.path.length);
    const ang = Math.atan2(f.dir[1], f.dir[0]), x0 = cx(v, f.from.x), y0 = cy(v, f.from.y), x1 = cx(v, f.to.x), y1 = cy(v, f.to.y);
    const t = Math.min(1, age / f.move), L = Math.hypot(x1 - x0, y1 - y0) * t;
    // 雷の筋（通った所まで伸び、止まったあと消えていく）
    if (L > 0) dbDraw(g, dbImg('giga_streak'), x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, L + ts * 0.6, ang, 1, 0.5, age < f.move ? 1 : 1 - (age - f.move) / (f.dur - f.move));
    // 通ったマスごとの短い残像（雷と斬撃）
    f.path.forEach((p, i) => {
      const at = f.move * (i + 1) / n, d = age - at; if (d < 0 || d > B.gigaTrail) return;
      const al = 1 - d / B.gigaTrail;
      dbDraw(g, dbImg('giga_slash'), cx(v, p.x), cy(v, p.y), ts * 0.85, ang, 0.5, 0.5, al * 0.8);
      dbDraw(g, dbImg('giga_bolt'), cx(v, p.x), cy(v, p.y) + ts * 0.3, ts * 0.45, 0, 0.5, 1, al * 0.7);
    });
    // 当たったマス：衝撃
    if (f.hit) { const at = f.move * f.hitI / n, d = age - at; if (d >= 0 && d < 280) dbDraw(g, dbImg('giga_impact'), cx(v, f.hit.x), cy(v, f.hit.y), ts * (1.1 + 0.5 * d / 280), 0, 0.5, 0.5, 1 - d / 280); }
    // 変身中のたけのギガブレイク：通り抜けた敵すべて（f.hits。i：始まりからのマス数、f.n：突進のマス数）
    if (f.hits) for (const h of f.hits) { const at = f.move * Math.min(1, h.i / (f.n || 1)), d = age - at; if (d >= 0 && d < 280) dbDraw(g, dbImg('giga_impact'), cx(v, h.x), cy(v, h.y), ts * (1.1 + 0.5 * d / 280), 0, 0.5, 0.5, 1 - d / 280); }
    // 止まった所：斬撃の弧（少しのあいだ残る）
    if (age >= f.move) { const d = (age - f.move) / (f.dur - f.move); dbDraw(g, dbImg('giga_slash'), x1 + Math.cos(ang) * ts * 0.55, y1 + Math.sin(ang) * ts * 0.55 - ts * 0.4, ts * 1.7, ang, 0.5, 0.5, d < 0.5 ? 1 : (1 - d) / 0.5); }
  };

  /* フレイザードの床の技 v2（ZIP frey_floor_fx_v1・試写中。D.HAZARD_FX_V2）：マスごとに6コマ（64×64・接地点＝マスの中央）を最近傍で等倍に。
   * f.delays[i]：そのマスの始まりの遅れ（ミリ秒）。氷は全部0（一斉）、炎はフレイザードからの距離で遅らせる（波）。
   * コマの長さは FX.FREY.frames（ZIPの試写用の値。ゲームの仕様ではない）。見た目だけ：判定はゲーム側で1回だけ済んでいる */
  FX.FREY = { frames: [70, 60, 70, 100, 90, 130], fireStep: 140, hitFrame: 2 };
  FX.FREY.total = () => FX.FREY.frames.reduce((a, b) => a + b, 0);
  FX.FREY.hitAt = () => FX.FREY.frames.slice(0, FX.FREY.hitFrame).reduce((a, b) => a + b, 0);   // 大きく噴き出すコマの始まり
  FX.draw.freyFloor = function (g, f, a, v) {
    const fr = TS.Sprites && TS.Sprites.fxFrames(f.frames); if (!fr) return;
    const age = a * f.dur, L = FX.FREY.frames, ts = v.ts;
    g.imageSmoothingEnabled = false;
    f.tiles.forEach((t, i) => {
      let lt = age - (f.delays ? f.delays[i] : 0); if (lt < 0) return;
      let j = 0; while (j < L.length && lt >= L[j]) { lt -= L[j]; j++; }
      if (j >= L.length) return;
      g.drawImage(fr[j], v.ox + t.x * ts - ts / 2, v.oy + t.y * ts - ts, ts * 2, ts * 2);
    });
  };

  /* 真魔剛竜剣＋ドラゴニックオーラの盾の2マス攻撃：青い斬撃（ZIP slash_aura_v2）。見た目だけ（当たりはゲーム側で1回だけ済んでいる）。
   *  launch（たけの前）→ wave（1マス目から2マス目へ飛ぶ）→ hit（当たった各マス。手前は飛んでいる途中、奥は届いた時）。
   *  コマの時間は ZIP の試写用の値（1コマ30ms・全体約0.3秒）。f.from：たけのマス、f.dx・f.dy：向き、f.hits：当たったマス */
  FX.SLASH = { frame: 30, scale: 1.5 };   // scale：絵の大きさ（1＝等倍。11月4日「もう少し大きく」で1.5倍）
  FX.SLASH.launch = () => 3 * FX.SLASH.frame;
  FX.SLASH.wave = () => 3 * FX.SLASH.frame;
  FX.SLASH.hitAt = (t, f) => (Math.max(Math.abs(t.x - f.from.x), Math.abs(t.y - f.from.y)) >= 2 ? FX.SLASH.launch() + FX.SLASH.wave() : FX.SLASH.launch());   // 当たりの表示の時間
  FX.draw.slashAura = function (g, f, a, v) {
    const SP = TS.Sprites, L = SP && SP.fxFrames('slashLaunch'), W = SP && SP.fxFrames('slashWave'), H = SP && SP.fxFrames('slashHit');
    if (!L || !W || !H) return;
    const age = a * f.dur, fr = FX.SLASH.frame, ts = v.ts, ang = Math.atan2(f.dy, f.dx);
    const put = (img, tx, ty, rot) => { const x = v.ox + (tx + 0.5) * ts, y = v.oy + (ty + 0.5) * ts; g.save(); g.translate(x, y); if (rot) g.rotate(ang); g.imageSmoothingEnabled = false; const S = ts * FX.SLASH.scale; g.drawImage(img, -S, -S, S * 2, S * 2); g.restore(); };
    const lt = FX.SLASH.launch(), wt = FX.SLASH.wave();
    if (age < lt) put(L[Math.min(2, Math.floor(age / fr))], f.from.x + f.dx * 0.6, f.from.y + f.dy * 0.6, true);
    else if (age < lt + wt) { const q = (age - lt) / wt; put(W[Math.min(2, Math.floor((age - lt) / fr))], f.from.x + f.dx * (1 + q), f.from.y + f.dy * (1 + q), true); }
    for (const t of f.hits || []) { const h = age - FX.SLASH.hitAt(t, f); if (h >= 0 && h < 4 * fr) put(H[Math.floor(h / fr)], t.x, t.y, true); }
  };

  TS.FX = FX;

  /* ---------- メタルキング（レア敵。2026年11月17日） ----------
   * イオナズン（見た目だけ）：画面のあちこちで、6コマの爆発（ZIP の絵。上段の左→右、下段の左→右）を時間差で重ねる。
   *  ダメージの判定はゲーム側で1回だけ済んでいる（爆発の数とは関係ない）。爆発の位置は画面に対する割合（f.bursts）で、カメラが動いても画面全体。
   *  スマホ向けに数を抑える（通常9か所・「演出：控えめ」5か所）。絵が読めていなければ、光の輪だけ */
  const IONA_FRAME = 75;   // 1コマの長さ（ms）
  FX.ionaBursts = function (seed) {
    const n = FX.calm() ? 5 : 9, out = [];
    for (let i = 0; i < n; i++) out.push({ fx: 0.12 + 0.76 * rnd(seed, i * 3 + 1), fy: 0.12 + 0.7 * rnd(seed, i * 3 + 2), d: Math.round(i * 95 + rnd(seed, i * 3 + 3) * 60), s: 0.8 + 0.6 * rnd(seed, i * 7 + 5) });
    return out;
  };
  FX.draw.iona = function (g, f, a, v) {
    const W = g.canvas.width, H = g.canvas.height, age = a * f.dur, fr = TS.Sprites && TS.Sprites.fxFrames && TS.Sprites.fxFrames('iona');
    const unit = Math.min(W, H) * 0.42;
    g.save(); g.globalCompositeOperation = 'lighter';
    // 画面全体の光（はじめに強く、だんだん消える）
    const glow = Math.max(0, 1 - age / 900) * 0.28;
    if (glow > 0) { g.fillStyle = `rgba(255,170,80,${glow})`; g.fillRect(0, 0, W, H); }
    const one = (x, y, size, t) => {
      const i = Math.floor(t / IONA_FRAME);
      if (t < 0 || i > 5) return;
      if (fr) { g.drawImage(fr[i], x - size / 2, y - size / 2, size, size); return; }
      const r = size * 0.5 * (0.3 + i / 6), al = 1 - i / 6;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(255,240,200,${al})`); gr.addColorStop(0.6, `rgba(255,140,40,${al * 0.7})`); gr.addColorStop(1, 'rgba(160,60,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    };
    for (const b of f.bursts) one(b.fx * W, b.fy * H, unit * b.s, age - b.d);
    // メタルキングの所と、当たったときはたけの所にも
    if (f.x != null) one(v.ox + (f.x + 0.5) * v.ts, v.oy + (f.y + 0.5) * v.ts, v.ts * 3, age);
    if (f.px != null) one(v.ox + (f.px + 0.5) * v.ts, v.oy + (f.py + 0.5) * v.ts, v.ts * 3.4, age - f.hitAt);
    g.restore();
  };
  // 予告中（魔力が膨れ上がる）：体のまわりに脈打つ光（見た目だけ。判定はゲーム側）
  FX.ionaAura = function (g, x, y, ts, now) {
    const p = 0.5 + 0.5 * Math.sin(now / 110), r = ts * (1.1 + 0.25 * p);
    g.save(); g.globalCompositeOperation = 'lighter';
    const gr = g.createRadialGradient(x, y, ts * 0.2, x, y, r);
    gr.addColorStop(0, `rgba(255,220,140,${0.35 + 0.25 * p})`); gr.addColorStop(0.6, `rgba(255,120,40,${0.22 + 0.15 * p})`); gr.addColorStop(1, 'rgba(170,70,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.restore();
  };
  /* 逃走（ルーラのように光に包まれて消える）：足元から光の柱が立ち、絵が白く光りながら細く上へ消え、光の粒が上へ */
  FX.draw.kingWarp = function (g, f, a, v) {
    const x = v.ox + (f.x + 0.5) * v.ts, foot = v.oy + (f.y + 1) * v.ts, ts = v.ts;
    const fr = TS.Sprites && TS.Sprites.enemyFrames && TS.Sprites.enemyFrames(f.sprite), img = fr && fr[0];
    g.save();
    if (img && a < 0.55) {
      const b = a / 0.55, dw = ts * (img.logical || img.width) / 32, dh = dw * (1 - b * 0.4), w = dw * (1 - b * 0.85);
      const top = foot - (img.footY ? dw * img.footY / img.height : dw) - b * ts * 1.2;
      g.globalAlpha = 1 - b; g.drawImage(img, x - w / 2, top, w, dh);
      g.globalAlpha = Math.min(1, b * 1.6) * (1 - b * 0.5); g.drawImage(TS.Sprites.tinted(img, '#ffffff'), x - w / 2, top, w, dh);
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'lighter';
    const col = a < 0.7 ? 1 : (1 - a) / 0.3, cw = ts * (0.9 - a * 0.6);
    const gr = g.createLinearGradient(x - cw / 2, 0, x + cw / 2, 0);
    gr.addColorStop(0, 'rgba(160,220,255,0)'); gr.addColorStop(0.5, `rgba(235,250,255,${0.85 * col})`); gr.addColorStop(1, 'rgba(160,220,255,0)');
    g.fillStyle = gr; g.fillRect(x - cw / 2, foot - ts * (1.5 + a * 6), cw, ts * (1.5 + a * 6));
    const n = FX.n(14);
    for (let i = 0; i < n; i++) {
      const t = (a * 1.4 + rnd(f.seed, i)) % 1, px = x + (rnd(f.seed, i + 40) - 0.5) * ts * 1.4, py = foot - t * ts * 4;
      g.fillStyle = `rgba(220,245,255,${(1 - t) * col})`; g.fillRect(px, py, v.k * 2, v.k * 2);
    }
    g.restore();
  };
})(globalThis.TS = globalThis.TS || {});
