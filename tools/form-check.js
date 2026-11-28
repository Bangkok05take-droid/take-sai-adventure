// 変身（2026年11月28日）の確認：node tools/form-check.js [出力フォルダ]（既定 docs/forms/）。幅390
// 試練に勝つ前はふつうのメニュー → 勝ったあと：「攻撃」長押しで向き変更 →「メニュー」で ほかの2つの姿（選ぶと変身・閉じるで戻る）。ターンは進まない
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
    await p.tap('#b-menu'); await p.waitForTimeout(400);
    const pk = await p.evaluate(() => ({ open: !document.getElementById('form-picker').hidden, opts: [...document.querySelectorAll('#form-picker .form-opt')].map((b) => b.dataset.form), menu: document.getElementById('b-menu').textContent, modal: TS.UI.modals.length }));
    if (!cleared) { chk(!pk.open && pk.modal === 1, '試練に勝つ前は、ふつうのメニュー ' + JSON.stringify(pk)); await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); }); continue; }
    chk(pk.open && pk.opts.join() === 'truevearn,dragonbaran' && pk.menu === '閉じる' && !pk.modal, '向き変更中にメニュー：ほかの2つの姿・メニューは「閉じる」 ' + JSON.stringify(pk));
    await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, 'picker_take.jpg'), quality: 85 });
    await p.tap('#form-picker [data-form="truevearn"]'); await p.waitForTimeout(600);
    let st = await p.evaluate(() => ({ form: TS.UI.S.run.form, open: !document.getElementById('form-picker').hidden, menu: document.getElementById('b-menu').textContent, turn: TS.UI.S.run.turn }));
    chk(st.form === 'truevearn' && !st.open && st.menu === 'メニュー' && st.turn === t0, '真大魔王バーンに変身（ターンは進まない） ' + JSON.stringify(st));
    await p.screenshot({ path: path.join(OUT, 'form_vearn.jpg'), quality: 85 });
    await fd(); await p.waitForTimeout(550); await fu(); await p.waitForTimeout(150); await p.tap('#b-menu'); await p.waitForTimeout(400);
    const pk2 = await p.evaluate(() => [...document.querySelectorAll('#form-picker .form-opt')].map((b) => b.dataset.form + ':' + b.textContent).join());
    chk(pk2.startsWith('take:勇者') && pk2.includes('dragonbaran'), 'バーンのときは 勇者と バラン ' + pk2);
    await p.screenshot({ path: path.join(OUT, 'picker_vearn.jpg'), quality: 85 });
    await p.tap('#form-picker [data-form="dragonbaran"]'); await p.waitForTimeout(600);
    st = await p.evaluate(() => TS.UI.S.run.form); chk(st === 'dragonbaran', 'バランに変身'); await p.screenshot({ path: path.join(OUT, 'form_baran.jpg'), quality: 85 });
    // 閉じる
    await fd(); await p.waitForTimeout(550); await fu(); await p.waitForTimeout(150); await p.tap('#b-menu'); await p.waitForTimeout(300); await p.tap('#b-menu'); await p.waitForTimeout(300);
    st = await p.evaluate(() => ({ open: !document.getElementById('form-picker').hidden, menu: document.getElementById('b-menu').textContent, form: TS.UI.S.run.form }));
    chk(!st.open && st.menu === 'メニュー' && st.form === 'dragonbaran', '「閉じる」で何も変えずに戻る ' + JSON.stringify(st));
  }
  chk(!errs.length, 'エラーなし ' + errs.join(' / '));
  await b.close(); srv.close(); console.log(`\n${ok} OK / ${ng} NG`);
})();
