// 村の奥の遺跡（最後の試練の間の扉。2026年11月28日）の確認：node tools/trial-gate-check.js [出力フォルダ]（既定 docs/trial-gate/）。幅360・390・430
// 絵が読める・寺院と建設予定地が無い・石段を上がれる・壁の上は歩けない・扉で「準備中」・ほかの施設はそのまま・村の全体像（確認用）
const { chromium } = (() => { try { return require('playwright'); } catch (e) { return require('/opt/node22/lib/node_modules/playwright'); } })();
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.argv[2] || path.join(ROOT, 'docs', 'trial-gate');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); }).listen(8867);
let ok = 0, ng = 0; const chk = (c, m) => { if (c) ok++; else ng++; console.log(c ? 'OK' : 'NG', m); };
(async () => {
  const b = await chromium.launch();
  for (const w of [360, 390, 430]) {
    const p = await (await b.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })).newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto('http://localhost:8867/'); await p.waitForTimeout(300);
    await p.evaluate(() => { localStorage.clear(); const G = TS.Game, S = G.newState(), V = S.village; V.story.introDone = true; V.seenIntro = true; V.story.chapter = 4; V.funds = 1234;
      V.built.smith1 = true; V.built.diner = true; V.built.museum = true; V.built.yanai_statue = true; G.applyFacilities(V); TS.Save.save(S); });
    await p.reload(); await p.waitForTimeout(700); await p.tap('#btn-continue'); await p.waitForTimeout(1800);
    await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); });
    const v = await p.evaluate(() => { const vv = TS.UI.vview, VL = TS.Village, s = vv.solid, at = (x, y) => s[y * VL.MW + x];
      return { gate: !!vv.gate, site: vv.hits.some((h) => h.kind === 'site'), gateHit: vv.hits.some((h) => h.kind === 'gate'), stairs: [7, 8, 9, 10, 11, 12].every((x) => !at(x, 2) && !at(x, 3)) && !at(9, 1) && !at(10, 1) && at(9, 0),
        walls: [0, 3, 6, 13, 16, 19].every((x) => at(x, 1) && at(x, 2) && at(x, 3)), plaza: [0, 5, 9, 14, 19].every((x) => !at(x, 4) && !at(x, 5)), funds: TS.UI.S.village.funds,
        facs: vv.hits.filter((h) => h.kind === 'fac').map((h) => h.id).sort().join() }; });
    chk(v.gate && !v.site && v.gateHit, `${w} 遺跡の絵・建設予定地なし・扉のタップ範囲 ${JSON.stringify(v)}`);
    chk(v.stairs && v.walls && v.plaza, `${w} 石段は歩ける・両わきの壁は歩けない・石畳は歩ける`);
    chk(v.facs === 'depart,develop,diner,museum,shop,smith,storage' && v.funds === 1234, `${w} ほかの施設・村の資金はそのまま`);
    // 扉へ歩く（石段のいちばん上で上を向く）
    await p.evaluate(() => { const W = TS.UI.walker; W.x = 9; W.y = 6; W.path = []; });
    for (let i = 0; i < 9; i++) { await p.keyboard.press('ArrowUp'); await p.waitForTimeout(260); if (await p.$('.modal')) break; }
    const m = await p.evaluate(() => ({ title: (document.querySelector('.modal h2') || {}).textContent, pos: [TS.UI.walker.x, TS.UI.walker.y] }));
    chk(m.title === '最後の試練の間' && m.pos[1] === 1, `${w} 石段を上がって扉の前で「最後の試練の間（準備中）」 ${JSON.stringify(m)}`);
    if (w === 390) { await p.screenshot({ path: path.join(OUT, '2_gate_talk.jpg'), quality: 85 }); }
    await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); });
    await p.waitForTimeout(300);
    if (w === 390) await p.screenshot({ path: path.join(OUT, '1_phone_top.jpg'), quality: 85 });
    // 扉のタップ（離れた所から）→ 歩いて行って案内
    await p.evaluate(() => { const W = TS.UI.walker; W.x = 9; W.y = 3; W.path = []; });
    await p.waitForTimeout(300);
    const hp = await p.evaluate(() => { const h = TS.UI.vview.hits.find((x) => x.kind === 'gate'), r = document.getElementById('village-canvas').getBoundingClientRect(); return { x: r.left + h.x + h.w / 2, y: r.top + h.y + h.h * 0.4 }; });
    await p.touchscreen.tap(hp.x, hp.y); await p.waitForTimeout(2500);
    chk(await p.evaluate(() => (document.querySelector('.modal h2') || {}).textContent === '最後の試練の間'), `${w} 扉をタップしても案内`);
    await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); });
    // 施設が使える（鍛冶屋の前で上）
    await p.evaluate(() => { const W = TS.UI.walker; W.x = 3; W.y = 9; W.path = []; }); await p.waitForTimeout(200); await p.keyboard.press('ArrowUp'); await p.waitForTimeout(500);
    chk(await p.evaluate(() => (document.querySelector('.modal h2') || {}).textContent.includes('鍛冶屋')), `${w} 鍛冶屋が開く`);
    await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); });
    chk(!errs.length, `${w} エラーなし ${errs.join(' / ')}`);
    if (w === 390) {
      // 村の全体像（確認用）：画面を大きくして全部を1枚に
      await p.setViewportSize({ width: 900, height: 1900 }); await p.waitForTimeout(600);
      await p.screenshot({ path: path.join(OUT, '0_overview.jpg'), quality: 80 });
    }
    await p.context().close();
  }
  await b.close(); srv.close(); console.log(`\n${ok} OK / ${ng} NG`);
})();
