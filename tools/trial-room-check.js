// 最後の試練の間（2026年11月28日）の画面確認：node tools/trial-room-check.js [出力フォルダ]（既定 docs/trial-room/）。幅360・390・430
// 村の奥の扉（開く前は条件の案内）→ 扉を開ける → 2体と同時に戦う（数十手番、エラーなし）→ 負けても持ち物そのままで村へ
const { chromium } = (() => { try { return require('playwright'); } catch (e) { return require('/opt/node22/lib/node_modules/playwright'); } })();
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.argv[2] || path.join(ROOT, 'docs', 'trial-room');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); }).listen(8868);
let ok = 0, ng = 0; const chk = (c, m) => { if (c) ok++; else ng++; console.log(c ? 'OK' : 'NG', m); };
(async () => {
  const b = await chromium.launch();
  for (const w of [360, 390, 430]) {
    const p = await (await b.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })).newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const mk = (open) => p.evaluate((open) => { localStorage.clear(); const G = TS.Game, S = G.newState(), V = S.village, st = V.story; st.introDone = true; V.seenIntro = true; st.chapter = 6; st.endingDone = true;
      for (const k of ['croc', 'flame', 'kill', 'baran', 'mist', 'vearn', 'truevearn']) st.defeated[k] = true; st.defeated.dragonbaran = open; V.cleared = true;
      V.bag.push(G.makeItem(S, 'herb'), G.makeItem(S, 'golden_sword'), G.makeItem(S, 'elixir')); V.keptLevel = { lvl: 60, exp: TS.Data.EXP_TABLE[60] }; TS.Save.save(S); }, open);
    const enter = async () => { await p.reload(); await p.waitForTimeout(700); await p.tap('#btn-continue'); await p.waitForTimeout(1500); await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); }); };
    const toGate = async () => { await p.evaluate(() => { const W = TS.UI.walker; W.x = 9; W.y = 2; W.path = []; }); await p.waitForTimeout(200); await p.keyboard.press('ArrowUp'); await p.waitForTimeout(400); await p.keyboard.press('ArrowUp'); await p.waitForTimeout(500); };
    await p.goto('http://localhost:8868/'); await p.waitForTimeout(300);
    await mk(false); await enter(); await toGate();
    chk(await p.evaluate(() => { const m = document.querySelector('.modal'); return m && m.innerText.includes('どちらも倒すと扉が開く') && !m.innerText.includes('扉を開ける'); }), `${w} 開く前は条件の案内`);
    chk(await p.evaluate(() => TS.UI.vview.gate && TS.UI.vview.gate.img === 'trialGateOff'), `${w} 開く前の扉は光っていない絵`);
    if (w === 390) { await p.evaluate(() => { while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); }); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, '0_gate_closed.jpg'), quality: 85 }); }
    await mk(true); await enter(); await toGate();
    const txt = await p.evaluate(() => (document.querySelector('.modal') || {}).innerText || '');
    chk(txt.includes('2体と同時に') && txt.includes('扉を開ける'), `${w} 開いたら挑戦の確認`);
    chk(await p.evaluate(() => TS.UI.vview.gate && TS.UI.vview.gate.img === 'trialGate'), `${w} 開いたら光る扉の絵`);
    if (w === 390) await p.screenshot({ path: path.join(OUT, '1_gate_confirm.jpg'), quality: 85 });
    await p.evaluate(() => [...document.querySelectorAll('.modal-buttons button')].find((x) => x.textContent.includes('扉を開ける')).click()); await p.waitForTimeout(1500);
    const st = await p.evaluate(() => { const r = TS.UI.S.run; return { screen: TS.UI.screen, trial: r && r.trial, hud: document.getElementById('h-floor').textContent, bosses: r && r.enemies.filter((e) => e.boss).map((e) => e.type), modals: TS.UI.modals.length, bg: r && r.map.bg, art: !!TS.Sprites.art.rooms.trialRoomBg }; });
    chk(st.screen === 'dungeon' && st.trial && st.bosses.join() === 'truevearn,dragonbaran' && st.bg === 'TRIAL_ROOM' && st.art && st.hud === '最後の試練の間', `${w} 試練の間で2体と戦う ${JSON.stringify(st)}`);
    await p.waitForTimeout(600);
    if (w === 390) await p.screenshot({ path: path.join(OUT, '2_trial_start.jpg'), quality: 85 });
    // 少し近づいて、数十手番（HPは多めに）
    await p.evaluate(() => { const pl = TS.UI.S.run.player; pl.maxhp = pl.hp = 99999; });
    for (let i = 0; i < 40; i++) { await p.evaluate(() => { TS.UI.lockUntil = 0; while (TS.UI.modals.length) TS.UI.modals[TS.UI.modals.length - 1].close(); }); await p.keyboard.press(i < 6 ? 'ArrowUp' : 'Space'); await p.waitForTimeout(140); }
    await p.waitForTimeout(800);
    if (w === 390) await p.screenshot({ path: path.join(OUT, '3_trial_fight.jpg'), quality: 85 });
    const f = await p.evaluate(() => { const r = TS.UI.S.run; return { turn: r.turn, hpLost: 99999 - r.player.hp, bosses: r.enemies.filter((e) => e.boss).length }; });
    chk(f.turn >= 30 && f.bosses === 2, `${w} 2体とも動く（たけが受けたダメージ ${f.hpLost}） ${JSON.stringify(f)}`);
    // 負け → 持ち物そのまま
    await p.evaluate(() => { const S = TS.UI.S, r = S.run; r.player.hp = 1; r.player.maxhp = 1; TS.Game._H.damagePlayer(S, r.enemies[0], 99999, [], 'テスト'); TS.UI.lockUntil = 0; });
    await p.evaluate(() => { TS.UI.debug.handleRunOver(); }); await p.waitForTimeout(500);
    const lose = await p.evaluate(() => (document.querySelector('.modal') || {}).innerText || '');
    chk(lose.includes('持ち物・お金・レベルは失わない'), `${w} 負けの画面`);
    if (w === 390) await p.screenshot({ path: path.join(OUT, '4_lose.jpg'), quality: 85 });
    await p.evaluate(() => [...document.querySelectorAll('.modal-buttons button')].find((x) => x.textContent.includes('村へ')).click()); await p.waitForTimeout(800);
    const back = await p.evaluate(() => ({ screen: TS.UI.screen, bag: TS.UI.S.village.bag.map((i) => i.id).sort().join(), lvl: TS.UI.S.village.keptLevel && TS.UI.S.village.keptLevel.lvl }));
    chk(back.screen === 'village' && back.bag.includes('golden_sword') && back.bag.includes('herb') && back.lvl >= 60, `${w} 村へ・持ち物とレベルはそのまま ${JSON.stringify(back)}`);
    chk(!errs.length, `${w} エラーなし ${errs.join(' / ')}`);
    await p.context().close();
  }
  await b.close(); srv.close(); console.log(`\n${ok} OK / ${ng} NG`);
})();
