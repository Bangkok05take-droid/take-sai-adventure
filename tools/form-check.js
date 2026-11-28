// 変身（2026年11月28日）の確認：node tools/form-check.js [出力フォルダ]（既定 docs/forms/）。幅390
// 試練に勝つ前は変わらない → 勝ったあと：「攻撃」長押しで向き変更 →「足元」で たけ→大魔王バーン→竜魔神バラン→たけ。ターンは進まない
const { chromium } = (() => { try { return require('playwright'); } catch (e) { return require('/opt/node22/lib/node_modules/playwright'); } })();
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.argv[2] || path.join(ROOT, 'docs', 'forms');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); }).listen(8869);
let ok = 0, ng = 0; const chk = (c, m) => { if (c) ok++; else ng++; console.log(c ? 'OK' : 'NG', m); };
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:8869/'); await p.waitForTimeout(300);
  for (const cleared of [false, true]) {
    await p.evaluate((cleared) => { localStorage.clear(); const G = TS.Game, S = G.newState(), V = S.village; V.story.introDone = true; V.seenIntro = true; V.story.trialCleared = cleared;
      G.takeReturnScroll(S); G.depart(S, 3131); S.run.enemies = []; TS.Save.save(S); }, cleared);
    await p.reload(); await p.waitForTimeout(700); await p.tap('#btn-continue'); await p.waitForTimeout(1500);
    await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); TS.UI.lockUntil = 0; });
    const fd = () => p.evaluate(() => document.querySelector('#b-face').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 31 })));
    const fu = () => p.evaluate(() => document.querySelector('#b-face').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 31 })));
    await fd(); await p.waitForTimeout(550); await fu(); await p.waitForTimeout(150);   // 長押し：向き変更
    const t0 = await p.evaluate(() => TS.UI.S.run.turn);
    const forms = [];
    for (let i = 0; i < 3; i++) { await p.tap('#b-foot'); await p.waitForTimeout(500); forms.push(await p.evaluate(() => TS.UI.S.run.form || 'take'));
      if (cleared && i < 2) await p.screenshot({ path: path.join(OUT, `form_${i + 1}.jpg`), quality: 85 }); }
    const t1 = await p.evaluate(() => TS.UI.S.run.turn);
    if (!cleared) chk(forms.join() === 'take,take,take', '試練に勝つ前は変身しない ' + forms);
    else chk(forms.join() === 'vearn,dragonbaran,take' && t1 === t0, '向き変更中に足元で 大魔王バーン→竜魔神バラン→たけ（ターンは進まない） ' + forms);
  }
  chk(!errs.length, 'エラーなし ' + errs.join(' / '));
  await b.close(); srv.close(); console.log(`\n${ok} OK / ${ng} NG`);
})();
