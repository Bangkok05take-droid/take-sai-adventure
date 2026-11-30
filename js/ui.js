/* 画面・入力・モーダル。ゲーム処理は TS.Game、描画は TS.Render に任せる。 */
(function (TS) {
  'use strict';
  const D = TS.Data, G = TS.Game, SV = TS.Save, SP = TS.Sprites, RD = TS.Render, AU = TS.Audio;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const UI = { S: null, screen: 'title', lockUntil: 0, modals: [], villageHits: [] };
  TS.UI = UI;
  const INPUT_LOCK_MS = 110;

  // ================= 起動 =================
  function boot() {
    SP.build(); SP.buildTiles();
    SP.loadArt();
    setAppHeight();
    window.addEventListener('resize', setAppHeight);
    window.addEventListener('orientationchange', () => setTimeout(setAppHeight, 200));
    // ページのスクロール・拡大を防ぐ（モーダル内のリストと、横向きなどで入りきらないタイトル画面はスクロール可）
    document.addEventListener('touchmove', (e) => { if (!e.target.closest('.modal-body, #screen-title')) e.preventDefault(); }, { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    /* 最初のユーザー操作で音を開始（自動再生の制限）。スマホは指を離したときが「操作」なので、離す・クリックでも呼ぶ。
     * タイトルでボタン（つづきから・はじめから・音・確認の画面のボタン）を押した操作ではファンファーレを始めない
     * （始めてすぐ次の画面の曲に切りかわるのを防ぐ）。背景・ロゴ・遊び方を押したときは、まだならここで1回だけ鳴らす */
    const unlock = (e) => {
      const t = e && e.target, btn = t && t.closest ? t.closest('button') : null;
      AU.titleQuiet = UI.screen === 'title' && !!btn && btn.id !== 'btn-help-title';
      AU.unlock();
    };
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(ev, unlock, true);
    AU.onChange = updateTitleHint;

    const loaded = SV.load();
    UI.S = loaded || G.newState();
    UI.loadedSave = !!loaded;   // 読み込めたセーブがあるときだけ、タイトルでの音の設定もそのセーブに書く
    AU.setEnabled(UI.S.settings.sound);
    applyVolumes();
    // アプリが裏に回ったら音楽の試聴を止め、音を一時停止。戻ったら再開（重ならない）
    document.addEventListener('visibilitychange', () => {
      document.body.classList.toggle('app-hidden', document.hidden); // 裏に回ったらタイトルの光の演出も止める
      // 試聴は止める。場面の曲は音の処理ごと一時停止し、戻ったら続きから（再開できなければ次のタップで再開）
      if (document.hidden) { if (TS.Music && TS.Music.current && !TS.Music.current.bgm) TS.Music.stop(0.05); AU.suspend(); if (UI.onMusicHidden) UI.onMusicHidden(); }
      else AU.resume();
    });
    applyFxSetting();
    watchNames();
    bindTitle(); bindVillage(); bindDungeon();
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    showTitle();
    AU.tryAutoplay();   // 操作なしで鳴らせるブラウザなら、タイトルのファンファーレをすぐ鳴らす
    setupTitleGate();   // 鳴らせないとき（ほとんどのスマホ）：「画面をタップしてはじめる」を全面に。タップで音楽が始まる
    updateTitleHint();
    requestAnimationFrame(loop);
  }

  function setAppHeight() {
    document.documentElement.style.setProperty('--app-h', window.innerHeight + 'px');
  }

  function save() { if (UI.started) SV.save(UI.S); }

  function showScreen(name) {
    if (UI.stopHold) UI.stopHold();
    if (UI.screen !== name) RD.clearFx();     // 画面が変わったら古い演出・数字を残さない
    applyFxSetting();
    UI.screen = name;
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === 'screen-' + name);
    // 場面の曲（同じ曲が流れていれば続ける）。タイトルはファンファーレを1回だけ、ボスの階は以前のボス曲
    AU.playBgm(name === 'dungeon' ? G.dungeonBgm(UI.S.run) : name === 'title' ? 'title' : 'village');
    if (name === 'village') { updateVillageHud(); resetWalker(); }
    if (name === 'dungeon') updateHud();
  }

  // ================= 描画ループ =================
  function loop(now) {
    try {
      if (UI.screen === 'dungeon' && UI.S.run) {
        RD.drawDungeon($('dungeon-canvas'), UI.S, now);
        // 最終決戦の準備中は、道具の確認などを閉じたら準備画面に戻す（準備中は時間が止まっている）
        const fin = UI.S.run.final;
        if (fin && fin.stage === 'prep' && fin.cutsceneSeen && !UI.prepHold && !UI.modals.length && !UI.S.run.over) openFinalPrep();
      }
      else if (UI.screen === 'village') { tickWalker(now); UI.vview = RD.drawVillage($('village-canvas'), UI.S.village, now, UI.walker); }
    } catch (e) { console.error(e); }
    requestAnimationFrame(loop);
  }

  // ================= モーダル =================
  /* opts: { title, html, buttons:[{label, cls, onClick(close), keep}], onClose, noClose, right } */
  function modal(opts) {
    const back = document.createElement('div');
    back.className = 'back';
    const m = document.createElement('div');
    m.className = 'modal' + (opts.cls ? ' ' + opts.cls : '');
    m.innerHTML = (opts.title ? `<h2>${opts.title}${opts.right ? `<span class="right">${opts.right}</span>` : ''}</h2>` : '') +
      (opts.tabs ? '<div class="tabs"></div>' : '') + '<div class="modal-body"></div><div class="modal-buttons"></div>';
    back.appendChild(m);
    $('modal-root').appendChild(back);
    const body = m.querySelector('.modal-body');
    if (typeof opts.html === 'string') body.innerHTML = opts.html; else if (opts.html) body.appendChild(opts.html);
    if (UI.stopHold) UI.stopHold();
    const handle = { el: m, body, back, opts, close };
    // モーダルを開いたタップの「後から来るclick」で誤って閉じたり押したりしないよう、
    // モーダル内で押し始めた操作（またはキーボード）だけを受け付ける
    let armed = false;
    back.addEventListener('pointerdown', () => { armed = true; });
    handle.accept = (e) => armed || e.detail === 0;
    back.addEventListener('click', (e) => { if (!handle.accept(e)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    UI.modals.push(handle);
    const btns = m.querySelector('.modal-buttons');
    const buttons = opts.buttons || [{ label: '閉じる' }];
    if (!buttons.length) btns.remove();
    for (const b of buttons) {
      const el = document.createElement('button');
      if (b.html) el.innerHTML = b.html; else el.textContent = b.label;   // html：アイコンつきのボタン（文字は label と同じにする）
      if (b.cls) el.className = b.cls;
      if (b.disabled) el.disabled = true;
      el.addEventListener('click', (e) => {
        if (!handle.accept(e) || UI.modals.indexOf(handle) < 0) return;   // 閉じたあとの連打は受けない
        AU.sfx('tap');
        if (b.onClick) { const r = b.onClick(handle); if (r === false || b.keep) return; }
        close();
      });
      btns.appendChild(el);
    }
    if (!opts.noClose) back.addEventListener('click', (e) => { if (e.target === back && handle.accept(e)) close(); });
    function close() {
      const i = UI.modals.indexOf(handle);
      if (i < 0) return;
      UI.modals.splice(i, 1);
      back.remove();
      if (opts.onClose) opts.onClose();
    }
    if (opts.onOpen) opts.onOpen(handle);
    return handle;
  }
  UI.modal = modal;
  function closeAllModals() { while (UI.modals.length) UI.modals[UI.modals.length - 1].close(); }
  function topModal() { return UI.modals[UI.modals.length - 1]; }

  function confirmBox(title, html, okLabel, onOk, cancelLabel) {
    return modal({ title, html, buttons: [
      { label: cancelLabel || 'やめる' },
      { label: okLabel || 'はい', cls: 'primary', onClick: () => { onOk(); } },
    ] });
  }
  function info(title, html, cb) { return modal({ title, html, onClose: cb }); }

  // 会話：lines = [[who, text], ...]
  /* 会話。lines：[話す人, セリフ]。話す人は D.CAST のID、ボスは 'boss:敵ID'、'narration' は語り（顔絵なし）。
   * opts.skip が true なら「スキップ」ボタン（再挑戦時など一度見た会話）。 */
  function speaker(w) {
    if (String(w).startsWith('boss:')) { const E = D.ENEMIES[w.slice(5)]; return { name: E ? E.name : '', portrait: w }; }
    const c = D.CAST[w] || D.CAST.villager;
    return { name: c.name, portrait: c.portrait && (TS.ASSETS && TS.ASSETS.portraits && TS.ASSETS.portraits[w] ? w : c.portrait) };
  }
  const fillNames = (t) => TS.Names.fill(String(t).replace(/\{(friend\d)\}/g, (m, k) => (D.CAST[k] ? D.CAST[k].name : m)));
  UI.fillNames = fillNames;
  /* 名前の置きかえ（2026年11月）：画面に出た文字の {take}・{sai} を、いま決まっている名前に置きかえる。
   * 文章は {take}・{sai} の印のまま作り、画面に入った時点で文字（テキスト）として置きかえるので、名前はHTMLとして解釈されない。
   * 会話・メッセージ・お知らせ・説明・ボタンなど、どこから出た文字でも漏れなく置きかわる（描く前に置きかえるので印は見えない） */
  const NAME_RE = /\{(take|sai)\}/;
  const NAME_ATTRS = ['alt', 'title', 'aria-label', 'placeholder'];
  // 置きかえた場所を覚えておき、名前を変えたら置きかえ直す（もとの印つきの文を持つ。画面から消えたものは忘れる）
  const nameMemo = new WeakMap(), nameRefs = new Set();
  function putName(node, attr, tpl) {
    const out = TS.Names.fill(tpl), key = attr ? node : node;
    let m = nameMemo.get(key); if (!m) { m = {}; nameMemo.set(key, m); nameRefs.add(new WeakRef(key)); }
    m[attr || '#'] = { tpl, out };
    if (attr) node.setAttribute(attr, out); else node.nodeValue = out;
    if (nameRefs.size > 3000) for (const r of nameRefs) { const n = r.deref(); if (!n || !n.isConnected) nameRefs.delete(r); }
  }
  function fillAttrs(el) { for (const a of NAME_ATTRS) { const v = el.getAttribute(a); if (v && NAME_RE.test(v)) putName(el, a, v); } }
  function fillNode(root) {
    if (root.nodeType === 3) {
      const m = nameMemo.get(root), v = root.nodeValue;
      if (NAME_RE.test(v)) putName(root, null, v);
      else if (m && m['#'] && m['#'].out !== v) delete m['#'];   // ほかの文に書きかわった：覚えていた文は捨てる
      return;
    }
    if (root.nodeType !== 1 || root.tagName === 'SCRIPT' || root.tagName === 'STYLE') return;
    fillAttrs(root);
    root.querySelectorAll('[alt],[title],[aria-label],[placeholder]').forEach(fillAttrs);
    if (!NAME_RE.test(root.textContent)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (NAME_RE.test(n.nodeValue)) putName(n, null, n.nodeValue);
  }
  // 名前を変えたあと：画面に出ている文字を新しい名前で置きかえ直す
  function refillNames() {
    for (const r of nameRefs) {
      const n = r.deref(); if (!n || !n.isConnected) { nameRefs.delete(r); continue; }
      const m = nameMemo.get(n); if (!m) continue;
      for (const k of Object.keys(m)) {
        const e = m[k], cur = k === '#' ? n.nodeValue : n.getAttribute(k);
        if (cur !== e.out) { delete m[k]; continue; }   // 途中で別の文になっていたら触らない
        putName(n, k === '#' ? null : k, e.tpl);
      }
    }
  }
  UI.refillNames = refillNames;
  function watchNames() {
    fillNode(document.body);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData' || m.type === 'attributes') fillNode(m.target);
        else m.addedNodes.forEach(fillNode);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: NAME_ATTRS });
  }
  /* 名前の入力（はじめから・村のメニューの「名前の変更」）。1〜8文字・前後の空白は取る・空欄なら入力を促す。
   * 決定ボタンを押したときだけ onOk（やめる・外側のタップでは何も変えない）。変換中の Enter では決定しない */
  function openNameEntry(o) {
    const cur = TS.Names.normalize(o.names), NM = TS.Names;
    const field = (k, label) => `<label class="nm-field"><span class="nm-label">${label}</span>
      <input type="text" data-k="${k}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="${k === 'take' ? 'next' : 'done'}" inputmode="text">
      <span class="nm-info"><span class="nm-err" aria-live="polite"></span><span class="nm-count"></span></span></label>`;
    let done = false;
    const h = modal({ title: o.title, cls: 'name-modal', html: `<p class="note">${o.lead || ''}</p>` + field('take', '主人公の名前') + field('sai', '恋人の名前'),
      onClose: () => { if (!done && o.onCancel) o.onCancel(); },
      buttons: [{ label: 'やめる' }, { label: o.okLabel, cls: 'primary', keep: true, onClick: () => submit() }] });
    const ins = [...h.body.querySelectorAll('input')];
    ins.forEach((el) => { el.value = cur[el.dataset.k]; });
    const check = (el, show) => {
      const p = NM.problem(el.value), lab = el.closest('.nm-field');
      lab.querySelector('.nm-count').textContent = NM.len(NM.clean(el.value)) + '/' + NM.MAX;
      lab.querySelector('.nm-err').textContent = show && p ? p : '';
      lab.classList.toggle('bad', !!(show && p));
      return p;
    };
    ins.forEach((el) => {
      check(el, false);
      el.addEventListener('input', () => check(el, el.closest('.nm-field').classList.contains('bad') || NM.len(NM.clean(el.value)) > NM.MAX));
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        if (e.isComposing || e.keyCode === 229) return;   // 変換の確定は入力欄にまかせる
        e.preventDefault();
        if (el.dataset.k === 'take') ins[1].focus(); else el.blur();   // Enter では決定しない（決定はボタンで）
      });
    });
    function submit() {
      let bad = null;
      for (const el of ins) if (check(el, true) && !bad) bad = el;
      if (bad) { bad.focus(); return; }
      const names = { take: NM.clean(ins[0].value), sai: NM.clean(ins[1].value) };
      done = true; h.close(); o.onOk(names);
    }
    return h;
  }
  function talk(lines, done, opts) {
    let i = 0;
    lines = lines.filter(Boolean);
    const buttons = [{ label: '▶ つぎへ', cls: 'primary', keep: true, onClick: () => { i++; if (i >= lines.length) { h.close(); } else show(); } }];
    if (opts && opts.skip && lines.length > 1) buttons.unshift({ label: 'スキップ', onClick: () => {} });
    const h = modal({
      html: '<div class="talk"><img alt=""><div><div class="who"></div><div class="txt"></div></div></div>',
      buttons, noClose: true, onClose: done,
    });
    const img = h.body.querySelector('img'), who = h.body.querySelector('.who'), txt = h.body.querySelector('.txt');
    const ports = {};
    function show() {
      const [w, t] = lines[i];
      const sp = speaker(w);
      if (sp.portrait) { img.style.display = ''; img.src = ports[sp.portrait] || (ports[sp.portrait] = SP.portraitURL(sp.portrait, 72)); }
      else img.style.display = 'none';
      h.body.querySelector('.talk').classList.toggle('narration', !sp.portrait);
      who.textContent = sp.name;
      txt.textContent = fillNames(t);
    }
    show();
    h.body.addEventListener('click', (e) => { if (h.accept(e)) { const b = h.el.querySelector('.modal-buttons button'); if (b) b.click(); } });
    return h;
  }

  // 物語の会話：一度見たものは2回目から「スキップ」できる
  function storyTalk(key, lines, done) {
    const st = UI.S.village.story;
    const seen = !!st.seen[key];
    st.seen[key] = true; save();
    talk(lines, done, { skip: seen });
  }

  function toast(msg, cls) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'show ' + (cls || '');
    clearTimeout(UI.toastTimer);
    UI.toastTimer = setTimeout(() => { t.className = ''; }, 1300);
  }
  // 画面全体の白い点滅。「演出：控えめ」では弱く（soft）する
  function flash(soft) {
    const f = $('flash');
    f.classList.toggle('soft', !!soft || (UI.S && UI.S.settings && UI.S.settings.fx === 'calm'));
    f.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  }

  // ================= 遊び方 =================
  /* 遊び方（2026年11月6日に整理）：ふだん見る短い説明と、任意で開く「詳しい操作・ルール」（<details>。最初は閉じている）。
   * 先の展開（章ごとのボスの階・変身など）は書かない。今の目標は村の画面上の表示で確かめる。
   * 村の施設は、まだ建っていなければ「村の発展で建てると使えます」と添える（開くたびに今の村で作る） */
  function helpHtml() {
    const V = UI.S && UI.S.village, later = '<small>（村の発展で建てると使えます）</small>';
    const built = { smith: !!(V && V.smithLv), diner: !!(V && V.diner), museum: !!(V && V.museum) };
    const det = (title, items) => `<details class="help-more"><summary>${title}</summary><ul>${items.filter(Boolean).map((t) => '<li>' + t + '</li>').join('')}</ul></details>`;
    return `<div class="help">
    <h3>冒険の目的</h3>
    <p>遺跡を進み、ボスを倒そう。お宝を持ち帰ると、装備を整えたり村を発展させたりできます。</p>
    <h3>基本操作</h3>
    <ul>
      <li>方向ボタンで移動。敵のいる方向へ進むか、真ん中の「攻撃」ボタンで攻撃。</li>
      <li>移動・攻撃・道具の使用で1ターン進みます。</li>
      <li>メニューや説明を見ている間は、時間が止まります。</li>
    </ul>
    <h3>ボス戦</h3>
    <ul>
      <li>赤いマスや床の印は、大技の予告。安全な場所へ移動しよう。</li>
      <li>大技のあとは反撃のチャンス。</li>
    </ul>
    <h3>満腹度とHP</h3>
    <ul>
      <li>お腹がすいてきたら食べ物で回復。</li>
      <li>満腹度があれば、HPは少しずつ回復します。</li>
      <li>満腹度が0になると、HPが減っていきます。</li>
    </ul>
    <h3>帰還と敗北</h3>
    <ul>
      <li>帰還の巻物を使うと、持ち物とお金を持って村へ帰れます。</li>
      <li>倒れると、持ち物と探索中のお金を失います。</li>
      <li>村の資金・倉庫・施設は残ります。</li>
      <li>再出発は1階から。クリアした章は戻りません。</li>
    </ul>
    <h3>村でできること</h3>
    <ul>
      <li>{sai}の店：道具の売買。無料のおにぎりもあります。</li>
      <li>倉庫：大切な持ち物を預ける。</li>
      <li>村の発展：施設や飾りを増やす。</li>
      <li>鍛冶屋：武器と盾を強化する。${built.smith ? '' : later}</li>
      <li>ワーンの食堂：料理で次の冒険を助ける。${built.diner ? '' : later}</li>
      <li>お宝展示室：お宝を寄贈して飾る。${built.museum ? '' : later}</li>
    </ul>
    <h3>詳しい操作・ルール</h3>
    ${det('移動と向き', [
      '方向ボタン（3×3）で8方向に1マス。斜めも1ターン。押し続けると連続で進む（敵が隣に来た・道具や階段の上などで止まる）。',
      '壁の角をはさんだ斜めには、移動も攻撃もできない（敵も同じ）。押しっぱなしで攻撃を繰り返すことはない。',
      '中央の「攻撃」：向いている方へ攻撃（敵がいなくても剣を振って1ターン）。敵の方へ方向ボタンを押しても攻撃できる。',
      '「攻撃」を長押し：向き変更のオン/オフ。オンの間は方向ボタンで向きだけ変わる（時間は進まない）。杖などはこの向きに使う。',
      G.formsOpen(UI.S) ? '変身（最後の試練の間に勝ったあと）：ダンジョンの中で、向き変更をオンにして「メニュー」。真大魔王バーン（敵が襲ってこない）・竜魔神バラン（敵が逃げる）・勇者{take}から選ぶ。ボスには効かない。' : null,
    ])}
    ${det('休息・足踏み・ダッシュ', [
      '足踏み：その場で1ターン待つ。',
      '「足踏み」を長押し：休息（連続の足踏み）。HPが自然に戻る。指を離す・HP全回復・敵が見える・ダメージ・満腹度が少ない・毒のときは止まる。',
      'ダッシュ：オンにして方向ボタンを押し続けると速く進む（1マスごとに1ターン）。新しい敵・ダメージ・敵が隣・壁・分かれ道・道具・階段・帰還地点・HPや満腹度の危険で止まり、理由が出る。',
    ])}
    ${det('道具・投げる・アクセサリー', [
      '足元：階段を降りる・道具を拾う・帰還する。道具：使う・装備する・投げる・置く・整理。',
      '投げる：8方向を選び、直線上の最初の敵に当てる（10マスまで。壁や角は通らない）。ねむり草は眠り、どんそくの粉は鈍足、回復の道具は敵が回復、武器は強さに応じたダメージ、ほかは小さなダメージ。外れると床に落ちる。',
      'アクセサリー：1つだけ装備でき、装備している間だけ効く。',
    ])}
    ${det('ボスの予告と状態異常', [
      '赤いマス：次の行動で攻撃が来る。床の印の数字：発動までに動ける回数（0で発動）。印のない床へ移ればかわせる。',
      'ボスにも眠り・鈍足が短く効く。分身には影がない。霧の中でも予告と印は見える。',
      '拘束（移動できない）の間も、攻撃・道具・足踏みはできる。',
    ])}
    ${det('帰還・中断・メッセージ', [
      '帰還の巻物は、出発画面で1枚無料で借りられる（冒険1回につき1枚）。',
      '村へ帰るには帰還の巻物を使う（出発画面で1枚借りられる）。ボスを倒すと帰還口が開く。',
      D.KEEP_LEVEL ? '無事に帰還すると、レベルは次の冒険に引き継がれる。倒れるとレベル1に戻る。' : null,
      '探索の途中でやめても、「つづきから」で続きから再開できる。',
      'メッセージ欄の右の「履歴」で、過去のメッセージを読める。',
    ])}
    ${det('PCのキー操作', [
      '矢印キー/WASD：上下左右。Q・E・Z・C（またはテンキー7・9・1・3）：斜め。',
      'J：攻撃。F：向き変更（Rを押し続けると休息）。スペース：足踏み。X：ダッシュ。Enter：足元。I：道具。Esc：メニュー。',
    ])}
    </div>`;
  }
  function showHelp(cb) { modal({ title: '遊び方', html: helpHtml(), onClose: cb }); }

  // ================= タイトル =================
  function bindTitle() {
    $('btn-continue').addEventListener('click', () => { AU.sfx('tap'); whenArtReady(continueGame); });
    $('btn-newgame').addEventListener('click', () => {
      AU.sfx('tap');
      // はじめから：（セーブがあれば2回の確認）→ 名前の入力 →「この名前で始める」で初めてセーブを消して始める。やめればセーブはそのまま
      const askNames = () => openNameEntry({ title: '名前を決める', lead: '主人公と恋人の名前を決めてください（1〜8文字）。あとから村のメニューで変えられます。',
        okLabel: 'この名前で始める', names: TS.Names.DEFAULT, onOk: (names) => whenArtReady(() => newGame(names)) });
      if (SV.exists()) {
        confirmBox('はじめから', '<div class="warnbox">今のセーブデータ（村・倉庫・探索途中）はすべて消えます。本当にはじめからにしますか？</div>', '消してはじめる', () => {
          setTimeout(() => confirmBox('最終確認', 'セーブデータを削除します。元には戻せません。', '削除する', () => setTimeout(askNames, 0)), 0);
        });
      } else askNames();
    });
    $('btn-help-title').addEventListener('click', () => { AU.sfx('tap'); showHelp(); });
    $('btn-sound-title').addEventListener('click', () => { toggleSound(); });
  }
  /* 絵の読み込みが終わってから村・ダンジョンへ進む（2026年10月28日）。読み込みの途中で進むと、絵が届くまで仮のコードの絵（以前の見た目）が出て、
   * あとから入れ替わって見えていた。待つ間はタイトルのボタンに「読み込み中 ○%」。通信が悪くて ARTWAIT ミリ秒を過ぎたら、待たずに進む（届いた所から入れ替わる） */
  UI.ARTWAIT = 20000;
  function whenArtReady(go) {
    if (SP.art.ready) { go(); return; }
    const btns = [$('btn-continue'), $('btn-newgame')], labels = btns.map((b) => b.textContent), t0 = performance.now();
    if (UI.artWaiting) return;   // 待っている間のもう1回のタップは無視
    UI.artWaiting = true;
    for (const b of btns) b.disabled = true;
    const tick = () => {
      const P = SP.art.progress || {}, pct = P.total ? Math.floor(P.done * 100 / P.total) : 0;
      if (SP.art.ready || performance.now() - t0 > UI.ARTWAIT) {
        btns.forEach((b, i) => { b.disabled = false; b.textContent = labels[i]; });
        UI.artWaiting = false; go(); return;
      }
      for (const b of btns) b.textContent = '読み込み中 ' + pct + '%';
      setTimeout(tick, 100);
    };
    tick();
  }
  function showTitle() {
    closeAllModals();
    const has = SV.exists();
    $('btn-continue').style.display = has ? '' : 'none';
    $('btn-newgame').classList.toggle('primary', !has); // 「つづきから」がないときは「はじめから」を目立たせる
    updateSoundButton();
    showScreen('title');
    updateTitleHint();
  }
  /* 「タップで音楽を再生」：音がオンで、タイトルのファンファーレがまだ鳴っていないときだけ控えめに出す（はじめの1タップの画面が出ている間は出さない） */
  function updateTitleHint() {
    const h = $('title-sound-hint'), g = $('title-gate');
    if (!h || !UI.S) return;
    // 音が鳴らせるようになった・音をオフにした・タイトルを離れた：はじめの1タップの画面は閉じる
    if (g && !g.hidden && (!UI.S.settings.sound || UI.screen !== 'title' || (AU.ctx && AU.ctx.state === 'running'))) closeTitleGate();
    h.hidden = !(UI.screen === 'title' && UI.S.settings.sound && !AU.fanfareDone) || !!(g && !g.hidden);
  }
  /* はじめの1タップ（2026年11月10日）：タイトルの曲をみんなに聞いてもらうため、最初から流す。
   * ただしスマホのブラウザは、利用者が触る前に音を出させない（自動再生の制限）。そこで音がオンで鳴らせないときだけ、
   * タイトルの上に「画面をタップしてはじめる」を全面に出し、そのタップで音楽を始めて閉じる（ボタンを押す前に必ず曲が流れる）。
   * 鳴らせるブラウザ（PCなど）や音オフのときは出さない */
  function setupTitleGate() {
    const g = $('title-gate');
    if (!g) return;
    // 自動テスト（ブラウザを自動で動かしているとき）は出さない。案内そのものを確かめるテストだけ window.__titleGate で出す
    const auto = navigator.webdriver && !window.__titleGate;
    const open = !auto && UI.S.settings.sound && AU.enabled && !(AU.ctx && AU.ctx.state === 'running');
    g.hidden = !open;
    $('screen-title').classList.toggle('gated', open);   // 案内の間はボタンを隠す（最初のタップはボタンではなく音楽の開始）
    if (!open) return;
    const go = (e) => { e.preventDefault(); AU.titleQuiet = false; AU.unlock(); closeTitleGate(); };
    g.addEventListener('click', go);
    updateTitleHint();
  }
  function closeTitleGate() {
    const g = $('title-gate');
    if (!g || g.hidden || g.classList.contains('closing')) return;
    g.classList.add('closing');
    $('screen-title').classList.remove('gated');
    setTimeout(() => { g.hidden = true; g.classList.remove('closing'); updateTitleHint(); }, 260);
  }
  function applyVolumes() {
    const st = UI.S.settings;
    AU.setVolumes(st.bgmVol == null ? 1 : st.bgmVol, st.sfxVol == null ? 1 : st.sfxVol);
  }
  function updateSoundButton() {
    const b = $('btn-sound-title'), on = !!UI.S.settings.sound;
    b.textContent = '音：' + (on ? 'オン' : 'オフ');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function toggleSound() {
    UI.S.settings.sound = !UI.S.settings.sound;
    AU.titleQuiet = false;   // 音をオンにしたら、タイトルではまだ鳴っていないファンファーレをここで鳴らす（オフにしたときは鳴らない）
    AU.setEnabled(UI.S.settings.sound);
    if (!UI.S.settings.sound && TS.Music) TS.Music.stop(0.08);
    if (UI.S.settings.sound) { AU.unlock(); AU.sfx('tap'); }
    updateSoundButton();
    updateTitleHint();
    if (UI.started) save();
    else if (UI.loadedSave && SV.exists()) SV.save(UI.S); // タイトル画面：読み込んだセーブがあれば設定を残す（無ければ作らない）
  }
  // 演出：通常／控えめ（控えめ：画面の揺れなし・点滅を弱く・粒を半分）
  function toggleFx() {
    UI.S.settings.fx = UI.S.settings.fx === 'calm' ? 'normal' : 'calm';
    applyFxSetting(); save();
  }
  function applyFxSetting() { document.body.classList.toggle('calm', !!(UI.S && UI.S.settings && UI.S.settings.fx === 'calm')); }
  UI.applyFxSetting = applyFxSetting;
  function newGame(names) {
    const sound = UI.S.settings.sound, fxs = UI.S.settings.fx, bgmVol = UI.S.settings.bgmVol, sfxVol = UI.S.settings.sfxVol;
    SV.clear();
    UI.S = G.newState();
    if (names) UI.S.names = TS.Names.normalize(names);
    refillNames();   // 画面にすでに出ている名前（村のボタンなど）も新しい名前に
    UI.S.settings.sound = sound;
    if (bgmVol != null) UI.S.settings.bgmVol = bgmVol;
    if (sfxVol != null) UI.S.settings.sfxVol = sfxVol;
    if (fxs) UI.S.settings.fx = fxs;
    UI.started = true;
    save();
    AU.startEventBgm('yanai');   // 冒頭：師匠ヤナイが封印する場面はヤナイのテーマ
    showScreen('village');
    // 冒頭：短いナレーション3つ → 冒険のヒント（1画面）→ 村。詳しい遊び方はメニューの「遊び方」（2026年11月6日に整理）
    talk(D.STORY.intro, () => {
      UI.S.village.seenIntro = true; UI.S.village.story.introDone = true; save();
      AU.endEventBgm();
      modal({ title: '冒険のヒント', html: '<ul class="hint-list"><li>敵のいる方向へ進むか、真ん中の「攻撃」ボタンで攻撃。動くたびに敵も動きます。</li><li>お宝を持ち帰って、装備と村を育てよう。</li><li>危なくなったら「帰還の巻物」で村へ！</li></ul>',
        buttons: [{ label: '冒険をはじめる', cls: 'primary' }] });
    });
  }
  function continueGame() {
    const L = SV.load();
    if (!L) { info('つづきから', 'セーブデータを読み込めませんでした。'); return; }
    UI.S = L;
    refillNames();
    UI.started = true;
    AU.setEnabled(UI.S.settings.sound);
    applyVolumes();
    if (UI.S.run) {
      // 33階の覚醒ムービーの途中で読み込み直した：ダンジョンの画面を出す前に黒くする（戦いの前の33階を一瞬も見せない）
      { const A0 = UI.S.run.bossFight, b0 = A0 && A0.intro === 'pending' && UI.S.run.enemies.find((e) => e.boss); if (b0 && D.BOSS_ARRIVAL && D.BOSS_ARRIVAL[b0.type]) { cover(0); AU.holdBgm(true); } }
      showScreen('dungeon');
      if (UI.S.run.over) handleRunOver();
      else {
        pushLog(); toast('地下' + UI.S.run.floor + '階から再開');
        if (UI.S.run.final && UI.S.run.final.stage === 'prep') setTimeout(() => finalCutscene(), 300);
        // 登場ムービーの途中で読み込み直した：ボス戦の状態（HP・位置）はそのままで、ムービーを最初から流し直す（スキップできる）
        const A = UI.S.run.bossFight, ib = A && A.intro === 'pending' && UI.S.run.enemies.find((e) => e.boss);
        if (A && A.intro === 'pending') setTimeout(() => playBossIntro(ib ? ib.type : null), 300);
        // 撃破後ムービーの途中で読み込み直した：最初から流し直し、そのあと撃破後の会話へ
        if (UI.S.run.postMovie) { AU.holdBgm(true); const pk = UI.S.run.postMovie, pb = Object.keys(D.BOSS_OUTROS).find((k) => D.BOSS_OUTROS[k] === pk);
          const resc = G.canRescue(UI.S.run);   // 版3の30階・大魔王バーン：ムービーのあとはティウの救援へ
          setTimeout(() => playPostMovie(() => { if (resc) openRescue(); else if (pb && D.STORY.bossPost[pb]) storyTalk('post_' + pb, D.STORY.bossPost[pb]); }), 300); }
        // 30階の救援の途中で読み込み直した：ムービーを見ていなければ流し、救援の画面を開き直す
        if (G.canRescue(UI.S.run) && !UI.S.run.postMovie) setTimeout(() => { const st = UI.S.village.story; if (st.moviesSeen && st.moviesSeen.vearnTaken) openRescue(); else playStoryMovie('vearnTaken', () => openRescue()); }, 300);
        // オオカミの演出の途中で読み込み直した：交換は確定済み。演出だけ出し直す
        else if (UI.S.run.final && UI.S.run.final.wolf) setTimeout(() => showWolf(), 300);
      }
    } else { showScreen('village'); showStoryPending(); }
  }

  // ================= 村 =================
  function bindVillage() {
    for (const b of document.querySelectorAll('.vbuttons .fac')) {
      b.addEventListener('click', () => { AU.sfx('tap'); openFacility(b.dataset.fac); });
    }
    $('v-menu').addEventListener('click', () => { AU.sfx('tap'); villageMenu(); });
    $('village-canvas').addEventListener('click', (e) => {
      if (UI.modals.length || !UI.vview) return;
      const r = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const inside = (h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h;
      // 人 → 施設の建物 → 像・建設予定地 → 地面 の順に調べる
      const h = UI.vview.hits.find((h) => h.kind === 'npc' && inside(h)) || UI.vview.hits.find((h) => h.kind !== 'npc' && inside(h));
      AU.sfx('tap');
      if (h && h.kind === 'site') { toast('学校・図書館は建設予定地です（まだ使えません）'); return; }
      if (h && h.kind === 'gate') { walkTo(Math.abs(UI.walker.x - 9) <= Math.abs(UI.walker.x - 10) ? 9 : 10, TS.Village.GATE.doorRow, 'up', trialGateTalk); return; }
      if (h && h.kind === 'statue') { walkTo(Math.abs(UI.walker.x - 9) <= Math.abs(UI.walker.x - 10) ? 9 : 10, 13, 'up', statueTalk); return; }
      if (h && (h.kind === 'kid' || h.kind === 'cat' || h.kind === 'wolf')) { approach(h.kind, h.id); return; }
      // ティウ本人：となりまで歩いて、冒険案内を開く（出発は桟橋・舟をタップ）
      if (h && h.kind === 'npc' && h.id === 'depart') { approach('tiw', 'tiw'); return; }
      if (h) { const f = UI.vview.fac.find((f) => f.id === h.id); if (f) { walkTo(f.at[0], f.at[1], f.face, () => openFacility(f.id)); return; } }
      const t = UI.vview.tile(x, y);
      walkTo(t.x, t.y);
    });
  }

  /* 村を歩く：たけの位置は村の画面の中だけのもの（保存しない）。タップした場所・施設まで道をさがして1マスずつ歩く */
  function resetWalker() {
    if (!UI.walker) UI.walker = { x: TS.Village.START.x, y: TS.Village.START.y, dir: TS.Village.START.dir, moving: false, path: [] };
    UI.walker.path = []; UI.walker.goal = null; UI.walker.onArrive = null;
  }
  const VSTEP = 140;
  function walkTo(tx, ty, face, onArrive) {
    const w = UI.walker;
    if (!w || !UI.vview) return false;
    const sx = w.x, sy = w.y;
    const p = TS.Village.path(UI.vview.solid, sx, sy, tx, ty);
    if (!p) { if (!onArrive) toast('そこへは行けない'); return false; }
    w.path = p; w.goal = p.length ? { x: tx, y: ty } : null; w.face = face || null; w.onArrive = onArrive || null;
    if (!w.moving) tickWalker(performance.now());
    return true;
  }
  function tickWalker(now) {
    const w = UI.walker;
    if (!w) return;
    if (w.moving && now - w.t0 < w.dur) return;
    w.moving = false;
    if (UI.modals.length) { w.path = []; w.goal = null; return; }
    // 村で拾える品のマスに着いた（通り道でも）：拾う
    const pk = UI.vview && UI.vview.pickups && UI.vview.pickups.find((p) => p.x === w.x && p.y === w.y);
    if (pk && villagePickup(pk.key)) { w.path = []; w.goal = null; w.onArrive = null; return; }
    if (w.path && w.path.length) {
      const n = w.path.shift(), dx = n.x - w.x, dy = n.y - w.y;
      w.from = { x: w.x, y: w.y }; w.x = n.x; w.y = n.y; w.steps = (w.steps || 0) + 1;
      w.dir = dx ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      w.t0 = now; w.dur = dx && dy ? VSTEP * 1.4 : VSTEP; w.moving = true;
      return;
    }
    w.goal = null;
    if (w.face) { w.dir = w.face; w.face = null; }
    if (w.onArrive) { const f = w.onArrive; w.onArrive = null; f(); }
  }
  /* 村で拾える品を拾う（竜の紋章）。持ち物がいっぱいなら倉庫へ。拾った記録はすぐ保存（読み込み直しても戻らない） */
  function villagePickup(key) {
    const r = G.takeVillagePickup(UI.S, key);
    if (!r.ok) return false;
    save(); AU.sfx('pickup'); villageChanged();
    const d = G.def(r.item);
    info('見つけた！', `<div class="detail-head"><img src="${SP.iconURL(d)}" alt=""><div><b>${esc(d.name)}</b></div></div>
      <p>川の向こう岸に、金のペンダントが落ちていた。</p>
      <p>${r.to === 'bag' ? '<b>持ち物</b>に入れた。' : '持ち物がいっぱいなので、<b>倉庫</b>に送った。'}</p>`);
    return true;
  }
  // キー操作：1マス歩く。行き止まりが施設の入口なら入る
  function villageStep(dir) {
    const w = UI.walker, v = UI.vview;
    if (!w || !v || w.moving || UI.modals.length) return;
    const [dx, dy] = G.DIRS[dir];
    if (dx && dy) return;
    w.dir = dir;
    const nx = w.x + dx, ny = w.y + dy;
    const f = v.fac.find((f) => f.at[0] === w.x && f.at[1] === w.y && (f.face === dir));
    if (f) { openFacility(f.id); return; }
    // ティウ・オオカミ・子供・猫のマスへ進もうとしたら、話す／調べる
    const tw = tiwAt();
    if (tw && nx === tw.x && ny === tw.y) { creatureTalk('tiw', 'tiw'); return; }
    if (nx === TS.Village.WOLF.x && ny === TS.Village.WOLF.y) { creatureTalk('wolf', 'wolf'); return; }
    for (const [kind, list] of [['kid', TS.Village.KIDS], ['cat', TS.Village.CATS]]) {
      const c = list.find((c) => c.y === ny && (c.walk ? nx >= c.walk[0] && nx <= c.walk[1] : c.x === nx));
      if (c) { creatureTalk(kind, c.id); return; }
    }
    // 村の奥の遺跡：石段のいちばん上（扉の前）で上へ進もうとしたら、最後の試練の間（準備中）
    if (v.gate && dy < 0 && w.y === TS.Village.GATE.doorRow && TS.Village.GATE.door.includes(nx)) { trialGateTalk(); return; }
    if (nx < 0 || ny < 0 || nx >= TS.Village.MW || ny >= TS.Village.MH || v.solid[ny * TS.Village.MW + nx]) return;
    w.path = [{ x: nx, y: ny }]; tickWalker(performance.now());
  }
  /* 最後の試練の間（村の奥の遺跡の扉。2026年11月28日）：まだ用意していないので、案内だけ出して村に戻る（戦いや別の画面へは進まない） */
  function trialGateTalk() {
    AU.sfx('tap');
    const T = D.TRIAL, names = T.bosses.map(([id]) => D.ENEMIES[id].name);
    if (!G.trialOpen(UI.S)) { info(T.name, '<p>遺跡の奥で、青く光る扉が静かに閉じている。</p><p class="note">' + esc(names.join('と')) + 'を、どちらも倒すと扉が開く。</p>'); return; }
    const st = UI.S.village.story, chk = G.canDepart(UI.S);
    const html = `<p>扉の向こうで、<b>${names.map(esc).join('</b>と<b>')}</b>が待っている。<b>2体と同時に</b>戦う。</p>
      <p class="note">負けても、持ち物・お金・レベルは失わない（負けた時点のまま村へ帰る）。何度でも挑める。${st.trialCleared ? '（勝利 ' + st.trialWins + '回）' : '初めて勝つと、称号と記念の品。'}</p>`
      + (chk.ok ? '' : `<p class="warnbox">${esc(chk.msg)}</p>`);
    modal({ title: T.name, html, buttons: [{ label: 'やめる' }, { label: '扉を開ける', cls: 'primary', disabled: !chk.ok, onClick: () => { setTimeout(() => depart({ trial: true }), 0); } }] });
  }
  /* 村の子供・猫：となりのマスまで歩いて、そちらを向いて話す／調べる。お金・満腹度・探索のターンは変わらない */
  const KID_LINES = {
    play: [['kid_play', 'きょうも冒険に行くの？']],
    book: [['kid_book', '遺跡の本を読んでいるんだ。']],
    cat: [['kid_cat', 'この子、{sai}ちゃんが大好きなんだよ。']],
  };
  const CAT_LINES = {
    ginger: 'にゃー。すりすりと寄ってきた。',
    calico: 'すうすう……気持ちよさそうに眠っている。',
    black: 'にゃっ。しっぽをぴんと立てた。',
  };
  // ティウの立つマス（船着き場の案内人）
  function tiwAt() { const f = UI.vview && UI.vview.fac.find((f) => f.npc === 'tiw'); return f ? { x: f.npcAt[0], y: f.npcAt[1] } : null; }
  function creatureTalk(kind, id) {
    if (kind === 'tiw') {
      // 30階の救援でティウが持ち帰ったオリハルコンを、町で1回だけ受け取る（そのあとはいつもの冒険案内）
      if (G.canTakeTiwOri(UI.S.village)) { G.takeTiwOri(UI.S); villageChanged(); talk(D.STORY.orichalcum.tiwTown); return; }
      // 全章クリアのあと：30階の救援の帰り道に見つけたヤナイの手紙を、1回だけ渡す（読むのは村のメニューの「ヤナイの記録」）
      if (G.takeLetter(UI.S.village)) { villageChanged(); talk(D.STORY.letterTiw); return; }
      openTiwGuide(); return;
    }
    if (kind === 'wolf') { talk([['narration', D.STORY.tiwGuide.wolf]]); return; }
    if (kind === 'kid') talk(KID_LINES[id] || [['villager', '……']]);
    else talk([['narration', CAT_LINES[id] || 'にゃー。']]);
  }
  function creatureAt(kind, id) {
    if (kind === 'tiw') { const t = tiwAt(); return t && { x: t.x, y: t.y, tiles: [t.x, t.x] }; }
    if (kind === 'wolf') return { x: TS.Village.WOLF.x, y: TS.Village.WOLF.y, tiles: [TS.Village.WOLF.x, TS.Village.WOLF.x] };
    const V = TS.Village, list = kind === 'kid' ? V.KIDS : V.CATS, c = list.find((c) => c.id === id);
    if (!c) return null;
    if (kind === 'cat' && c.walk) { const p = RD.catPose(c, performance.now()); return { x: Math.round(p.x), y: c.y, tiles: [c.walk[0], c.walk[1]] }; }
    return { x: c.x, y: c.y, tiles: [c.x, c.x] };
  }
  function approach(kind, id) {
    const c = creatureAt(kind, id), w = UI.walker;
    if (!c || !w) return;
    // となりのマス（行き来する猫は2マスのどちらかのとなり）のうち、行けて近いところ
    const cand = [];
    for (let x = c.tiles[0]; x <= c.tiles[1]; x++) for (const [dx, dy, face] of [[0, 1, 'up'], [-1, 0, 'right'], [1, 0, 'left'], [0, -1, 'down']]) {
      const tx = x + dx, ty = c.y + dy;
      if (tx < 0 || ty < 0 || tx >= TS.Village.MW || ty >= TS.Village.MH || UI.vview.solid[ty * TS.Village.MW + tx]) continue;
      if (tx === w.x && ty === w.y) { w.dir = face; creatureTalk(kind, id); return; }
      const p = TS.Village.path(UI.vview.solid, w.x, w.y, tx, ty);
      if (p) cand.push({ tx, ty, face, n: p.length });
    }
    cand.sort((a, b) => a.n - b.n);
    if (cand.length) walkTo(cand[0].tx, cand[0].ty, cand[0].face, () => creatureTalk(kind, id));
    else creatureTalk(kind, id);
  }
  UI.approachCreature = approach;
  /* 記念像：名札（台詞なし）と「ヤナイの記録を読む」（2026年11月10日）。曲はヤナイのテーマのまま記録へ（流し直さない）。閉じたら村の曲へ */
  function statueTalk() {
    AU.startEventBgm('yanai');
    let toRecords = false;
    const unread = G.unreadRecords(UI.S.village).length;
    modal({ html: `<div class="talk narration"><img alt="" style="display:none"><div><div class="who"></div><div class="txt">${esc(D.STORY.statue)}</div></div></div>`,
      buttons: [{ label: 'ヤナイの記録を読む' + (unread ? '（新）' : ''), onClick: () => { toRecords = true; setTimeout(showRecords, 0); } }, { label: '閉じる', cls: 'primary' }],
      onClose: () => { if (!toRecords) AU.endEventBgm(); } });
  }
  function updateVillageHud() {
    const V = UI.S.village;
    const ss = G.storyStatus(V);
    // 章の欄は1行だけ：「第3章｜次のボス：キルバーン」。全章クリア後は次のボスがいないので「全章クリア」
    const bossName = ss.final ? D.ENEMIES[ss.boss].name : ss.bossName;
    $('v-chapter').innerHTML = ss.cleared ? '<b>★ 全章クリア</b>' : `<b>${esc(ss.name)}</b>｜次のボス：<b>${esc(bossName)}</b>`;
    $('v-funds').textContent = V.funds;
    $('v-stage').textContent = G.title(V) || D.VILLAGE_STAGES[Math.min(3, V.stage)].name;
    $('v-stage-lbl').textContent = G.title(V) ? '称号' : '村';
    $('v-best').textContent = V.bestFloor ? '地下' + V.bestFloor + '階' : '-';
    document.querySelector('.fac[data-fac="smith"]').classList.toggle('locked', !V.smithLv);
    document.querySelector('.fac[data-fac="diner"]').classList.toggle('locked', !V.diner);
    document.querySelector('.fac[data-fac="museum"]').classList.toggle('locked', !V.museum);
    // 以前の「次の目標・素材一覧」の欄は表示しない（素材は倉庫の「素材」、発展は「村の発展」で見られる）
    $('v-goal').innerHTML = '';
  }
  function villageChanged() { updateVillageHud(); save(); }

  function openFacility(id) {
    if (UI.modals.length) return;
    switch (id) {
      case 'shop': return openShop('buy');
      case 'storage': return openStorage('in');
      case 'smith': return G.canKoiOri(UI.S.village) ? koiOriTalk() : openSmith();
      case 'diner': return G.canGetHeroShield(UI.S.village) ? heroShieldEvent() : openDiner();
      case 'museum': return openMuseum();
      case 'develop': return G.canGetHeroSword(UI.S.village) ? heroSwordEvent() : openDevelop();
      case 'bag': return openVillageBag();
      case 'depart': return openDepart();
    }
  }

  function itemRow(it, right, extra) {
    const d = G.def(it);
    const tags = (it.eq ? '<span class="eq">装備</span>' : '') + esc(G.itemName(it)) + (d.loan ? '<span class="loan">貸出</span>' : '');
    return `<button class="row ${extra || ''}" data-uid="${it.uid}"><img src="${SP.iconURL(d)}" alt=""><span class="nm">${tags}<small>${esc(shortDesc(it))}</small></span><span class="pr">${right || ''}</span></button>`;
  }
  function defRow(id, right, extra) {
    const d = D.ITEMS[id];
    return `<button class="row ${extra || ''}" data-id="${id}"><img src="${SP.iconURL(d)}" alt=""><span class="nm">${esc(d.name)}<small>${esc(d.desc)}</small></span><span class="pr">${right || ''}</span></button>`;
  }
  function shortDesc(it) {
    const d = G.def(it);
    if (d.type === 'weapon') return '攻撃力+' + (d.atk + (it.plus || 0));
    if (d.type === 'shield') return '防御力+' + (d.def + (it.plus || 0));
    return d.desc;
  }

  // ---- サイの店 ----
  function openShop(tab) {
    const V = UI.S.village;
    const h = modal({ title: '{sai}の店', right: V.funds + 'G', tabs: true, buttons: [{ label: '閉じる' }] });
    const tabs = h.el.querySelector('.tabs');
    tabs.innerHTML = '<button data-t="buy">買う</button><button data-t="sell">売る</button><button data-t="loan">貸出</button>';
    tabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { AU.sfx('tap'); render(b.dataset.t); }));
    function render(t) {
      tab = t;
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
      h.el.querySelector('h2 .right').textContent = V.funds + 'G';
      let html = '';
      if (t === 'buy') {
        html += `<p class="note">道具を買えます。　バッグ ${V.bag.length}/${D.BAG_SIZE}</p><div class="list">`;
        for (const id of G.shopStock(V)) html += defRow(id, D.ITEMS[id].price + 'G', V.funds < D.ITEMS[id].price ? 'disabled' : '');
        html += '</div>';
        if (V.stage < 3) html += '<p class="note">村が発展すると品ぞろえが増えます。</p>';
      } else if (t === 'sell') {
        html += '<p class="note">売ったお金は村の資金になります（倒れても失いません）。</p><div class="list">';
        if (!V.bag.length) html += '<p>バッグは空です。</p>';
        for (const it of V.bag) html += itemRow(it, (G.canSell(it) ? G.sellPrice(it) + 'G' : '売れない') + (G.canDonate(V, it) ? '<br><small>展示室に未展示</small>' : ''), G.canSell(it) ? '' : 'disabled');
        html += '</div>';
      } else {
        const ls = G.loanStatus(UI.S);
        html += '<p class="note">旅人のおにぎりを無料で借りられます（持っていないときに1つ。売る・預けるはできません）。</p><div class="list">';
        html += defRow('loan_rice', ls.food ? '無料' : '持っている', ls.food ? '' : 'disabled');
        html += '</div>';
      }
      h.body.innerHTML = html;
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        AU.sfx('tap');
        if (t === 'buy') {
          const id = r.dataset.id, d = D.ITEMS[id];
          confirmBox('買う', `<p><b>${esc(d.name)}</b>を <b>${d.price}G</b> で買いますか？</p><p class="note">${esc(d.desc)}</p><p class="note">資金 ${V.funds}G → ${V.funds - d.price}G</p>`, '買う', () => {
            const res = G.buy(UI.S, id);
            if (res.ok) { AU.sfx('buy'); toast('買いました'); }
            villageChanged(); render(tab);
            if (!res.ok) info('{sai}の店', res.msg);
          });
        } else if (t === 'sell') {
          const it = V.bag.find((i) => i.uid === +r.dataset.uid);
          if (!it) return;
          if (!G.canSell(it)) { info('売れません', esc(G.def(it).name) + 'は売ることができません。'); return; }
          const p = G.sellPrice(it);
          confirmBox('売る', `<p><b>${esc(G.itemName(it))}</b>を <b>${p}G</b> で売りますか？</p>${it.eq ? '<p class="warnbox">装備中の品です。</p>' : ''}<p class="note">資金 ${V.funds}G → ${V.funds + p}G</p>`, '売る', () => {
            const res = G.sell(UI.S, it.uid);
            if (res.ok) { AU.sfx('gold'); toast('売りました'); }
            villageChanged(); render(tab);
          });
        } else {
          const res = G.takeLoan(UI.S, 'food');
          if (res.ok) { AU.sfx('pickup'); toast('おにぎりを借りました'); }
          villageChanged(); render(tab);
          if (!res.ok) info('貸出', res.msg);
        }
      }));
    }
    render(tab || 'buy');
  }

  // ---- 倉庫 ----
  function openStorage(tab) {
    const V = UI.S.village;
    const h = modal({ title: '倉庫', right: G.storageSize(V) + '枠', tabs: true, buttons: [
      { label: '整理', keep: true, onClick: () => { if (tab === 'mat') return; sortList(tab === 'in' ? V.bag : V.storage); render(tab); } },
      { label: '閉じる' }] });
    const tabs = h.el.querySelector('.tabs');
    tabs.innerHTML = '<button data-t="in">道具：預ける</button><button data-t="out">道具：取り出す</button><button data-t="mat">素材</button>';
    tabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { AU.sfx('tap'); render(b.dataset.t); }));
    function render(t) {
      tab = t;
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
      const sortBtn = [...h.el.querySelectorAll('.modal-buttons button')].find((b) => b.textContent === '整理');
      if (sortBtn) sortBtn.disabled = t === 'mat';
      if (t === 'mat') { // 素材：素材箱（鍛冶・建設で実際に使う数）をそのまま表示する。見るだけで何も消費しない
        h.body.innerHTML = materialsList(V);
        return;
      }
      let html = `<p class="note">預けた品は、倒れても失いません。<br>倉庫 ${V.storage.length}/${G.storageSize(V)}　バッグ ${V.bag.length}/${D.BAG_SIZE}</p><div class="list">`;
      const list = t === 'in' ? V.bag : V.storage;
      if (!list.length) html += '<p>' + (t === 'in' ? 'バッグは空です。' : '倉庫は空です。') + '</p>';
      for (const it of list) html += itemRow(it, t === 'in' ? (G.canStore(it) ? '預ける' : '不可') : '出す', t === 'in' && !G.canStore(it) ? 'disabled' : '');
      html += '</div>';
      const nx = ['storage2', 'storage3', 'storage4'].map(G.facility).find((f) => !G.hasFacility(V, f.id));
      if (nx) html += `<p class="note">次の拡張：「${esc(nx.name)}」${nx.price}G（村の発展から）</p>`;
      h.body.innerHTML = html;
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        const res = t === 'in' ? G.deposit(UI.S, +r.dataset.uid) : G.withdraw(UI.S, +r.dataset.uid);
        AU.sfx(res.ok ? 'pickup' : 'bump');
        villageChanged(); render(t);
        if (res.ok) toast(t === 'in' ? '倉庫に預けました' : '倉庫から取り出しました');
        else info('倉庫', res.msg);
      }));
    }
    render(tab);
  }

  // ---- 鍛冶屋 ----
  function matsText(mats) { return Object.entries(mats || {}).map(([m, n]) => esc(D.ITEMS[m].name) + '×' + n).join('、'); }
  // 倉庫の「素材」タブ：アイコン・正式名称・保管数を1行ずつ（素材箱の数。倉庫やバッグの枠は使わない）
  function materialsList(V) {
    const ids = Object.keys(D.ITEMS).filter((id) => D.ITEMS[id].type === 'material');
    const have = ids.filter((id) => (V.materials[id] || 0) > 0);
    if (!have.length) return '<p class="note">素材は鍛冶屋の強化と拡張に使います。持ち帰ると素材箱に入ります。</p><p>素材はまだありません</p>';
    return '<p class="note">素材は鍛冶屋の強化と拡張に使います。持ち帰ると素材箱に入ります（倉庫の枠は使いません）。</p><div class="list mats">' +
      have.map((id) => `<div class="row mat" data-id="${id}"><img src="${SP.iconURL(D.ITEMS[id])}" alt=""><span class="nm wrap">${esc(D.ITEMS[id].name)}</span><span class="pr">${V.materials[id]}個</span></div>`).join('') + '</div>';
  }
  function materialsBox(V) {
    const all = ['amber_shard', 'bronze_shard', 'crystal_shard', 'gold_leaf', 'orichalcum'];
    return '<div class="kv">' + all.map((m) => `<span>${esc(D.ITEMS[m].name)}</span><span>${V.materials[m] || 0}個 <small class="note">（${D.ITEMS[m].depth}階〜）</small></span>`).join('') + '</div>';
  }
  // オリハルコンを持って初めて鍛冶屋へ：コイが上限なく鍛えられることを話す（1回だけ）→ そのまま鍛冶屋の画面へ
  function koiOriTalk() {
    G.markKoiOri(UI.S.village); save();
    talk(D.STORY.orichalcum.koiSee, () => openSmith());
  }
  // モッチャンが勇者の剣を渡す（お宝と村の飾りが全部そろったあと。1回だけ）→ そのまま村の発展の画面へ
  function heroSwordEvent() {
    talk(D.STORY.orichalcum.motSword, () => {
      const r = G.giveHeroSword(UI.S); villageChanged();
      if (!r.ok) return;
      AU.sfx('levelup');
      if (r.inStorage) talk([['narration', '（持ち物がいっぱいなので、倉庫に入れた）']], () => openDevelop()); else openDevelop();
    });
  }
  // ワーンが勇者の盾を渡す（マスターヤナイの像のあと。1回だけ）→ そのまま食堂の画面へ
  function heroShieldEvent() {
    talk(D.STORY.orichalcum.waanShield, () => {
      const r = G.giveHeroShield(UI.S); villageChanged();
      if (!r.ok) return;
      AU.sfx('levelup');
      if (r.inStorage) talk([['narration', '（持ち物がいっぱいなので、倉庫に入れた）']], () => openDiner()); else openDiner();
    });
  }
  function openSmith() {
    const V = UI.S.village;
    if (!V.smithLv) {
      const f = G.facility('smith1');
      info('鍛冶屋', `<p>鍛冶屋はまだありません。</p><p>「村の発展」で<b>${esc(f.name)}</b>（${f.price}G）を建てると、武器と盾を強化できるようになります。</p>`);
      return;
    }
    const h = modal({ title: '鍛冶屋', right: V.funds + 'G', buttons: [{ label: '閉じる' }] });
    function render() {
      h.el.querySelector('h2 .right').textContent = V.funds + 'G';
      const list = V.bag.concat(V.storage).filter((i) => ['weapon', 'shield'].includes(G.def(i).type));
      const nx = ['smith2', 'smith3'].map(G.facility).find((f) => !G.hasFacility(V, f.id));
      let html = `<p class="note">武器と盾を強化します（バッグと倉庫の品）。</p><p>設備：<b>Lv${V.smithLv}</b>　強化の上限：<b>${G.smithMax(V) === Infinity ? 'なし（オリハルコンで +9 から）' : '+' + G.smithMax(V)}</b>${nx ? `<br><span class="note">次の設備「${esc(nx.name)}」${nx.price}G＋${matsText(nx.mats)}</span>` : ''}</p>`;
      html += '<details><summary class="note">素材箱を見る</summary>' + materialsBox(V) + '</details><div class="list">';
      if (!list.length) html += '<p>強化できる武器・盾がありません。</p>';
      for (const it of list) {
        const ok = G.canSmith(V, it);
        const m = G.smithMats(it);
        const right = ok ? G.smithCost(it) + 'G' + (Object.keys(m).length ? '<br><small>' + matsText(m) + '</small>' : '') : (G.def(it).loan ? '貸出品' : (it.plus || 0) >= D.SMITH.maxPlus ? '最大' : '上限');
        html += itemRow(it, right, ok ? '' : 'disabled');
      }
      h.body.innerHTML = html + '</div>';
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        const it = list.find((i) => i.uid === +r.dataset.uid);
        if (!G.canSmith(V, it)) { if (!G.def(it).loan && (it.plus || 0) < D.SMITH.maxPlus) info('鍛冶屋', '今の設備ではここまで。「村の発展」で鍛冶屋を拡張しよう。'); return; }
        const cost = G.smithCost(it), m = G.smithMats(it);
        confirmBox('強化', `<p><b>${esc(G.itemName(it))}</b>を <b>${cost}G</b>${Object.keys(m).length ? '＋' + matsText(m) : ''} で+${(it.plus || 0) + 1}に強化しますか？</p><p class="note">資金 ${V.funds}G → ${V.funds - cost}G</p>`, '強化する', () => {
          const res = G.smith(UI.S, it.uid);
          AU.sfx(res.ok ? 'levelup' : 'bump');
          villageChanged(); render();
          if (!res.ok) info('鍛冶屋', res.msg);
        });
      }));
    }
    render();
  }

  // ---- 村の発展（施設と飾り） ----
  const BUILD_TALK = {
    storage2: [['sai', '倉庫が広くなったよ！灯りも増えて、村がにぎやかになってきた。'], ['take', 'お宝をたくさん預けられるね。']],
    smith1: [['sai', 'コイの鍛冶屋が復活したよ！ 屋台も来て、夕方はいい匂いがするね。'], ['take', '装備を鍛えて、もっと奥まで行けそうだ！']],
    diner: [['waan', 'お待たせ！ ワーンの食堂が復活したよ！\n冒険に行く前は、ちゃんと食べていってね！\n元気が出る料理を作ってあげる！！']],   // 2026年10月指定の文
    museum: [['sai', '展示室ができたよ。珍しいお宝はここに飾れるんだ。'], ['take', '売るか飾るか、迷っちゃうね。']],
    storage3: [['sai', '倉庫を増築したよ。二階もあるんだ。'], ['take', 'これで深い階のお宝もしまえるね。']],
    smith2: [['sai', '鍛冶屋さん、大きな炉に大喜びだったよ。'], ['take', '+5まで鍛えられるのか…！']],
    storage4: [['sai', '大倉庫が完成！村で一番大きな建物だよ。'], ['take', 'すごいなあ。{sai}のお店も有名になってきたね。']],
    smith3: [['sai', '黄金の炉に火が入ったよ。最高の装備を作れるって！'], ['take', '魔王軍の将にも負けないぞ。']],
    lanterns: [['sai', '灯籠が並ぶと、夕方の水路がきれいだね。'], ['take', '遺跡から帰るとき、遠くからでも村が見えるよ。']],
    garden: [['sai', '蓮の庭、気に入ってくれた？'], ['take', 'いい香り。ほっとするね。']],
    stalls: [['sai', '屋台通りができたよ！夜までにぎやかだね。'], ['take', 'もち米の屋台、毎日寄っちゃいそう。']],
    bridge: [['sai', '赤い橋がかかったよ。向こう岸まで散歩できるね。'], ['take', '今度いっしょに渡ろう。']],
    statue: [['sai', '象の像、展示室を見に来た人がみんな触っていくよ。'], ['take', '幸運のおまじないかな。']],
    fountain: [['sai', '噴水ができて、子どもたちが大はしゃぎ！'], ['take', '村がどんどん明るくなるね。']],
    yanai_statue: [['sai', 'マスターヤナイの像ができたよ。村のみんなで建てたんだ。'], ['take', '師匠……。見ていてください。']],
  };
  function facilityRow(f) {
    const V = UI.S.village, st = G.facilityStatus(UI.S, f.id);
    const status = st.built ? '<span class="ok">✔ 完成</span>'
      : !st.unlocked ? '🔒 ' + st.missing.map((r) => esc(D.REQ_TEXT[r])).join('・')
        : st.lackMats.length ? '素材不足：' + st.lackMats.map(([m, n]) => esc(D.ITEMS[m].name) + '×' + n).join('、')
          : st.affordable ? '<span class="ok">建てられます</span>' : 'あと' + (f.price - V.funds) + 'G';
    const cls = st.built ? 'done' : st.unlocked && st.affordable && !st.lackMats.length ? 'next' : '';
    return `<button class="stage ${cls}" data-id="${f.id}"><div><b>${esc(f.name)}</b>　<span class="price">${st.built ? '' : f.price + 'G' + (f.mats ? '＋' + matsText(f.mats) : '')}</span></div><div class="note">${esc(f.desc)}</div><div class="cond">${status}</div></button>`;
  }
  function openDevelop(tab) {
    const V = UI.S.village;
    const h = modal({ title: '村の発展', right: V.funds + 'G', tabs: true, buttons: [{ label: '閉じる' }] });
    const tabs = h.el.querySelector('.tabs');
    tabs.innerHTML = '<button data-t="facility">施設</button><button data-t="decor">村の飾り</button>';
    tabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { AU.sfx('tap'); render(b.dataset.t); }));
    function render(t) {
      tab = t;
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
      h.el.querySelector('h2 .right').textContent = V.funds + 'G';
      let html = t === 'facility' ? '<p class="note">昔はバランが暮らしていた家。今も、人や動物が自然と集まってくる。<br>施設を建てて、村でできることを増やします。</p>' : '<p class="note">好きな飾りを選んで村を整えよう。お宝を寄贈すると特別な飾りが解放されます。</p>';
      // 完成済みは一覧から外す（効果・外観・記録はそのまま）。段階式の拡張（倉庫・鍛冶屋）は次の1段階だけ
      const left = G.unbuiltFacilities(V);
      const list = left.filter((f) => f.kind === t);
      if (!left.length) html += '<div class="okbox">🏆 すべて完成しました！</div>';
      else if (!list.length) html += `<div class="okbox">${t === 'facility' ? '施設' : '村の飾り'}はすべて完成しました！</div>`;
      html += '<div class="list">' + list.map(facilityRow).join('') + '</div>';
      // 街のイベントをコンプリートしたあと：1,000Gの寄付で商人の呼鈴（何度でも）
      if (t === 'facility' && G.bellDonationOpen(UI.S)) html += `<h3>こもれびの家への寄付</h3><div class="list"><button class="row bell-donate"><img src="${SP.iconURL(D.ITEMS.merchant_bell)}" alt=""><span class="nm">寄付して商人の呼鈴をもらう<small>${esc(D.ITEMS.merchant_bell.desc)}</small></span><span class="pr">${D.BELL.donation}G</span></button></div>`;
      // 大魔王バーンを倒したあと：たけの日記（倒したボスと再戦）
      if (t === 'facility' && G.rematchOpen(UI.S)) html += `<h3>{take}の日記</h3><div class="list"><button class="row diary-open"><span class="dish">📖</span><span class="nm">{take}の日記を読む<small>これまでに戦ったボスを思い出して、もう一度戦える。</small></span></button></div>`;
      h.body.innerHTML = html;
      const dy = h.body.querySelector('.diary-open');
      if (dy) dy.addEventListener('click', () => { AU.sfx('tap'); setTimeout(openDiary, 0); });
      const bd = h.body.querySelector('.bell-donate');
      if (bd) bd.addEventListener('click', () => confirmBox('こもれびの家への寄付', `<p><b>${D.BELL.donation}G</b> を寄付して、商人の呼鈴を1個もらいますか？</p><p class="note">資金 ${V.funds}G → ${V.funds - D.BELL.donation}G／バッグ ${V.bag.length}/${D.BAG_SIZE}</p>`, '寄付する', () => {
        const res = G.donateForBell(UI.S);
        if (res.ok) { AU.sfx('pickup'); villageChanged(); toast(res.msg); render(tab); } else info('寄付', esc(res.msg));
      }));
      const shownAt = performance.now();   // 一覧が変わった直後の連打で、次の項目を誤って選ばない
      h.body.querySelectorAll('.stage').forEach((r) => r.addEventListener('click', () => {
        if (performance.now() - shownAt < 350) return;
        const f = G.facility(r.dataset.id), st = G.facilityStatus(UI.S, f.id);
        if (st.built) return;
        if (!st.unlocked || st.lackMats.length || !st.affordable) { info(f.name, `<p>${esc(f.desc)}</p><p>価格：${f.price}G${f.mats ? '＋' + matsText(f.mats) : ''}</p><p class="warnbox">${!st.unlocked ? '解放条件：' + st.missing.map((x) => esc(D.REQ_TEXT[x])).join('・') : st.lackMats.length ? '素材が足りません' : '資金が足りません（あと' + (f.price - V.funds) + 'G）'}</p>`); return; }
        confirmBox(f.kind === 'decor' ? '村の飾り' : '施設', `<p><b>${esc(f.name)}</b>を <b>${f.price}G</b>${f.mats ? '＋' + matsText(f.mats) : ''} で作りますか？</p><p class="note">${esc(f.desc)}</p><p class="note">資金 ${V.funds}G → ${V.funds - f.price}G</p>`, '作る', () => {
          const res = G.buildFacility(UI.S, f.id);
          if (res.ok) {
            AU.sfx('levelup'); villageChanged(); render(tab);
            const say = () => { toast(res.msg); if (BUILD_TALK[f.id]) talk(BUILD_TALK[f.id]); };   // 完成の短い通知（施設ごとの会話はそのまま）
            // 赤い橋：完成のムービー（未受領なので仮の会話）。紋章を拾えるかは橋の完成だけで決まり、ムービーとは関係ない
            if (f.id === 'bridge') { closeAllModals(); playStoryMovie('bridge', say); } else say();
          }
          else info('村の発展', res.msg);
        });
      }));
    }
    render(tab || 'facility');
  }

  // ---- ワーンの食堂 ----
  function openDiner() {
    const V = UI.S.village;
    if (!V.diner) { const f = G.facility('diner'); info('ワーンの食堂', `<p>食堂はまだありません。</p><p>「村の発展」で<b>${esc(f.name)}</b>（${f.price}G）を建てると、出発前に料理を食べられます。</p>`); return; }
    const h = modal({ title: 'ワーンの食堂', right: V.funds + 'G', buttons: [{ label: '閉じる' }] });
    function render() {
      h.el.querySelector('h2 .right').textContent = V.funds + 'G';
      let html = `<p class="note">料理は次の探索だけ効きます（1品まで）。</p>`;
      html += V.meal ? `<div class="okbox">注文済み：<b>${esc(D.MEALS[V.meal].name)}</b> — ${esc(D.MEALS[V.meal].desc)}</div>` : '';
      html += '<div class="list">' + Object.entries(D.MEALS).map(([id, m]) => `<button class="row ${V.meal === id || V.funds < m.price ? 'disabled' : ''}" data-id="${id}"><span class="dish">🍛</span><span class="nm">${esc(m.name)}<small>${esc(m.desc)}</small></span><span class="pr">${m.price}G</span></button>`).join('') + '</div>';
      h.body.innerHTML = html;
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        const id = r.dataset.id, m = D.MEALS[id];
        if (V.meal === id) return;
        confirmBox('料理', `<p><b>${esc(m.name)}</b>を <b>${m.price}G</b> で注文しますか？</p><p class="note">${esc(m.desc)}</p>${V.meal ? `<p class="warnbox">今の注文（${esc(D.MEALS[V.meal].name)}）は取り消しになり、お金は戻りません。</p>` : ''}`, '注文する', () => {
          const res = G.buyMeal(UI.S, id);
          if (res.ok) { AU.sfx('buy'); villageChanged(); render(); toast('料理を注文しました（次の探索で効きます）'); }
          else info('ワーンの食堂', res.msg);
        });
      }));
    }
    render();
  }

  // ---- お宝展示室 ----
  function openMuseum() {
    const V = UI.S.village;
    if (!V.museum) { const f = G.facility('museum'); info('お宝展示室', `<p>展示室はまだありません。</p><p>「村の発展」で<b>${esc(f.name)}</b>（${f.price}G）を建てると、珍しいお宝を飾れます。</p>`); return; }
    const h = modal({ title: 'お宝展示室', right: G.donatedCount(V) + '/' + D.MUSEUM_ITEMS.length, buttons: [{ label: '閉じる' }] });
    function render() {
      h.el.querySelector('h2 .right').textContent = G.donatedCount(V) + '/' + D.MUSEUM_ITEMS.length;
      let html = `<p>称号：<b>${esc(G.title(V) || 'なし')}</b></p><div class="museum">`;
      for (const id of D.MUSEUM_ITEMS) {
        const d = D.ITEMS[id], has = V.donated[id];
        html += `<div class="pedestal ${has ? 'has' : ''}"><img src="${SP.iconURL(d)}" alt=""><small>${has ? esc(d.name) : '？？？'}</small></div>`;
      }
      html += '</div><p class="note">お宝を寄贈して飾れます（初めての1つは売値の3割のお礼）。<br>' + D.TITLES.map(([n, t]) => `${n}種：${esc(t)}`).join('　') + '<br>3・6・9種で特別な飾り（象の像・噴水・黄金の門）が解放されます。</p>';
      const cand = V.bag.concat(V.storage).filter((it) => D.MUSEUM_ITEMS.includes(it.id));
      html += '<h3 class="sub">寄贈できるお宝（バッグと倉庫）</h3><div class="list">';
      if (!cand.length) html += '<p class="note">寄贈できるお宝を持っていません。</p>';
      for (const it of cand) html += itemRow(it, G.canDonate(V, it) ? '寄贈' : '展示済み', G.canDonate(V, it) ? '' : 'disabled');
      h.body.innerHTML = html + '</div>';
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        const it = cand.find((i) => i.uid === +r.dataset.uid);
        if (!G.canDonate(V, it)) { info('展示室', '同じお宝はもう飾ってあります。売ればお金になります。'); return; }
        const thanks = Math.floor(G.def(it).sell * D.MUSEUM_THANKS);
        confirmBox('寄贈', `<p><b>${esc(G.itemName(it))}</b>を展示室に寄贈しますか？</p><div class="kv"><span>売ると</span><span>${G.sellPrice(it)}G</span><span>寄贈すると</span><span>お礼${thanks}G＋展示（1回だけ）</span></div>`, '寄贈する', () => {
          const res = G.donate(UI.S, it.uid);
          if (res.ok) {
            AU.sfx('levelup'); villageChanged(); render();
            toast('展示室に飾りました（お礼 ' + thanks + 'G）');
            if (res.newTitle) setTimeout(() => toast('新しい称号「' + res.newTitle + '」', 'levelup'), 1400);   // 称号はここでしか知らせないので残す
          } else info('展示室', res.msg);
        });
      }));
    }
    render();
  }

  // ---- 持ち物（村） ----
  function openVillageBag() {
    const V = UI.S.village;
    const h = modal({ title: '持ち物', right: `${V.bag.length}/${D.BAG_SIZE}`, buttons: [
      { label: '整理', keep: true, onClick: () => { sortList(V.bag); render(); } },
      { label: '閉じる' }] });
    function render() {
      h.el.querySelector('h2 .right').textContent = `${V.bag.length}/${D.BAG_SIZE}`;
      let html = '<p class="note">タップで詳細。持ち物は探索に持っていく物です（倒れると失います）。</p><div class="list">';
      if (!V.bag.length) html += '<p>バッグは空です。</p>';
      for (const it of V.bag) html += itemRow(it, '');
      h.body.innerHTML = html + '</div>';
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        const it = V.bag.find((i) => i.uid === +r.dataset.uid);
        const d = G.def(it);
        const eqable = d.type === 'weapon' || d.type === 'shield' || d.type === 'accessory';
        const buttons = [{ label: '戻る' }];
        if (eqable) buttons.push({ label: it.eq ? '外す' : '装備する', cls: 'primary', onClick: () => { G.toggleEquipInBag(V.bag, it.uid); AU.sfx('pickup'); villageChanged(); render(); } });
        if (d.loan) buttons.push({ label: '返す', onClick: () => { G.discard(UI.S, it.uid); villageChanged(); render(); } });
        modal({ title: esc(G.itemName(it)), html: detailHtml(it), buttons });
      }));
    }
    render();
  }

  function detailHtml(it) {
    const d = G.def(it);
    const typeName = { weapon: '武器', shield: '盾', accessory: 'アクセサリー（装備している間だけ効く）', heal: '回復', food: '食料', sleep: '道具', staff: '杖', return: '巻物', map: '巻物', sense: '巻物', fire: '巻物',
      treasure: 'お宝', orb: '大切な物', material: '素材', charm: '護符（持っているだけで効く）', cure: '回復', slow: '道具', warp: '道具', clear: '道具', bell: '道具' }[d.type] || '道具';
    let kv = `<span>種類</span><span>${typeName}</span>`;
    if (d.type === 'weapon') kv += `<span>攻撃力</span><span>+${d.atk + (it.plus || 0)}${it.plus ? `（強化+${it.plus}）` : ''}</span>`;
    if (d.type === 'shield') kv += `<span>防御力</span><span>+${d.def + (it.plus || 0)}${it.plus ? `（強化+${it.plus}）` : ''}</span>`;
    if (d.type === 'accessory' && d.atk) kv += `<span>攻撃力</span><span>+${d.atk}</span>`;
    if (d.type === 'accessory' && d.def) kv += `<span>防御力</span><span>+${d.def}</span>`;
    if (d.type === 'staff') kv += `<span>残り回数</span><span>${it.charges || 0}回</span>`;
    kv += `<span>売値</span><span>${G.canSell(it) ? G.sellPrice(it) + 'G' : '売れない'}</span>`;
    kv += `<span>倉庫</span><span>${G.canStore(it) ? '預けられる' : '預けられない'}</span>`;
    if (it.eq) kv += '<span>状態</span><span>装備中</span>';
    return `<div class="detail-head"><img src="${SP.iconURL(d)}" alt=""><div><b>${esc(G.itemName(it))}</b></div></div><p>${esc(d.desc)}</p><div class="kv">${kv}</div>`;
  }

  // ---- 出発 ----
  /* ティウの冒険案内：一覧 → 質問 → 答え。「戻る」で一つ前の一覧へ、「閉じる」はいつも下に出す。
   * 村の会話なので、ダンジョンのターン・満腹度は進まない（G.act を通さない）。開いている間は村の移動・タップを受けない（モーダル）。
   * 入手の階・方法・用途は G.itemGuide（実際の出現の表・報酬・鍛冶屋・施設のデータ）から作る。onClose：閉じたあと（出発画面へ戻るなど） */
  function openTiwGuide(onClose) {
    if (UI.modals.length || !UI.S) return;
    const TG = D.STORY.tiwGuide, V = UI.S.village;
    const stack = [];
    const port = SP.portraitURL('tiw', 72);
    const wolfCv = SP.art && SP.art.village && TS.ASSETS.village && TS.ASSETS.village.wolf && SP.art.village[TS.ASSETS.village.wolf.name];
    const wolfImg = wolfCv ? `<img class="tg-wolf" src="${wolfCv.toDataURL()}" alt="ティウの相棒のオオカミ">` : '';
    const h = modal({ title: esc(TG.title), cls: 'tiw-guide', html: '', noClose: true, buttons: [
      { label: '戻る', cls: 'tg-back', keep: true, onClick: () => { stack.pop(); show(); } },
      { label: '閉じる', cls: 'primary', onClick: () => {} },
    ], onClose });
    const backBtn = h.el.querySelector('.tg-back');
    const say = (lines) => `<div class="tg-say"><img class="tg-face" src="${port}" alt="ティウ"><div class="tg-bubble"><span class="tg-name">ティウ</span>${(Array.isArray(lines) ? lines : [lines]).map((t) => `<p>${t}</p>`).join('')}</div></div>`;
    const choices = (list) => `<div class="tg-choices">${list.map((c, i) => `<button class="tg-choice" data-i="${i}">${c.icon ? `<img src="${c.icon}" alt="">` : ''}<span>${c.label}</span><i>›</i></button>`).join('')}</div>`;
    const fl = (r) => r.map(([a, b]) => (a === b ? `地下${a}階` : `地下${a}〜${b}階`)).join('・');
    function itemAnswer(g) {
      const d = D.ITEMS[g.id], out = [];
      if (g.floors.length) {
        out.push(`<b>${fl(g.floors)}</b>の床に落ちていることがある。出ることがある、というだけで、その階で必ず拾えるわけじゃない。ボスの部屋がある階には出ないぞ。`);
        if (g.enemyDrop) out.push(`その階の敵が倒れたとき、まれに（${Math.round(D.ENEMY_DROP_RATE * 100)}%）その階の道具を落とすことがある。これに混じることもあるな。`);
        const deeper = g.floors[0][0] > g.reach;
        if (deeper) out.push(`今の章で行けるのは地下${g.reach}階までだ。もっと先へ進めるようになってからだな。`);
      }
      for (const b of g.bosses.filter((b) => b.known)) out.push(`${D.CHAPTERS[b.ch].name}で${esc(D.ENEMIES[b.boss].name)}を初めて倒したときの報酬だ（1回だけ、必ず手に入る）。拾いそびれても、村へ帰れば倉庫に届くぞ。`);
      if (g.shop) out.push('{sai}の店でも買えるぞ。');
      if (g.type === 'material') {
        const u = g.uses.map((x) => (x.kind === 'smith' ? `鍛冶屋で+${x.to}に強化するとき1個` : `「${esc(x.name)}」を建てるとき${x.n}個`));
        if (u.length) out.push('使い道：' + u.join('、') + '。持ち帰ると素材箱に入る（倉庫の枠は使わない）。');
      } else {
        const u = [];
        if (g.sell) u.push(`{sai}の店で${g.sell}Gで売れる`);
        if (g.museum) u.push('展示室に寄贈できる');
        out.push(u.length ? u.join('。') + '。' : '今のところ、売ったり展示したりはできない。大切にしまっておくお宝だな。');
      }
      return `<div class="tg-item"><img src="${SP.iconURL(d)}" alt=""><b>${esc(d.name)}</b></div>` + say(out);
    }
    const views = {
      top: () => ({ html: say(TG.greet), list: [
        { label: TG.menu.mats, go: 'mats' }, { label: TG.menu.treasure, go: 'treasure' }, { label: TG.menu.sets, go: 'sets' },
        { label: TG.menu.tips, go: 'tips' }, { label: TG.menu.rumor, go: 'rumor' }, { label: '閉じる', close: true }] }),
      mats: () => ({ html: say(TG.matsIntro), list: G.guideItems(UI.S, 'material').map((g) => ({ label: esc(g.name), icon: SP.iconURL(D.ITEMS[g.id]), answer: () => itemAnswer(g) })) }),
      treasure: () => ({ html: say(TG.treasureIntro), list: G.guideItems(UI.S, 'treasure').map((g) => ({ label: esc(g.name), icon: SP.iconURL(D.ITEMS[g.id]), answer: () => itemAnswer(g) })) }),
      sets: () => ({ html: say([TG.setsIntro, TG.setsNote]), list: TG.sets.map((x) => ({ label: esc(x.q), answer: () => say(x.a) })) }),
      tips: () => ({ html: say(TG.tipsIntro), list: TG.tips.map((x) => ({ label: esc(x.q), answer: () => say(x.a) })) }),
      rumor: () => ({ html: say(TG.rumorIntro), list: [{ label: esc(TG.rumorQ), answer: () => say(V.story.found && V.story.found.dragon_crest ? TG.rumorAfter : TG.rumorBefore) },
        { label: esc(TG.rumorLostQ), answer: () => say(TG.rumorLost) }] }),
    };
    function show() {
      const top = stack[stack.length - 1] || { view: 'top' };
      backBtn.hidden = !stack.length;
      h.body.scrollTop = 0;
      if (top.answer) { h.body.innerHTML = `<div class="tg-answer">${top.answer()}</div>`; return; }
      const v = views[top.view]();
      h.body.innerHTML = (top.view === 'top' ? wolfImg : '') + v.html + choices(v.list);
      h.body.querySelectorAll('.tg-choice').forEach((b) => b.addEventListener('click', () => {
        const c = v.list[+b.dataset.i];
        AU.sfx('tap');
        if (c.close) { h.close(); return; }
        stack.push(c.go ? { view: c.go } : { answer: c.answer });
        show();
      }));
    }
    show();
    UI.tiwGuide = h;
  }
  UI.openTiwGuide = openTiwGuide;

  /* 遺跡へ出発（革・古紙・金属のデザイン。ボタンの並びは固定：左上 ティウと話す／右上 帰還の巻物を借りる・受取済み／左下 やめる／右下 出発する）。
   * 21階からの出発（大魔王のローブ）があるときは、その上に横長のボタンで出す。おにぎりの貸し出しはサイの店だけ（出発画面には出さない）。
   * 帰還の巻物：1回の冒険につき無料で1枚（G.takeReturnScroll）。受け取りは任意。受け取ったら「受取済み」で押せない（閉じる・開き直す・読み込み直しでも戻らない）。
   * 持ち物がいっぱいのときは押せるが受け取れず、受取済みにもしない（空きを作れば受け取れる） */
  const DP_ICON = {
    compass: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".7"/><path d="M24 4 28 20 44 24 28 28 24 44 20 28 4 24 20 20Z" fill="currentColor"/><circle cx="24" cy="24" r="3" fill="#2b2418"/></svg>',
    warn: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 5 45 42H3Z" fill="#c0502a" stroke="#7a2c14" stroke-width="2" stroke-linejoin="round"/><rect x="21.5" y="17" width="5" height="14" rx="2" fill="#fff4e0"/><circle cx="24" cy="36" r="2.8" fill="#fff4e0"/></svg>',
    bag: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M17 14a7 7 0 0 1 14 0" fill="none" stroke="#5a4a2e" stroke-width="3"/><rect x="9" y="14" width="30" height="28" rx="7" fill="#8a7a52" stroke="#4e4128" stroke-width="2"/><rect x="15" y="26" width="18" height="11" rx="3" fill="#a8976a" stroke="#4e4128" stroke-width="2"/><rect x="22" y="23" width="4" height="7" rx="1" fill="#c9a24a"/></svg>',
    chat: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 10h32a4 4 0 0 1 4 4v16a4 4 0 0 1-4 4H22l-9 8v-8H8a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4Z" fill="#f3ead2" stroke="#2b2418" stroke-width="2"/><circle cx="16" cy="22" r="2.6" fill="#2b2418"/><circle cx="24" cy="22" r="2.6" fill="#2b2418"/><circle cx="32" cy="22" r="2.6" fill="#2b2418"/></svg>',
    close: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M13 13 35 35M35 13 13 35" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>',
    fork: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M12 5v14a5 5 0 0 0 4 5v19h4V24a5 5 0 0 0 4-5V5h-3v12h-2V5h-3v12h-2V5Z M31 5c5 2 7 9 7 16v4h-4v18h-4V5Z" fill="currentColor"/></svg>',
    fist: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M12 20a4 4 0 0 1 8 0v-3a4 4 0 0 1 8 0v1a4 4 0 0 1 8 0v4a4 4 0 0 1 4 4v6c0 7-5 12-12 12h-4c-7 0-12-5-12-12Z" fill="currentColor"/></svg>',
  };
  /* たけの日記（こもれびの家）：倒したボスの一覧。選ぶと、そのボスとの再戦の出発画面へ（G.rematchList・D.REMATCH） */
  function openDiary() {
    const list = G.rematchList(UI.S);
    let html = '<p class="note">大魔王バーンとの戦いを終えた、{take}の日記。思い出したボスと、もう一度戦える。</p>';
    html += '<p class="note">そのボスの階まで1階から降りていく（大魔王のローブなら21階から）。ボスの強さは、ボス部屋に入ったときの{take}の攻撃力・防御に合わせる。勝てば、持っていない報酬の品が出る。章は進まない。</p>';
    html += '<div class="list">' + list.map((b) => `<button class="row diary-boss ${b.ok ? '' : 'disabled'}" data-id="${b.id}"><span class="nm">${esc(b.ok ? b.name : '？？？')}<small>${b.ok ? `地下${b.id === 'vearn' ? '30階・33階' : b.floor + '階'}${b.wins ? '・再戦で' + b.wins + '勝' : ''}` : 'まだ日記に書かれていない'}</small></span></button>`).join('') + '</div>';
    const h = modal({ title: '📖 {take}の日記', html, buttons: [{ label: '閉じる' }] });
    h.body.querySelectorAll('.diary-boss').forEach((r) => r.addEventListener('click', () => {
      const b = list.find((x) => x.id === r.dataset.id); if (!b || !b.ok) return;
      AU.sfx('tap');
      confirmBox('再戦', `<p><b>${esc(b.name)}</b>と、もう一度戦いますか？</p><p class="note">出発の準備の画面へ進みます。</p>`, '準備へ', () => setTimeout(() => openDepart(b.id), 0));
    }));
  }
  function openDepart(rematch) {
    const V = UI.S.village, rm = rematch ? G.rematchList(UI.S).find((b) => b.id === rematch) : null;
    const chk = G.canDepart(UI.S);
    const w = G.equipped(V.bag, 'weapon'), s = G.equipped(V.bag, 'shield'), ac = G.equipped(V.bag, 'accessory');
    const sc = G.scrollStatus(UI.S);
    const food = V.bag.filter((i) => G.def(i).type === 'food').length;
    const ic = (id) => `<img src="${SP.iconURL(D.ITEMS[id])}" alt="">`;
    let html = `<div class="dp-panel dp-info">
      <div class="dp-cell">${DP_ICON.bag}<span>持ち物 <b>${V.bag.length}/${D.BAG_SIZE}</b></span></div>
      <div class="dp-cell">${ic('loan_rice')}<span>食料 <b>${food}個</b></span></div>
      <div class="dp-cell">${w ? `<img src="${SP.iconURL(G.def(w))}" alt="">` : ic('wood_sword')}<span>武器：${w ? esc(G.itemName(w)) : 'なし'}</span></div>
      <div class="dp-cell">${s ? `<img src="${SP.iconURL(G.def(s))}" alt="">` : ic('bronze_shield')}<span>盾：${s ? esc(G.itemName(s)) : 'なし'}</span></div>
      ${ac ? `<div class="dp-cell dp-wide"><img src="${SP.iconURL(G.def(ac))}" alt=""><span>アクセサリー：${esc(G.itemName(ac))}</span></div>` : ''}
    </div>`;
    html += `<div class="dp-panel dp-warn">${DP_ICON.warn}<div><b>倒れると、持ち物と探索中のお金を失います。</b><small>村の資金・倉庫・施設は残ります。</small></div></div>`;
    // 2026年11月6日に整理：巻物は「1枚、無料で借りられます」か「受け取り済み」。条件（冒険1回につき1枚）は短く添える
    html += `<div class="dp-panel dp-scroll${sc.taken ? ' taken' : ''}">${ic('return_scroll')}<div>` + (sc.taken
      ? '<b>帰還の巻物：受け取り済み</b><small>冒険1回につき1枚。</small>'
      : `<b>帰還の巻物を1枚、無料で借りられます。</b><small>${sc.full ? '持ち物がいっぱいです。1枠空けると受け取れます。' : '冒険1回につき1枚。'}</small>`) + '</div></div>';
    const notes = [];
    if (V.meal) notes.push([DP_ICON.fork, `${esc(D.MEALS[V.meal].name)}を食べて出発：${esc(D.MEALS[V.meal].desc)}（この探索だけ）`]);
    if (!w) notes.push([DP_ICON.fist, '武器は遺跡で拾えます。']);
    // 第4章（バラン）の前：ヤナイの記録「遠い街から」をまだ読んでいなければ、短く知らせる（読まなくても出発できる）
    { const r4 = D.STORY.records.find((r) => r.id === 'r4');
      if (!rm && V.story.chapter === 4 && r4 && G.openRecords(V).includes(r4) && !G.recordRead(V, 'r4')) notes.push([DP_ICON.chat, `村のメニューで、ヤナイの記録「${esc(r4.title.replace(/^記録.　/, ''))}」が読めます。`]); }
    if (rm) notes.unshift([DP_ICON.warn, `再戦：<b>${esc(rm.name)}</b>（地下${rm.id === 'vearn' ? '30階・33階' : rm.floor + '階'}）。ボスの強さは、ボス部屋に入ったときの{take}に合わせます。`]);
    const kl = D.KEEP_LEVEL && V.keptLevel && V.keptLevel.lvl > 1 ? V.keptLevel.lvl : 1;   // 前回、無事に帰還したときのレベル
    if (kl > 1) notes.push([DP_ICON.compass, `前回の帰還で鍛えた<b>レベル${kl}</b>から出発します（倒れるとレベル1に戻ります）。`]);
    if (G.canDeepStart(UI.S, rm ? rm.ch : null)) notes.push([DP_ICON.compass, `大魔王のローブ：<b>${G.DEEP_START}階から</b>探索を始められます（レベルは${kl}から）。`]);
    if (notes.length) html += '<div class="dp-rule"><i></i></div><div class="dp-notes">' + notes.map(([i, t]) => `<p>${i}<span>${t}</span></p>`).join('') + '</div>';
    if (!chk.ok) html += `<p class="warnbox">${esc(chk.msg)}</p>`;
    const reopen = () => setTimeout(() => openDepart(rematch), 0);
    const go = (o) => depart(Object.assign({}, o, rm ? { rematch: rm.id } : {}));
    const buttons = [];
    if (G.canDeepStart(UI.S, rm ? rm.ch : null)) buttons.push({ label: G.DEEP_START + '階から出発', cls: 'dp-btn dp-paper dp-wide', disabled: !chk.ok, onClick: () => go({ deep: true }) });
    // 左上：ティウと話す（竜の紋章を拾うまではヒント。拾ったあとは見送りのことば）
    buttons.push({ label: 'ティウと話す', cls: 'dp-btn dp-teal', html: `${DP_ICON.chat}<span>ティウと話す</span>`, onClick: () => {
      setTimeout(() => openTiwGuide(reopen), 0);   // 村のティウ本人と同じ冒険案内。閉じると出発画面に戻る
    } });
    // 右上：帰還の巻物を借りる／受取済み
    buttons.push({ label: sc.taken ? '受け取り済み' : '帰還の巻物を借りる', cls: 'dp-btn dp-paper' + (sc.taken ? ' dp-done' : ''), disabled: sc.taken,
      html: `${ic('return_scroll')}<span>${sc.taken ? '受け取り済み' : '帰還の巻物を<br>借りる'}</span>`, onClick: () => {
        const r = G.takeReturnScroll(UI.S);
        if (!r.ok) { setTimeout(() => info('帰還の巻物', `<p>${esc(r.msg)}</p>`, reopen), 0); return; }
        AU.sfx('pickup'); villageChanged(); toast('帰還の巻物を借りました');
        reopen();
      } });
    buttons.push({ label: 'やめる', cls: 'dp-btn dp-light', html: `${DP_ICON.close}<span>やめる</span>` });
    buttons.push({ label: '出発する', cls: 'dp-btn dp-gold primary', disabled: !chk.ok, html: `${DP_ICON.compass}<span>出発する</span>`, onClick: () => go() });
    modal({ title: `<span class="dp-title">${DP_ICON.compass}<span>${rm ? '再戦へ出発' : '遺跡へ出発'}</span></span>`, cls: 'depart-modal', html, buttons });
  }
  function depart(opts) {
    let res;
    try { res = G.depart(UI.S, undefined, opts); } catch (err) { res = { ok: false, msg: '出発できませんでした。（' + (err && err.message || err) + '）' }; }
    if (!res.ok) { info('出発', '<p>' + esc(res.msg) + '</p>' + (res.error ? '<p class="note">ページを開き直してから、もう一度出発してください。</p>' : '')); updateVillageHud(); return; }
    closeAllModals();   // 出発したら、後ろに残っている画面（たけの日記・村の発展など）も閉じる（ダンジョンの上に残らないように）
    RD.fx = [];
    save();
    showScreen('dungeon');
    pushLog();
    const V = UI.S.village;
    const ch = UI.S.run.chapter;
    if (UI.S.run.trial) { toast(D.TRIAL.name + '：' + D.TRIAL.bosses.map(([id]) => D.ENEMIES[id].name).join('と') + '！', 'danger'); return; }
    if (UI.S.run.rematch) { const b = UI.S.run.rematch.boss; toast('再戦：' + (b === 'vearn' ? '大魔王バーン' : D.ENEMIES[b].name) + '（地下' + G.maxFloor(UI.S.run) + '階）', 'danger'); return; }
    if (V.story.endingDone) talk([['sai', '大魔王はもういないけど、遺跡にはまだお宝が眠ってるよ。気をつけてね！'], ['take', 'いってきます！']]);
    else storyTalk('depart' + ch, D.STORY.depart[ch]);
  }

  /* ---- 音楽試聴・音量（ターンは進まない。G.act を通さない） ----
   * 開くと場面のBGMを一時停止し、閉じると試聴を止めて元のBGMに戻す。一度に鳴る曲は1つだけ（TS.Music.play が前の曲を止める）。
   * 音が「オフ」のときは鳴らさない（オンにするボタンを出す）。音量は保存する */
  function openMusicRoom(back) {
    const MU = TS.Music, st = UI.S.settings;
    if (st.bgmVol == null) st.bgmVol = 1;
    if (st.sfxVol == null) st.sfxVol = 1;
    AU.holdBgm(true); MU.stop(0.1);
    let timer = null, lastTap = 0;
    const fmt = (x) => Math.floor(x / 60) + ':' + String(Math.floor(x % 60)).padStart(2, '0');
    const row = (id) => { const L = MU.LIBRARY[id], f = MU.info(id);
      return `<div class="mrow" data-song="${id}"><div class="mtitle"><b><span class="mtag ${L.group}">${L.group === 'old' ? '旧' : '新'}</span>${esc(L.title)}</b>` +
        `<small>${esc(L.note)}${f.bpm ? '・BPM' + f.bpm : ''}・${f.loop ? '1周' + fmt(f.seconds) : fmt(f.seconds + f.tail)}</small></div>` +
        `${f.loop && !f.file ? `<button class="mseam" data-seam="${id}" aria-label="ループのつなぎ目を聴く">つなぎ目</button>` : ''}<button class="mplay" data-play="${id}">▶ 再生</button></div>`; };
    const ids = Object.keys(MU.LIBRARY);
    const html = `<p class="note">試聴している間は時間が進みません。閉じると元の音楽に戻ります。「つなぎ目」はループの直前から再生します。</p>
      <h3 class="sub">第2版（今回の試作）</h3>${ids.filter((i) => MU.LIBRARY[i].group !== 'old').map(row).join('')}
      <h3 class="sub">第1版（比較用）</h3>${ids.filter((i) => MU.LIBRARY[i].group === 'old').map(row).join('')}
      <div class="mnow" id="m-now">停止中</div>
      <div class="mctrl"><button id="m-stop">■ 停止</button></div>
      <label class="mvol">BGM音量 <input type="range" id="m-bgm" min="0" max="100" step="5" value="${Math.round(st.bgmVol * 100)}"><span id="m-bgm-v">${Math.round(st.bgmVol * 100)}</span></label>
      <label class="mvol">効果音の音量 <input type="range" id="m-sfx" min="0" max="100" step="5" value="${Math.round(st.sfxVol * 100)}"><span id="m-sfx-v">${Math.round(st.sfxVol * 100)}</span></label>
      <p class="note" id="m-mute">${st.sound ? '' : '音が「オフ」になっています。下のボタンでオンにすると試聴できます。'}</p>`;
    const stopAll = () => { MU.stop(0.12); show(); };
    const h = modal({ title: '音楽試聴・音量', html, buttons: [
      { label: '音：' + (st.sound ? 'オン' : 'オフ'), keep: true, onClick: (hh) => { toggleSound(); hh.el.querySelectorAll('.modal-buttons button')[0].textContent = '音：' + (UI.S.settings.sound ? 'オン' : 'オフ'); hh.body.querySelector('#m-mute').textContent = UI.S.settings.sound ? '' : '音が「オフ」になっています。'; show(); } },
      { label: '閉じる', cls: 'primary' }],
      onClose: () => { clearInterval(timer); UI.onMusicHidden = null; MU.stop(0.15); AU.holdBgm(false); save(); if (back) setTimeout(back, 0); } });
    function show() {
      const s = MU.status(), now = h.body.querySelector('#m-now');
      h.body.querySelectorAll('.mplay').forEach((b) => b.classList.toggle('on', !!s && s.id === b.dataset.play));
      if (!s) { now.textContent = '停止中'; return; }
      const L = MU.LIBRARY[s.id];
      now.textContent = '再生中：' + (L.group === 'old' ? '［旧］' : '') + L.title + '　' + fmt(s.sec) + (s.loop ? '（' + (s.loops + 1) + '周目）' : ' / ' + fmt(s.total));
    }
    const play = (id, opts) => {
      const t = performance.now();
      if (t - lastTap < 250) return;   // 連打をまとめる（1回の再生だけ）
      lastTap = t;
      if (!UI.S.settings.sound) { show(); toast('音がオフです'); return; }
      AU.unlock(); AU.holdBgm(true);
      MU.play(id, Object.assign({ onEnd: show }, opts || {}));
      show();
    };
    h.body.querySelectorAll('.mplay').forEach((b) => b.addEventListener('click', () => play(b.dataset.play)));
    h.body.querySelector('#m-stop').addEventListener('click', stopAll);
    // ループの確認：その曲を、つなぎ目（1周目の終わり）の8拍前から再生
    h.body.querySelectorAll('.mseam').forEach((b) => b.addEventListener('click', () => { const s = MU.song(b.dataset.seam); play(b.dataset.seam, { fromBeat: s.loopEnd - 8 }); }));
    const vol = (key, el, lab) => { const inp = h.body.querySelector(el); inp.addEventListener('input', () => {
      UI.S.settings[key] = +inp.value / 100; h.body.querySelector(lab).textContent = inp.value; applyVolumes(); });
      inp.addEventListener('change', () => { save(); if (key === 'sfxVol') AU.sfx('pickup'); }); };
    vol('bgmVol', '#m-bgm', '#m-bgm-v'); vol('sfxVol', '#m-sfx', '#m-sfx-v');
    timer = setInterval(show, 250);
    UI.onMusicHidden = show;
    return h;
  }
  UI.openMusicRoom = openMusicRoom;

  function villageMenu() {
    modal({ title: 'メニュー', html: `<p class="note">セーブは自動で行われます。</p><p>帰還 ${UI.S.village.returns}回　敗北 ${UI.S.village.defeats}回　最深 地下${UI.S.village.bestFloor}階</p>
      <p>${(() => { const ss = G.storyStatus(UI.S.village); return ss.cleared ? '★ 全章クリア（最終決戦の勝利 ' + UI.S.village.clears + '回）' : '現在：' + esc(ss.name + '「' + ss.title + '」') + '　次のボス：' + esc(ss.bossName) + '（地下' + ss.goal + '階）'; })()}</p>
      ${UI.S.village.legacyClear30 ? '<p class="note">旧版のクリア記録：30階「願いの宝珠」（以前の版・' + (UI.S.village.legacyClears30 || 1) + '回）</p>' : ''}
      ${UI.S.village.legacyClear10 ? '<p class="note">旧記録：10階「宝珠の間」踏破（以前の版）</p>' : ''}`, buttons: [
      { label: 'ヤナイの記録' + (G.unreadRecords(UI.S.village).length ? '（新）' : ''), onClick: () => { setTimeout(showRecords, 0); } },
      { label: '遊び方', onClick: () => { setTimeout(() => showHelp(), 0); } },
      { label: '名前の変更', onClick: () => { setTimeout(() => openNameEntry({ title: '名前の変更', lead: '主人公と恋人の名前を変えます（1〜8文字）。レベル・持ち物・村・物語の進み具合はそのままです。',
        okLabel: 'この名前にする', names: UI.S.names, onCancel: () => setTimeout(villageMenu, 0),
        onOk: (names) => { UI.S.names = TS.Names.normalize(names); save(); refillNames(); updateVillageHud(); toast('名前を変更しました'); setTimeout(villageMenu, 0); } }), 0); } },
      { label: '音：' + (UI.S.settings.sound ? 'オン' : 'オフ'), onClick: () => { toggleSound(); setTimeout(villageMenu, 0); } },
      { label: '音楽試聴・音量', onClick: () => { setTimeout(() => openMusicRoom(villageMenu), 0); } },
      { label: '演出：' + (UI.S.settings.fx === 'calm' ? '控えめ' : '通常'), onClick: () => { toggleFx(); setTimeout(villageMenu, 0); } },
      { label: 'タイトルへ', onClick: () => { save(); setTimeout(showTitle, 0); } },
      { label: '閉じる', cls: 'primary' },
    ] });
  }

  // ================= ダンジョン =================
  function bindDungeon() {
    for (const b of document.querySelectorAll('#dpad .dir')) {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('pressed');
        try { b.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        pressDir(b.dataset.dir, 'ptr:' + b.dataset.dir);
      });
      const end = () => { b.classList.remove('pressed'); releaseDir('ptr:' + b.dataset.dir); };
      b.addEventListener('pointerup', end);
      b.addEventListener('pointercancel', end);
      b.addEventListener('lostpointercapture', end);
    }
    const act = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); if (UI.modals.length) return; AU.sfx('tap'); fn(); });
    bindFaceButton();
    bindWaitButton();
    act('b-items', openItems);
    act('b-menu', () => {
      // 変身の隠しコマンド（最後の試練の間に勝ったあと）：向き変更中に「メニュー」で姿の選択。もう一度（閉じる）で戻る
      if (UI.formPicker) { closeFormPicker(); return; }
      if (UI.facing && G.formsOpen(UI.S)) { openFormPicker(); return; }
      dungeonMenu();
    });
    act('b-foot', footAction);
    act('b-dash', toggleDash);
    $('h-map').addEventListener('click', () => { cycleMap(); });
    bindLogButton();
    // どこで指を離しても・画面が隠れても入力を確実に解除する
    window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse' || !e.buttons) releaseAllPointers(); });
    window.addEventListener('pointercancel', releaseAllPointers);
    // 裏に回したら入力を止め、戻ったときに古い演出がまとめて流れないよう消しておく
    document.addEventListener('visibilitychange', () => { if (document.hidden) { stopAllInput(); RD.clearFx(); } });
    window.addEventListener('blur', stopAllInput);
    window.addEventListener('pagehide', stopAllInput);
    updateModeButtons();
  }
  /* メッセージ履歴は右端の「履歴」ボタンだけで開く。指をボタンの上で押して、ボタンの上で離したときだけ（操作キーから指がはみ出して
   * ボタンの上で離れても開かない）。開くだけでターンは進まない */
  function bindLogButton() {
    const b = $('b-log');
    let armed = null;
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); armed = e.pointerId; });
    b.addEventListener('pointercancel', () => { armed = null; });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const ok = armed !== null || e.pointerType === '' || e.detail === 0;   // キーボード操作（detail 0）は許す
      armed = null;
      if (!ok || UI.modals.length || !UI.S.run) return;
      AU.sfx('tap'); stopHold(); showLog();
    });
  }
  function releaseAllPointers() {
    for (const b of document.querySelectorAll('#dpad .dir.pressed')) b.classList.remove('pressed');
    if (UI.hold && UI.hold.source.startsWith('ptr:')) stopHold();
    if (UI.facePress) faceRelease(true);
    if (UI.waitPress) waitRelease(true);
  }

  // ---- 「向き」ボタン：短押し＝向き変更モードのオン/オフ（離したときに確定）、長押し＝休息（連続足踏み） ----
  /* 連続足踏み（休息）の速さ：ダッシュONなら高速（1ターン60ms）、OFFなら通常（180ms）。
   * どちらも通常の「待つ」を1ターンずつ処理する（敵の行動・満腹度・状態異常・自然回復もそのまま）。 */
  const REST_DELAY = 400, REST_MS = 180, REST_FAST_MS = 60;
  // ---- 「足踏み」ボタン：短く押す＝1ターン待つ（離したときに確定）、長押し＝連続足踏み（指を離すと止まる。余分な1ターンは出ない） ----
  function bindWaitButton() {
    const b = $('b-wait');
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (UI.modals.length || UI.waitPress) return;
      try { b.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      AU.sfx('tap'); stopHold();
      b.classList.add('pressed');
      const wp = { long: false, timer: null };
      UI.waitPress = wp;
      wp.timer = setTimeout(() => { if (UI.waitPress === wp) { wp.long = true; startRest(); } }, REST_DELAY);
    });
    b.addEventListener('pointerup', () => waitRelease(false));
    b.addEventListener('pointercancel', () => waitRelease(true));
    b.addEventListener('lostpointercapture', () => { if (UI.waitPress) waitRelease(false); });
  }
  function waitRelease(cancel) {
    const wp = UI.waitPress;
    if (!wp) return;
    UI.waitPress = null;
    clearTimeout(wp.timer);
    $('b-wait').classList.remove('pressed');
    if (wp.long) { stopRest(); return; }               // 長押しとして処理済み：1ターン待つは発動しない
    if (!cancel && !UI.modals.length) doAct({ type: 'wait' });
  }
  function bindFaceButton() {
    const b = $('b-face');
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (UI.modals.length || UI.facePress) return;
      try { b.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      b.classList.add('pressed');
      const fp = { long: false, timer: null };
      UI.facePress = fp;
      fp.timer = setTimeout(() => { if (UI.facePress === fp) { fp.long = true; AU.sfx('tap'); toggleFacing(); } }, REST_DELAY);   // 長押し：向き変更のオン/オフ
    });
    const up = () => faceRelease(false);
    const cancel = () => faceRelease(true);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', cancel);
    b.addEventListener('lostpointercapture', () => { if (UI.facePress) faceRelease(false); });
  }
  // cancel=true のとき（キャンセル・画面外など）は短押しとして扱わない
  function faceRelease(cancel) {
    const fp = UI.facePress;
    if (!fp) return;
    UI.facePress = null;
    clearTimeout(fp.timer);
    $('b-face').classList.remove('pressed');
    if (fp.long) return; // 長押しとして処理済み（向き変更）：攻撃はしない
    if (cancel || UI.modals.length) return;
    if (UI.facing) { AU.sfx('tap'); toggleFacing(); return; }   // 向き変更中のタップ：向き変更を終えるだけ
    attackAhead();
  }
  // 攻撃ボタン：向いている方へ攻撃（敵がいなくても振って1ターン）。方向ボタンで敵の方へ進む攻撃もそのまま使える
  function attackAhead() {
    const run = UI.S.run;
    if (!run || run.over) return;
    stopHold();
    doAct({ type: 'attack', dir: run.player.dir });
  }
  function startRest() {
    stopHold(); // 移動・ダッシュの連続処理を止める
    const S = UI.S;
    if (!S.run || S.run.over || UI.modals.length) return;
    const block = G.restBlock(S);
    if (block) { showStop(block, false, '休めない：' + G.REST_STOP[block]); return; }
    const st = { timer: null, fast: !!S.settings.dash };
    UI.rest = st;
    $('restnote').classList.add('show');
    const tick = () => {
      if (UI.rest !== st) return;
      const t0 = performance.now();
      if (UI.modals.length || UI.screen !== 'dungeon' || document.hidden || !UI.S.run || UI.S.run.over) { stopRest(); return; }
      const logLen = UI.S.run.log.length;
      const out = G.restStep(UI.S);
      if (out.res.consumed) afterAction(out.res, { type: 'wait' }, logLen);
      if (out.stop) { UI.lastStop = out.stop; showStop(out.stop, false, '休息終了：' + G.REST_STOP[out.stop]); stopRest(); return; }
      // 次のターンは1回だけ予約（処理時間を差し引く。遅れてもまとめて実行しない）
      st.timer = setTimeout(tick, Math.max(8, (st.fast ? REST_FAST_MS : REST_MS) - (performance.now() - t0)));
    };
    tick();
  }
  function stopRest() {
    if (UI.rest) clearTimeout(UI.rest.timer);
    UI.rest = null;
    const n = $('restnote'); if (n) n.classList.remove('show');
  }
  UI.stopRest = stopRest;

  function cycleMap() {
    const st = UI.S.settings;
    st.minimap = (st.minimap + 1) % 3;
    toast(['地図：非表示', '地図：小', '地図：大'][st.minimap]);
    save();
  }

  // ---- 移動モード（通常・ダッシュ・向き変更） ----
  const WALK_DELAY = 300, WALK_MS = 170, DASH_MS = 60;   // ダッシュは1マス60ms（以前は85ms＋処理時間で実測約87ms）
  UI.timing = { WALK_DELAY, WALK_MS, DASH_MS };
  function toggleDash() {
    UI.S.settings.dash = !UI.S.settings.dash;
    if (UI.S.settings.dash) UI.facing = false;
    stopHold();
    updateModeButtons();
    toast(UI.S.settings.dash ? 'ダッシュ：オン' : 'ダッシュ：オフ');
    save();
  }
  /* 変身の選び方：上の4つのボタン（足元・道具・ダッシュ・足踏み）の場所に、今の姿以外の2つを出す。「メニュー」は「閉じる」に。
   * 選ぶと変身（ターンは進まない）して閉じ、向き変更も終える */
  function openFormPicker() {
    const run = UI.S.run; if (!run) return;
    const cur = run.form || 'take', el = $('form-picker');
    el.innerHTML = D.FORM_ORDER.filter((id) => id !== cur).map((id) => `<button class="form-opt ${D.FORMS[id].cls}" data-form="${id}"><span>${esc(D.FORMS[id].name)}</span></button>`).join('');
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { const id = b.dataset.form; closeFormPicker(); if (UI.facing) toggleFacing(true); UI.bigMoveWas = false; doAct({ type: 'form', form: id }); }));
    el.hidden = false; UI.formPicker = true; $('b-menu').textContent = '閉じる'; AU.sfx('tap');
  }
  function closeFormPicker() {
    const el = $('form-picker'); if (el) { el.hidden = true; el.innerHTML = ''; }
    UI.formPicker = false; $('b-menu').textContent = 'メニュー';
  }
  UI.closeFormPicker = closeFormPicker;
  /* 攻撃ボタンの長押し：向き変更のオン/オフ。変身中（大技のある姿）は、向き変更の代わりに大技の構え（UI.bigMove）。
   * 大技の構えの間は方向で大技を放つ（1ターン）。もう一度タップで構えを解く。「メニュー」で姿の選択（隠しコマンド）はそのまま */
  const bigMoveDef = () => { const r = UI.S && UI.S.run; return r && r.form && D.FORM_MOVES[r.form] || null; };
  function toggleFacing(quiet) {
    UI.facing = !UI.facing;
    UI.bigMove = UI.facing && !!bigMoveDef();
    if (!UI.facing && UI.formPicker) closeFormPicker();
    stopHold();
    updateModeButtons();
    if (quiet) return;
    toast(UI.bigMove ? '大技：方向を選ぶ' : UI.facing ? '向き変更：オン' : UI.bigMoveWas ? '大技をやめた' : '向き変更：オフ');
    UI.bigMoveWas = UI.bigMove;
  }
  function fireBigMove(dir) {
    toggleFacing(true); UI.bigMoveWas = false;
    doAct({ type: 'bigMove', dir });
  }
  function updateModeButtons() {
    const b = $('b-dash');
    const on = !!(UI.S && UI.S.settings.dash);
    b.classList.toggle('on', on);
    b.innerHTML = 'ダッシュ<small>' + (on ? 'オン' : 'オフ') + '</small>';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    const f = $('b-face');
    f.classList.toggle('on', !!UI.facing);
    const bm = UI.bigMove && bigMoveDef();
    f.classList.toggle('bigmove', !!bm);
    f.innerHTML = bm ? '大技<small>構え中</small>' : UI.facing ? '向き<small>変更中</small>' : '攻撃';
    f.setAttribute('aria-label', bm ? '大技をやめる' : UI.facing ? '向き変更を終える' : '攻撃（長押しで向き変更）');
    f.setAttribute('aria-pressed', UI.facing ? 'true' : 'false');
    $('dpad').classList.toggle('facing', !!UI.facing);
    $('view').classList.toggle('facing', !!UI.facing);
    RD.facingMode = !!UI.facing && !UI.bigMove;   // 大技の構えの間は、向きの枠を出さない
  }
  /* 方向入力。
   * 向き変更中：向きだけ変える（ターンも敵も進まない）。
   * 通常：押した瞬間に1歩。300ms押し続けると約170msごとに連続移動。
   * ダッシュ：押している間、約85msごとに1マス。
   * どちらも指を離すと即停止し、入力はため込まない。安全停止したら押し直すまで再開しない。 */
  function pressDir(dir, source) {
    if (UI.modals.length || UI.rest) return; // 休息中は方向入力で動かない（「攻撃」の長押しで向き変更をオンにしたまま方向を押すと、向きだけ変わる）
    stopHold();
    const run = UI.S.run;
    if (!run || run.over) return;
    if (UI.facing) { if (UI.bigMove) fireBigMove(dir); else faceDir(dir); return; }
    const dash = !!UI.S.settings.dash;
    const st = { dir, source, timer: null, stopped: false, dash, ctx: null };
    UI.hold = st;
    const [dx, dy] = G.DIRS[dir];
    // 押した方向に商人がいれば、話しかける（ターンは進まない。長押し・ダッシュは商人のとなりで止まるので、ここへは押し直したときだけ来る）
    if (G.merchantAt(run, run.player.x + dx, run.player.y + dy)) {
      st.stopped = true; run.player.dir = dir; openMerchant();
      return;
    }
    // 押した方向に敵がいれば、その1回だけ攻撃して止まる（押しっぱなしで攻撃を繰り返さない）
    if (G.enemyAt(run, run.player.x + dx, run.player.y + dy)) {
      doAct({ type: 'move', dir });
      st.stopped = true;
      return;
    }
    if (dash) st.ctx = G.dashContext(UI.S);
    RD.stepDur = dash ? DASH_MS : 120;
    const tick = (first) => {
      if (UI.hold !== st || st.stopped) return;
      const t0 = performance.now();
      if (UI.modals.length || UI.screen !== 'dungeon' || document.hidden || !UI.S.run || UI.S.run.over || UI.S.run.postMovie) { stopHold(); return; }   // 撃破後ムービーの間も止める
      let stop;
      if (dash) stop = doDashStep(dir, st.ctx);
      else {
        if (first) {
          const now = performance.now();
          if (now < UI.lockUntil) { stopHold(); return; } // 同じタップの二重入力は無視
          UI.lockUntil = now + 90;
        }
        const logLen = UI.S.run.log.length;
        const res = G.act(UI.S, { type: 'move', dir });
        if (!res.consumed && !res.events.length) AU.sfx('bump');
        afterAction(res, { type: 'move', dir }, logLen);
        stop = G.walkCheck(UI.S, dir, res);
      }
      if (stop) {
        UI.lastStop = stop;
        st.stopped = true; // 押し直すまで再開しない
        if (!first || dash) showStop(stop, dash);
        return;
      }
      if (!dash && !first) RD.stepDur = WALK_MS - 10;
      // 次の1歩まで：処理（ターン・敵の行動・保存）にかかった時間を差し引き、設定の間隔より遅くならないようにする。
      // 遅れても次の1歩は1回だけ（たまった分をまとめて実行しない）
      const want = dash ? DASH_MS : (first ? WALK_DELAY : WALK_MS);
      st.timer = setTimeout(() => tick(false), Math.max(8, want - (performance.now() - t0)));
    };
    tick(true);
  }
  function releaseDir(source) { if (UI.hold && UI.hold.source === source) stopHold(); }
  function stopHold() { if (UI.hold) { clearTimeout(UI.hold.timer); UI.hold = null; } }
  function stopAllInput() { stopHold(); stopRest(); if (UI.facePress) faceRelease(true); if (UI.waitPress) waitRelease(true); }
  UI.stopDash = stopHold; UI.stopHold = stopAllInput;
  function faceDir(dir) {
    const run = UI.S.run;
    if (run.postMovie) return;   // 撃破後ムービーの間（流すまでの間も）は向きも変えない
    run.player.dir = dir;
    G.act(UI.S, { type: 'face', dir });
    AU.sfx('tap');
    save();
  }
  // 停止理由を短く表示（不具合ではなく安全停止だと分かるように）
  function showStop(reason, dash, text) {
    if (reason === 'over' || (!text && !dash && reason === 'wall')) return;
    const el = $('stopnote');
    el.textContent = text || ((dash ? 'ダッシュ停止：' : '停止：') + (G.DASH_STOP[reason] || reason));
    el.classList.add('show');
    clearTimeout(UI.stopTimer);
    UI.stopTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }

  function doDashStep(dir, ctx) {
    const S = UI.S;
    if (!S.run || S.run.over || UI.modals.length) return 'over';
    const logLen = S.run.log.length;
    const out = G.dashStep(S, dir, ctx);
    UI.lockUntil = performance.now() + 60;
    afterAction(out.res, { type: 'move', dir }, logLen);
    return out.stop;
  }

  function onKey(e) {
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;   // 名前の入力中：キーは入力欄だけで扱う
    if (UI.screen === 'title') return;
    if (UI.portalGoing) { e.preventDefault(); return; }   // 帰還口の演出の間は受けない
    const top = topModal();
    if (top) {
      if (top.opts.onKey && top.opts.onKey(e)) { e.preventDefault(); return; }   // そのモーダル専用のキー（記録の絵本の←→など）
      if (e.key === 'Escape') { top.close(); e.preventDefault(); }
      else if (e.key === 'Enter') { const b = top.el.querySelector('.modal-buttons button.primary:not(:disabled)'); if (b) { b.click(); e.preventDefault(); } }
      return;
    }
    if (UI.screen === 'village') { const d = keyDir(e); if (d) { e.preventDefault(); villageStep(d); } return; }
    if (UI.screen !== 'dungeon' || !UI.S.run) return;
    const dir = keyDir(e);
    if (dir) {
      e.preventDefault();
      if (e.repeat) return; // キーの自動連打では動かない（ダッシュは押している間だけ）
      pressDir(dir, 'key:' + e.code);
      return;
    }
    if (e.repeat) return;
    if (e.key === ' ' || e.key === '.' || e.code === 'Numpad5') { e.preventDefault(); stopHold(); doAct({ type: 'wait' }); }
    else if (e.key === 'i' || e.key === 'I') openItems();
    else if (e.key === 'x' || e.key === 'X' || e.key === 'Shift') toggleDash();
    else if (e.key === 'f' || e.key === 'F') toggleFacing();
    else if (e.key === 'j' || e.key === 'J' || e.code === 'Numpad0') attackAhead();
    else if (e.key === 'r' || e.key === 'R') { UI.keyRest = true; startRest(); }
    else if (e.key === 'Escape' || e.key === 'm' || e.key === 'M') dungeonMenu();
    else if (e.key === 'Enter') footAction();
  }
  function keyDir(e) {
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right',
      q: 'upleft', e: 'upright', z: 'downleft', c: 'downright', Home: 'upleft', PageUp: 'upright', End: 'downleft', PageDown: 'downright' };
    const num = { Numpad8: 'up', Numpad2: 'down', Numpad4: 'left', Numpad6: 'right', Numpad7: 'upleft', Numpad9: 'upright', Numpad1: 'downleft', Numpad3: 'downright' };
    return num[e.code] || map[e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key] || null;
  }
  function onKeyUp(e) { releaseDir('key:' + e.code); if ((e.key === 'r' || e.key === 'R') && UI.keyRest) { UI.keyRest = false; stopRest(); } }

  /* 行動の実行。入力ロック中（直前の行動の直後）は無視して予約しない。 */
  function doAct(action) {
    const S = UI.S;
    if (!S.run || S.run.over || UI.modals.length || S.run.postMovie) return null;   // 撃破後ムービーの間（流すまでの間も）は受けつけない
    const now = performance.now();
    if (now < UI.lockUntil) return null;
    UI.lockUntil = now + INPUT_LOCK_MS;
    const logLen = S.run.log.length;
    const res = G.act(S, action);
    if (!res.consumed && action.type === 'move' && !res.events.length) AU.sfx('bump');
    afterAction(res, action, logLen);
    return res;
  }
  // ================= ボスの登場ムービー =================
  /* 流れ：ボス部屋に初めて入る → G が bossIntro（run.bossFight.intro = 'pending'）→ playBossIntro。
   * 最後まで見た・スキップ・読み込めなかった、のどれでも finish が1回だけ G.finishBossIntro を呼び、今までの戦闘開始（bossStart）へ進む。
   * 動画の間：UI.modals に入れて方向ボタン・キー・タップを止める（ゲームのターン・敵は進まない）。探索の曲は止め（holdBgm）、終わったらボス戦の曲。
   * 音：音オフなら消音のまま（勝手に鳴らさない）。音量はBGMの音量。音つきの自動再生が拒否されたら「タップして再生」（消音で流して見た扱いにはしない）。
   * 読み込めない（404・形式が合わない）：短く知らせて、そのまま戦いへ。読み込みが長いとき：案内と「再試行」。スキップはいつでも押せる。
   * アプリを裏にしたら一時停止し、戻ったら「タップして再開」。決まった時間で打ち切るタイマーは使わない */
  /* 場面転換の黒い幕（UI.cover）。33階の真大魔王バーン（D.BOSS_ARRIVAL）のように、着いた直後にムービーを流す階では、
   * 階段を降りる前に今の階を黒へ暗転し、黒のまま次の階を作ってムービーへつなぐ（操作できる33階の画面・ボス戦を一瞬も見せない）。
   * ムービーが始まる（movieOverlay が黒のまま引き継ぐ）か、ムービーにならなかったときに外す */
  // delay：暗くなり始めるまでの時間（その間も、透明なまま画面の操作を止める。帰還口の演出）
  function cover(ms, delay) {
    if (UI.cover) return UI.cover;
    const c = document.createElement('div');
    c.className = 'scene-cover';
    c.style.opacity = ms ? '0' : '1';   // ms が0：すぐ黒（読み込み直したとき）
    document.body.appendChild(c);
    if (ms) { c.getBoundingClientRect(); c.style.transition = `opacity ${ms}ms ease ${delay || 0}ms`; c.style.opacity = '1'; }
    for (const t of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click']) c.addEventListener(t, (e) => e.stopPropagation());
    UI.cover = c;
    return c;
  }
  function uncover(ms) {
    const c = UI.cover;
    if (!c) return;
    UI.cover = null;
    if (!ms) { c.remove(); return; }
    c.style.transition = `opacity ${ms}ms ease`; c.style.opacity = '0';
    setTimeout(() => c.remove(), ms);
  }
  // 次の階段で、着いた直後の登場ムービーが流れるか（D.BOSS_ARRIVAL・配置の版4・動画があり、まだ見ていない）
  function arrivalMovieNext() {
    const run = UI.S.run;
    if (!run || !G.onStairs(run) || G.layoutOf(run) < 4) return null;
    const b = G.F(run, run.floor + 1).boss, st = UI.S.village.story;
    if (!b || !(D.BOSS_ARRIVAL && D.BOSS_ARRIVAL[b]) || !introMovie(b) || G.introSeen(UI.S, b)) return null;
    return b;
  }
  const introMovie = (id) => { const M = TS.ASSETS && TS.ASSETS.movies, n = id && D.BOSS_INTROS && D.BOSS_INTROS[id]; return (M && n && M[n]) || null; };
  function prepareBossIntro(id) {
    const m = introMovie(id), st = UI.S.village.story;
    if (!m || (G.introSeen(UI.S, id) && !(D.INTRO_EVERY_TIME && D.INTRO_EVERY_TIME[id])) || (UI.moviePre && UI.moviePre.id === id)) return;
    try { const v = document.createElement('video'); v.preload = 'auto'; v.muted = true; v.setAttribute('playsinline', ''); v.poster = m.poster; v.src = m.video; UI.moviePre = { id, v }; } catch (e) { UI.moviePre = null; }
  }
  function playBossIntro(id) {
    if (UI.movie) return;
    const m = introMovie(id);
    const finishLogic = () => {   // 戦いの開始（1回だけ）。曲はボス戦へ
      UI.movie = null;
      const S = UI.S, logLen = S.run ? S.run.log.length : 0;
      const ev = S.run ? G.finishBossIntro(S) : [];
      AU.playBgm(S.run ? G.dungeonBgm(S.run) : 'dungeon');
      AU.holdBgm(false);
      UI.lockUntil = performance.now() + 300;   // スキップのタップが、そのまま方向ボタンの入力にならないように
      afterAction({ events: ev, consumed: false }, null, logLen);
    };
    stopAllInput(); closeAllModals();
    if (!m) {   // 動画がまだ無い：仮の会話（あれば）のあと戦いへ
      const lines = D.STORY.movieFallback && D.STORY.movieFallback[D.BOSS_INTROS[id]];
      if (!lines) { finishLogic(); return; }
      UI.movie = { id, fallback: true };
      AU.holdBgm(true);
      talk(lines, finishLogic, { skip: true });
      return;
    }
    movieOverlay(m, id, finishLogic);
  }
  /* 物語のムービー（D.STORY.movieFallback の名前）。動画（TS.ASSETS.movies[名前]）があれば動画、無ければ仮の会話。
   * 終わり・スキップ・失敗のどれでも done を1回だけ呼ぶ。見た記録は story.moviesSeen（同じ場面で読み込み直したときは流し直さない） */
  function playStoryMovie(key, done) {
    const st = UI.S.village.story, M = TS.ASSETS && TS.ASSETS.movies, m = M && M[key];
    let fired = false;
    const fin = () => { if (fired) return; fired = true; UI.movie = null; st.moviesSeen = st.moviesSeen || {}; st.moviesSeen[key] = true; save(); AU.holdBgm(false); if (done) done(); };
    if (UI.movie) { fin(); return; }
    stopAllInput();
    if (m) { movieOverlay(m, key, fin, 'ムービーを読み込めませんでした。続きへ進みます。'); return; }
    const lines = D.STORY.movieFallback && D.STORY.movieFallback[key];
    if (!lines) { fin(); return; }
    UI.movie = { id: key, fallback: true };
    AU.holdBgm(true);
    talk(lines, fin, { skip: true });
  }
  /* ムービーの前後の暗転（ミリ秒。初期の調整値。スマホで間延びしない短さ）。
   *  out：ゲーム画面を黒へ／in：黒から動画の最初のコマへ（明るくなりきってから再生）
   *  endOut：最後まで見たとき、最後のコマを残したまま黒へ／skipOut：スキップのとき（短め）／errOut：読み込み失敗のとき
   *  reveal：黒からゲーム画面へ（この間も操作は受けつけない）
   *  ready：黒くなってから最初のコマの用意を待つ上限（iOS などは再生を始めるまで読み込まないので、過ぎたら黒のまま再生を始め、映ったら明るくする） */
  UI.MOVIE_FADE = { out: 500, in: 400, endOut: 400, skipOut: 250, errOut: 200, reveal: 500, ready: 700 };
  /* 動画を画面いっぱいに流す（縦の動画は切らない）。終わり・スキップ・失敗で onEnd(理由) を1回だけ。
   * 暗転：①入力を止める（UI.modals）②ゲーム画面を黒へ（BGMも下げる）③黒の間に最初のコマを用意 ④動画を明るくしてから再生。
   * 終わり：①最後のコマのまま黒へ（動画の音も下げる）②黒の間に onEnd（ムービー後の状態・会話・曲）③ゲーム画面を明るく ④それから操作を戻す。
   * 黒い幕（.movie の背景）は最後まで残すので、読み込み中・終わった直後に元の画面や白い画面は見えない */
  function movieOverlay(m, id, onEnd, errMsg) {
    const FD = UI.MOVIE_FADE;
    AU.holdBgm(true, FD.out / 1000);
    const root = document.createElement('div');
    root.className = 'movie movie-fading';
    root.innerHTML = '<div class="movie-msg" hidden></div><button class="movie-play primary" hidden>▶ タップして再生</button><button class="movie-skip">スキップ ▶▶</button>';
    const pre = UI.moviePre && UI.moviePre.id === id ? UI.moviePre.v : null;
    const v = pre || document.createElement('video');
    UI.moviePre = null;
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.playsInline = true; v.loop = false; v.controls = false; v.preload = 'auto';
    v.removeAttribute('poster');   // 用意した最初のコマより先に、別の絵（ポスター）が映らないように
    const st = UI.S.settings;
    const vol = Math.max(0, Math.min(1, st.bgmVol == null ? 1 : st.bgmVol));
    v.muted = !st.sound; v.volume = vol;
    v.style.opacity = '0';
    if (!pre) v.src = m.video;
    root.prepend(v);
    // 場面転換の黒（UI.cover：33階に着く前に32階から暗転した）が出ていれば、黒のまま続ける（暗転し直さない＝33階の画面を見せない）
    const fromBlack = !!UI.cover, outMs0 = fromBlack ? 0 : FD.out;
    root.style.opacity = fromBlack ? '1' : '0';
    document.body.appendChild(root);
    if (fromBlack) uncover(0);
    else { root.getBoundingClientRect(); root.style.transition = `opacity ${FD.out}ms ease`; root.style.opacity = '1'; }   // 透明の状態を一度描いてから、黒へ変える
    const msg = root.querySelector('.movie-msg'), playBtn = root.querySelector('.movie-play'), skipBtn = root.querySelector('.movie-skip');
    let done = false, stall = null, black = false, shown = false, started = false, readyTimer = null;
    const say = (t) => { msg.textContent = t || ''; msg.hidden = !t; };
    const ask = (label) => { playBtn.textContent = label; playBtn.hidden = false; };
    // 動画を明るくする（then：明るくなりきってから）
    function showVideo(then) {
      if (shown) return;
      shown = true; root.classList.remove('movie-fading');
      v.style.transition = `opacity ${FD.in}ms ease`; v.style.opacity = '1';
      if (then) setTimeout(() => { if (!done) then(); }, FD.in);
    }
    // 黒くなりきって、最初のコマが用意できたら：明るくしてから再生
    function maybeShow() {
      if (done || shown || !black) return;
      if (v.readyState >= 2) { clearTimeout(readyTimer); showVideo(tryPlay); }
    }
    function finish(reason) {
      if (done) return;
      done = true; UI.movie = null; UI.movieEnd = reason;
      clearTimeout(stall); clearTimeout(readyTimer); document.removeEventListener('visibilitychange', onVis);
      root.classList.add('movie-closing');
      playBtn.hidden = true; skipBtn.hidden = true;
      const outMs = reason === 'ended' ? FD.endOut : reason === 'skip' ? FD.skipOut : FD.errOut;
      // ①最後のコマのまま黒へ（動画の音も下げる）。黒い幕はそのまま
      v.style.transition = `opacity ${outMs}ms ease`; v.style.opacity = '0';
      const v0 = v.volume, t0 = performance.now();
      const fadeVol = setInterval(() => { const k = Math.min(1, (performance.now() - t0) / outMs); try { v.volume = v0 * (1 - k); } catch (e) { /* iOS は音量を変えられない */ } if (k >= 1) clearInterval(fadeVol); }, 30);
      setTimeout(() => {
        clearInterval(fadeVol);
        say('');
        try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* 片付けだけ */ }
        v.remove();
        const i = UI.modals.indexOf(handle); if (i >= 0) UI.modals.splice(i, 1);
        // ②黒の間に、ムービー後の状態・会話・曲を用意（報酬・戦闘開始などは onEnd の中で1回だけ）
        try { onEnd(reason); } finally {
          // ③ゲーム画面を明るく（曲も一緒に上げる）④明るくなりきるまで操作は受けつけない
          AU.fadeInBgm((FD.reveal + 400) / 1000);
          const endAt = performance.now() + FD.reveal + 40;
          UI.lockUntil = Math.max(UI.lockUntil, endAt);
          root.getBoundingClientRect();
          root.style.transition = `opacity ${FD.reveal}ms ease`; root.style.opacity = '0';
          setTimeout(() => root.remove(), endAt - performance.now());   // 黒い幕が消えるのと同時に操作を戻す
        }
      }, outMs);
    }
    function tryPlay() {
      if (done) return;
      playBtn.hidden = true; started = true;
      let p; try { p = v.play(); } catch (e) { p = Promise.reject(e); }
      if (p && p.catch) p.catch((e) => { if (done) return; if (v.error) return onError(); say(''); showVideo(); ask(e && e.name === 'NotAllowedError' ? '▶ タップして再生' : '▶ 再生する'); });
    }
    function onError() {
      if (done) return;
      clearTimeout(readyTimer);
      playBtn.hidden = true; say(errMsg || 'ムービーを読み込めませんでした。戦いを始めます。');
      setTimeout(() => finish('error'), 1200);   // 黒い画面のまま止まらず、今までの代わりの流れへ
    }
    function onVis() { if (done) return; if (document.hidden) v.pause(); else if (started && v.paused && !v.ended) ask('▶ タップして再開'); }
    v.addEventListener('ended', () => finish('ended'));
    v.addEventListener('error', onError);
    v.addEventListener('loadeddata', maybeShow);
    v.addEventListener('canplay', maybeShow);
    v.addEventListener('waiting', () => { clearTimeout(stall); stall = setTimeout(() => { if (!done && !v.ended) { say('読み込みに時間がかかっています。スキップもできます。'); ask('↻ 再試行'); } }, 6000); });
    v.addEventListener('playing', () => { clearTimeout(stall); say(''); playBtn.hidden = true; if (!shown) showVideo(); });
    if (pre && pre.error) setTimeout(onError, 0);
    document.addEventListener('visibilitychange', onVis);
    // ②黒くなりきったら ③最初のコマを待つ。待ちきれなければ、黒のまま再生を始め、映ったら明るくする（冒頭はほとんど見逃さない）
    setTimeout(() => {
      if (done) return;
      black = true; maybeShow();
      if (!shown) readyTimer = setTimeout(() => { if (!done && !shown && !started) tryPlay(); }, FD.ready);
    }, outMs0);
    // 動画の上のタッチ・クリックは、後ろのゲームへ伝えない（暗転中・明るくなる途中も）
    for (const t of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'contextmenu']) root.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'contextmenu') e.preventDefault(); });
    skipBtn.addEventListener('click', () => finish('skip'));
    playBtn.addEventListener('click', () => { if (playBtn.textContent.includes('再試行')) { say(''); try { v.load(); } catch (e) { /* 次の再生で */ } } tryPlay(); });
    v.addEventListener('click', () => { if (!playBtn.hidden) playBtn.click(); });   // 「タップして再生」は、動画のどこをタップしてもよい
    // UI.modals に入れて、ほかの入力を止める（Escキー＝スキップ）
    const handle = { el: root, back: root, body: root, opts: {}, close: () => finish('skip'), accept: () => true, movie: true };
    UI.modals.push(handle);
    UI.movie = { id, video: v, finish };
  }
  /* 撃破後ムービー（run.postMovie。いまは通常のバランの「ミストバーンが連れ去る」）。
   * 撃破の演出のあとに流し、終わり・スキップ・読み込み失敗のどれでも G.finishPostMovie を1回だけ呼んで then へ（撃破後の会話）。
   * 流している間・流すまでの間は doAct が行動を受けつけない（ターン・敵は進まない）。報酬・帰還口はゲーム側で撃破のときに1回だけ済んでいる。
   * 途中で読み込み直したら、「つづきから」で最初から流し直す。二重には流さない（UI.postMoviePlaying） */
  function playPostMovie(then) {
    const run = UI.S.run, key = run && run.postMovie;
    if (!key || UI.postMoviePlaying) { AU.holdBgm(false); return; }
    UI.postMoviePlaying = true;
    playStoryMovie(key, () => {
      UI.postMoviePlaying = false;
      if (UI.S.run) G.finishPostMovie(UI.S);
      save();
      AU.playBgm(UI.S.run ? G.dungeonBgm(UI.S.run) : 'dungeon');
      UI.lockUntil = performance.now() + 300;   // スキップのタップが、そのまま方向ボタンの入力にならないように
      updateHud();
      if (then) then();
    });
  }
  UI.playBossIntro = playBossIntro;
  UI.playStoryMovie = (k, d) => playStoryMovie(k, d);

  /* 地下30階：ティウの救援。町の倉庫と同じ感覚で、持ち物と村の倉庫（素材は素材箱）の間で出し入れする。
   * ① 会話のあとに回復（G.beginRescue、1回だけ）② 預ける品・取り出す品を選ぶ（何度でも選び直せる。仮の交換予定として run.final.rescuePlan に保存）
   * ③「交換を終える」→ 確認（キャンセルで編集へ）④ OK → G.commitRescue（容量を確かめ直して一括で交換）→ すぐ保存
   * ⑤ オオカミが荷物を届ける演出（仮：文字だけ。絵はChatGPT側）→ 31階へ進める。
   * 演出の途中で閉じても読み込み直しても、交換は確定済み（二重に動かない・消えない）。演出は run.final.wolf が残っていれば出し直す */
  function openRescue() {
    const run = UI.S.run;
    if (!run || !G.canRescue(run) || UI.modals.length) return;
    talk(D.STORY.tiwRescue, () => {
      if (!UI.S.run || !G.canRescue(UI.S.run)) return;
      if (G.beginRescue(UI.S)) { const p = UI.S.run.player; RD.addFx({ t: 'healrise', x: p.x, y: p.y, dur: 900 }); toast('ティウの手当てで、HPと満腹度が回復した！', 'levelup'); AU.sfx('heal'); save(); updateHud(); pushLog(); }
      rescueScreen();
    });
  }
  function rescueScreen() {
    const run = UI.S.run, V = UI.S.village;
    if (!run || !G.canRescue(run)) return;
    const plan = G.rescuePlan(run);
    const keep = () => { plan.out = plan.out.filter((u) => run.bag.some((i) => i.uid === u)); plan.in = plan.in.filter((u) => V.storage.some((i) => i.uid === u));
      for (const k of Object.keys(plan.mats)) plan.mats[k] = Math.max(0, Math.min(plan.mats[k] | 0, V.materials[k] || 0)); };
    keep();
    const row = (it, side, on, can) => `<label class="row${can ? '' : ' disabled'}" data-side="${side}" data-uid="${it.uid}"><input type="checkbox" ${can ? '' : 'disabled'} ${on ? 'checked' : ''}><img src="${SP.iconURL(G.def(it))}" alt=""><span class="nm">${esc(G.itemName(it))}${it.eq ? '<small>装備中（預けると外れる）</small>' : G.def(it).type === 'material' ? '<small>素材（素材箱へ）</small>' : ''}</span></label>`;
    const h = modal({ title: 'ティウの救援：倉庫との交換', html: '', noClose: true, buttons: [
      { label: '交換を終える', cls: 'primary', keep: true, onClick: () => askFinish() },
    ] });
    function render() {
      const c = G.checkRescuePlan(UI.S, plan);
      const mats = Object.keys(D.ITEMS).filter((id) => D.ITEMS[id].type === 'material' && (V.materials[id] || 0) > 0);
      h.body.innerHTML = `<p class="note">町の倉庫と同じように、預ける品（持ち物）と取り出す品（倉庫・素材箱）を選んでね。「交換を終える」までは何度でも選び直せる。</p>
        ${c.ok ? `<div class="okbox">交換のあと：持ち物 ${c.bagAfter}/${D.BAG_SIZE}・倉庫 ${c.storageAfter}/${G.storageSize(V)}</div>` : `<div class="warnbox">${esc(c.msg)}</div>`}
        <h3>持ち物 ${run.bag.length}/${D.BAG_SIZE}（預ける）</h3><div class="list">${run.bag.map((it) => row(it, 'out', plan.out.includes(it.uid), G.canRescueSend(it))).join('') || '<p>なし</p>'}</div>
        <h3>倉庫 ${V.storage.length}/${G.storageSize(V)}（取り出す）</h3><div class="list">${V.storage.map((it) => row(it, 'in', plan.in.includes(it.uid), true)).join('') || '<p>なし</p>'}</div>
        <h3>素材箱（取り出す。持ち物では1個1枠）</h3><div class="list">${mats.map((id) => `<div class="row mat" data-mat="${id}"><img src="${SP.iconURL(D.ITEMS[id])}" alt=""><span class="nm">${esc(D.ITEMS[id].name)}<small>素材箱に ${V.materials[id]}個</small></span>
          <button class="small" data-d="-1" ${plan.mats[id] ? '' : 'disabled'}>−</button><b class="pr">${plan.mats[id] || 0}</b><button class="small" data-d="1" ${(plan.mats[id] || 0) < V.materials[id] ? '' : 'disabled'}>＋</button></div>`).join('') || '<p>なし</p>'}</div>`;
      h.body.querySelectorAll('label.row input').forEach((inp) => inp.addEventListener('change', () => {
        const lab = inp.closest('.row'), list = lab.dataset.side === 'out' ? plan.out : plan.in, uid = +lab.dataset.uid;
        const i = list.indexOf(uid); if (inp.checked && i < 0) list.push(uid); else if (!inp.checked && i >= 0) list.splice(i, 1);
        save(); const y = h.body.scrollTop; render(); h.body.scrollTop = y;
      }));
      h.body.querySelectorAll('.row.mat button').forEach((btn) => btn.addEventListener('click', () => {
        const id = btn.closest('.row').dataset.mat; plan.mats[id] = Math.max(0, Math.min((plan.mats[id] || 0) + (+btn.dataset.d), V.materials[id] || 0));
        if (!plan.mats[id]) delete plan.mats[id];
        save(); const y = h.body.scrollTop; render(); h.body.scrollTop = y;
      }));
    }
    function askFinish() {
      const c = G.checkRescuePlan(UI.S, plan);
      if (!c.ok) { info('交換を終える', `<div class="warnbox">${esc(c.msg)}</div><p>選び直してね。</p>`); return; }
      const nm = Object.values(c.mats).reduce((a, n) => a + n, 0);
      confirmBox('交換を終える', `<p>倉庫との交換を終えてよろしいですか？ この先へ進むと、今回の救援での交換はできなくなります。</p>
        <div class="okbox">預ける：${c.out.length}個　取り出す：${c.inn.length + nm}個<br>交換のあと：持ち物 ${c.bagAfter}/${D.BAG_SIZE}・倉庫 ${c.storageAfter}/${G.storageSize(V)}</div>`, 'OK', () => {
        if (UI.rescueBusy) return;   // 連打しても1回
        UI.rescueBusy = true;
        const r = G.commitRescue(UI.S, plan);
        UI.rescueBusy = false;
        if (!r.ok) { setTimeout(() => info('交換を終える', `<div class="warnbox">${esc(r.msg)}</div><p>選び直してね。</p>`), 0); render(); return; }
        save(); AU.sfx('pickup');
        h.close();
        updateHud(); pushLog();
        setTimeout(() => showWolf(), 0);
      }, 'キャンセル');
    }
    render();
  }
  // オオカミが荷物を届ける演出（仮：文字だけ。完成デザインはChatGPT側）。見終えたら印を消して保存 → 31階へ進める
  function showWolf() {
    const run = UI.S.run, w = run && run.final && run.final.wolf;
    if (!w) return;
    // 町でティウの隣にいる相棒のオオカミと同じ（同じ絵）
    const wcv = SP.art && SP.art.village && TS.ASSETS.village.wolf && SP.art.village[TS.ASSETS.village.wolf.name];
    const wimg = wcv ? `<img class="tg-wolf" src="${wcv.toDataURL()}" alt="ティウの相棒のオオカミ">` : '';
    modal({ title: 'オオカミが来た！', html: `${wimg}<p>ティウの相棒のオオカミが、村の倉庫まで荷物を運んでくれた。</p><div class="okbox">預けた品：${w.sent}個　受け取った品：${w.got}個</div><p class="note">（運ぶ動きの演出は準備中）</p><p>玉座の後ろの階段から、31階へ進もう。</p>`,
      noClose: true, buttons: [{ label: '進む', cls: 'primary', onClick: () => {
        G.wolfShown(UI.S); save(); updateHud();
        // 帰り際のティウ：オリハルコンを町まで持ち帰ってくれる（話すのは1回だけ。受け取りは町で）
        const st = UI.S.village.story;
        if (st.oriTiw === 'holding' && !st.oriTiwTold) { st.oriTiwTold = true; save(); setTimeout(() => talk(D.STORY.orichalcum.tiwRescueEnd), 0); }
      } }] });
  }
  UI.openRescue = openRescue;

  function afterAction(res, action, logLen) {
    const S = UI.S;
    const hx = handleEvents(res.events, action) || {}, fxD = hx.hitD || 0;
    // 飛ぶ技（カイザーフェニックス）が届くまでは次の行動を受けつけない（連打で演出の途中に動かない）。
    // HPゲージも届いた時に減らす（ダメージの処理は1回だけ。表示を遅らせるだけ）
    if (fxD) {
      stopHold(); UI.lockUntil = Math.max(UI.lockUntil, performance.now() + fxD + 120);
      if (hx.held && S.run) { UI.hpHold = { hp: S.run.player.hp + hx.held, until: performance.now() + fxD }; setTimeout(() => { UI.hpHold = null; updateHud(); }, fxD + 10); }
    }
    // 謎の旅商人を初めて見つけたとき
    const mc = S.run && S.run.merchant;
    if (mc && !mc.seen && G.isVisible(S.run, mc.x, mc.y)) { mc.seen = true; G.log(S.run, '謎の旅商人がいる。話しかけると、珍しい素材を買える。'); toast('謎の旅商人がいる…'); }
    save();
    updateHud();
    pushLog(logLen);
    // 探索の終わり：帰還は魔法陣の光を見せてから村へ（少し長め）。倒れたときは短く
    // 倒れたとき：ボス戦の曲などを止める（結果の画面のあと、村の曲になる）。帰還は村の曲へ切りかわるまで今の曲のまま
    if (S.run && S.run.over && S.run.result && S.run.result.type === 'dead') AU.stopBgm(0.8);
    if (S.run && S.run.over) { stopHold(); setTimeout(handleRunOver, UI.portalFade ? 0 : res.events.some((e) => e.t === 'return') ? 760 : (fxD ? fxD + 450 : 350)); return; }   // 倒れたときは命中を見せてから
    if (res.floorChanged) {
      RD.clearFx();
      stopHold(); AU.playBgm(G.dungeonBgm(S.run)); if (!UI.cover) toast('地下' + S.run.floor + '階');
      // ボスの階に着いたとき：戦いはまだ始まらない（ボスは奥の部屋の中央で待つ。曲は探索のまま）。
      // 着いた直後に戦いになるボス（33階の真大魔王バーン）は、気配の知らせを出さない（すぐムービーか戦い）
      const boss = G.F(S.run).boss, arrival = S.run.bossFight && (S.run.bossFight.engaged || S.run.bossFight.intro === 'pending');
      const am = res.events.find((e) => e.t === 'arrivalMovie');
      if (boss && !arrival && !am) setTimeout(() => toast('奥の部屋に' + D.ENEMIES[boss].name + 'の気配…', 'danger'), 700);
      if (boss) prepareBossIntro(boss);   // 登場ムービーがあれば、ここで動画の読み込みだけ始める（起動時には読まない）
      // レア敵（メタルキング）がいる階：一度だけ知らせる（階を作ったときに決まっている。読み込み直しても出し直さない）
      if (S.run.rareNotice) { S.run.rareNotice = false; save(); setTimeout(() => toast('ただならぬ気配を感じる…', 'danger'), boss ? 1600 : 900); }
      // 着くたびに流すムービー（D.ARRIVAL_MOVIES。隠しダンジョン35階の竜魔神バラン）：見たことがあっても毎回。戦いの始まり方は今までどおり（ボス部屋に入ったら）
      if (am) {
        stopAllInput();
        playStoryMovie(am.key, () => {
          UI.lockUntil = performance.now() + 300;   // スキップのタップが、そのまま方向ボタンの入力にならないように
          if (UI.S.run && boss) setTimeout(() => toast('奥の部屋に' + D.ENEMIES[boss].name + 'の気配…', 'danger'), 700);
        });
        return;
      }
    }
    // ボス部屋に初めて入った（登場ムービーのあるボス）：ダッシュ・長押し・予約を止めて、ムービーへ。戦いの開始はムービーのあと
    if (res.events.some((e) => e.t === 'bossIntro')) { stopAllInput(); playBossIntro(res.events.find((e) => e.t === 'bossIntro').boss); return; }
    // ボス部屋に入った：ダッシュ・長押し・予約を止め、ボス戦の開始を1回だけ表示し、ボス戦の曲へ（HPバーは描画側で出る）
    if (res.events.some((e) => e.t === 'bossStart')) {
      const b = res.events.find((e) => e.t === 'bossStart').boss;
      stopHold(); AU.playBgm(G.dungeonBgm(S.run));
      flash(); AU.sfx('warn'); toast((b ? D.ENEMIES[b].name : 'ボス') + 'との戦いが始まった！', 'danger');
      if (b && G.chapterOf(S.run) !== 'legacy' && !S.run.rematch && D.STORY.bossPre[b]) setTimeout(() => storyTalk('pre_' + b, D.STORY.bossPre[b]), 350);
      return;
    }
    if (res.events.some((e) => e.t === 'bossDown')) {
      const b = res.events.find((e) => e.t === 'bossDown').boss;
      // 撃破後ムービー（通常のバラン）があるときは、ムービーが終わるまで曲を止めておく（曲名だけ覚えておき、終わったら流す）
      const outro = res.events.find((e) => e.t === 'bossOutro');
      if (outro) { stopAllInput(); AU.holdBgm(true); }
      stopHold(); AU.playBgm(G.dungeonBgm(S.run));   // 撃破：探索の曲へ（大魔王バーンの1戦目のあとは続けてボス戦の曲）
      // 撃破のあと：（通常のバラン）撃破の演出 → 連れ去るムービー → 会話／（版3の30階・大魔王バーン）会話 → 連れ去るムービー → ティウの救援
      const fall = res.events.some((e) => e.t === 'vearnFall');
      const after = () => { if (fall) { if (outro) openRescue(); else playStoryMovie('vearnTaken', () => openRescue()); } };
      const post = () => { if (D.STORY.bossPost[b] && !(S.run && S.run.rematch)) storyTalk('post_' + b, D.STORY.bossPost[b], after); else after(); };
      // 撃破後ムービー（通常のバラン）：撃破の演出 → ムービー → いつもの撃破後の会話。ムービーまでの間も曲と操作は止めておく
      setTimeout(() => { flash(); toast(D.ENEMIES[b].name + 'を倒した！', 'levelup'); if (outro) setTimeout(() => playPostMovie(post), 1100); else post(); }, 500);
      return;
    }
    if (res.events.some((e) => e.t === 'finalTransform')) { stopHold(); setTimeout(() => finalCutscene(), 500); return; }
    if (res.events.some((e) => e.t === 'finalWin')) { stopHold(); AU.playBgm(G.dungeonBgm(S.run)); setTimeout(() => { flash(); if (S.run && S.run.rematch) toast(D.ENEMIES.truevearn.name + 'を倒した！', 'levelup'); else storyTalk('final_win', D.STORY.finalWin); }, 500); return; }
    // 階段などに乗ったら確認
    const ev = res.events;
    if (ev.some((e) => e.t === 'onCrack')) { stopHold(); setTimeout(() => promptCrack(), 60); }
    if (ev.some((e) => e.t === 'onStairs')) { stopHold(); setTimeout(() => promptStairs(), 60); }
    else if (ev.some((e) => e.t === 'onReturnPoint' || e.t === 'onPortal')) { stopHold(); setTimeout(() => promptReturnPoint(), 60); }
  }
  UI.doAct = doAct;

  /* たけの通常攻撃の演出：構え→踏み込み→斬撃（素手なら打撃）→元の位置へ。全体で約200ms。
   * 命中の白い点滅・ダメージの数字は斬撃に合わせて少し遅れて出す（ATK_HIT ms）。マスの位置は変わらない */
  const ATK_DUR = 200, ATK_HIT = 70;
  function handleEvents(events, action) {
    const run = UI.S.run, p = run.player;
    const isAttack = action && ((action.type === 'move' && events.some((e) => (e.t === 'hit' && e.target === 'enemy') || e.t === 'miss') && !events.some((e) => e.t === 'move'))
      || (action.type === 'attack' && events.some((e) => (e.t === 'hit' && e.target === 'enemy') || e.t === 'miss' || e.t === 'swing')));
    let atkDir = null;
    if (isAttack) {
      const [dx, dy] = G.DIRS[action.dir];
      atkDir = { dx, dy, x: p.x + dx, y: p.y + dy };
      const armed = !!G.equipped(run.bag, 'weapon');
      RD.addFx({ t: 'patk', dx, dy, dur: ATK_DUR });
      if (events.some((e) => (e.t === 'hit' && e.target === 'enemy' || e.t === 'swing') && e.x === atkDir.x && e.y === atkDir.y)) {
        RD.addFx({ t: armed ? 'slash' : 'punch', x: atkDir.x, y: atkDir.y, dx, dy, delay: 40, dur: armed ? 150 : 140 });
      }
    }
    const atkTile0 = (e) => atkDir && e.x === atkDir.x && e.y === atkDir.y;
    /* 2マス攻撃（真魔剛竜剣＋ドラゴニックオーラの盾）の斬撃：絵があれば青い斬撃を飛ばし、奥のマスの命中の表示は刃が届いた時に（ZIP slash_aura_v2）。
     * 絵が無ければ今までの「バシュン！」の文字。当たりの処理はゲーム側で1回だけ済んでいる */
    const reachEv = events.find((e) => e.t === 'reach'), slashArt = !!(reachEv && SP.fxFrames('slashLaunch') && SP.fxFrames('slashWave') && SP.fxFrames('slashHit'));
    let slashFx = null;
    if (reachEv && slashArt) {
      const d = G.DIRS[(action && action.dir) || p.dir] || [1, 0], S0 = TS.FX.SLASH;
      slashFx = RD.addFx({ t: 'slashAura', from: { x: p.x, y: p.y }, dx: d[0], dy: d[1], hits: reachEv.tiles, dur: S0.launch() + S0.wave() + 4 * S0.frame });
      AU.sfx('bolt');
    }
    const farTile = (e) => slashFx && Math.max(Math.abs(e.x - p.x), Math.abs(e.y - p.y)) >= 2 && reachEv.tiles.some((t) => t.x === e.x && t.y === e.y);
    const atkTile = (e) => atkTile0(e) || farTile(e);
    const ATKD = (e) => farTile(e) ? TS.FX.SLASH.hitAt(e, slashFx) : ATK_HIT;   // 命中の表示の遅れ（奥のマスは刃が届いた時）
    let throwD = 0;   // 投げた道具が届くまで、命中の演出を遅らせる
    let hitD = 0;     // ボスの飛ぶ技（カイザーフェニックス）が届くまで、たけへの命中の表示を遅らせる
    let held = 0;     // その間、HPゲージに出さずにおくダメージ（届いた時に減らす）
    for (const e of events) {
      switch (e.t) {
        // 投げる：道具の絵が直線に飛ぶ。命中・効果の演出は届いてから
        case 'throw': {
          const n = Math.max(1, Math.max(Math.abs(e.to.x - e.from.x), Math.abs(e.to.y - e.from.y)));
          throwD = Math.min(360, 60 + n * 40);
          RD.addFx({ t: 'thrown', from: e.from, to: e.to, id: e.id, dur: throwD });
          AU.sfx('dart');
          break;
        }
        case 'land': RD.addFx({ t: 'num', x: e.x, y: e.y, text: '落ちた', color: '#d8d0c0', small: true, delay: throwD, dur: 600 }); break;
        // 命つなぎの首飾り：光って立ち上がる。ダッシュ・連続足踏み・長押しの入力を止め、直後の連打も少しのあいだ受け付けない
        // 真魔剛竜剣＋ドラゴニックオーラの盾の2マス攻撃（仮の見た目：届いたマスに「バシュン！」。斬撃の絵はChatGPT側で用意する予定）
        // 版3の35階：決戦の前のサイたちの祈り（HP全回復・毒と拘束が治る）
        case 'prayer': { const p = UI.S.run.player; RD.addFx({ t: 'healrise', x: p.x, y: p.y, dur: 900 }); toast('{sai}たちの祈りで、HPが全回復した！', 'levelup'); break; }
        // ドラゴンの炎：吐いた所から、止まった所（壁か、最初に当たった相手）まで。当たり判定と同じ所で止める
        case 'breath': RD.addFx({ t: 'breath', from: e.from, to: e.to || e.from, hit: e.hit, dur: 420 }); AU.sfx('bolt'); break;
        case 'reach': if (!slashFx) for (const t of e.tiles) RD.addFx({ t: 'num', x: t.x, y: t.y, text: 'バシュン！', color: '#9ad8ff', small: true, dur: 600 }); break;   // 斬撃の絵が無いときだけ文字
        case 'revive':
          stopAllInput(); UI.lockUntil = performance.now() + 700;
          RD.addFx({ t: 'healrise', x: e.x, y: e.y, dur: 900 }); RD.addFx({ t: 'sparkle', x: e.x, y: e.y, color: '#ff8aa0', dur: 1100 });
          flash(); toast((e.name || '命つなぎの首飾り') + 'が光った！ 立ち上がった！', 'levelup'); AU.sfx('levelup');
          break;
        case 'hit': {
          const d = e.target === 'enemy' && atkTile(e) ? ATKD(e) : (e.target === 'enemy' ? throwD : hitD);
          RD.addFx({ t: 'num', x: e.x, y: e.y, text: String(e.n), color: e.target === 'player' ? '#ff6a6a' : '#ffffff', delay: d, dur: 650 });
          RD.addFx({ t: 'flash', x: e.x, y: e.y, target: e.target, dur: 160, delay: d });
          if (d > 100) setTimeout(() => AU.sfx(e.target === 'player' ? 'hurt' : 'hit'), d); else AU.sfx(e.target === 'player' ? 'hurt' : 'hit');
          if (e.target === 'player' && d === hitD && hitD) held += e.n;
          break;
        }
        // ミス：命中の演出は出さず「ミス」の文字だけ
        case 'miss': RD.addFx({ t: 'num', x: e.x, y: e.y, text: 'ミス', color: '#aaccff', delay: atkTile(e) ? ATKD(e) : hitD, dur: 600 }); AU.sfx('miss'); break;
        case 'kill':
          AU.sfx('kill');
          if (e.boss) RD.addFx({ t: 'bossdie', x: e.x, y: e.y, sprite: e.sprite, dur: 1500 }); // ボスの撃破：白く光って沈みながら消える
          else {
            RD.addFx({ t: 'die', x: e.x, y: e.y, sprite: e.sprite, delay: atkTile(e) ? ATKD(e) : throwD, dur: 240 });   // 通常の敵：短く消える
            if (e.exp) RD.addFx({ t: 'num', x: e.x, y: e.y, text: '+' + e.exp + ' EXP', color: '#bfe4ff', small: true, delay: 260, dur: 700 });
          }
          break;
        case 'loot': RD.addFx({ t: 'loot', x: e.x, y: e.y, delay: 320, dur: 450 }); break;
        // 回復：やわらかい緑の光が足元から上へ。実際の回復量を「+数値」で
        case 'heal':
          if (e.kind === 'cure' || e.kind === 'clear') RD.addFx({ t: 'cleanse', x: e.x, y: e.y, dur: 600 });
          if (e.kind !== 'clear') RD.addFx({ t: 'healrise', x: e.x, y: e.y, dur: 650 });
          if (e.n > 0) RD.addFx({ t: 'num', x: e.x, y: e.y, text: '+' + e.n, color: '#9effa0', dur: 750 });
          AU.sfx('heal'); break;
        // 食事：小さな湯気とあたたかい光（満腹度のゲージも光る）
        case 'eat': RD.addFx({ t: 'steam', x: e.x, y: e.y, dur: 650 }); if (e.n > 0) RD.addFx({ t: 'num', x: e.x, y: e.y, text: '満腹+' + e.n, color: '#ffd890', small: true, dur: 750 }); AU.sfx('eat'); break;
        case 'levelup': RD.addFx({ t: 'banner', x: e.x, y: e.y, text: 'LEVEL UP!', dur: 1100 }); RD.addFx({ t: 'sparkle', x: e.x, y: e.y, color: '#ffe04a', dur: 900 }); AU.sfx('levelup'); toast('レベル' + p.lvl + 'になった！', 'levelup'); break;
        case 'move': RD.noteMove(); break;
        case 'pickup': AU.sfx('pickup'); break;
        case 'gold': RD.addFx({ t: 'num', x: e.x, y: e.y, text: '+' + e.n + 'G', color: '#ffe04a' }); AU.sfx('gold'); break;
        // 杖の雷：稲妻の杖は細い青白、雷帝の杖は太い金と青白。命中したときだけ先端に電撃。何にも当たらなければ理由を表示
        case 'bolt':
          RD.addFx({ t: 'bolt2', from: { x: p.x, y: p.y }, to: e.path.length ? e.path[e.path.length - 1] : { x: p.x, y: p.y }, kind: e.kind || 'staff', hit: !!e.hit, dur: e.kind === 'king' ? 340 : 280 });
          AU.sfx('bolt');
          if (!e.hit) toast('雷は何にも当たらなかった');
          break;
        case 'fizzle': toast('杖の力が残っていない（回数0）'); AU.sfx('bump'); break;
        case 'dart': {
          // 矢・光の矢・火の玉：まず構え（のけぞって狙う。技のコマのある敵は「準備 → 発動」のコマ）、続けて矢が飛ぶ
          const sh = run.enemies.find((q) => q.x === e.from.x && q.y === e.from.y), EA = UI.ENEMY_ACT;
          const framed = sh && enemyActFx(sh, 'attack', Math.sign(e.to.x - e.from.x), EA.prep, EA.prep + EA.act);
          if (sh && !framed) RD.addFx({ t: 'aim', id: sh.id, dx: Math.sign(e.to.x - e.from.x), dy: Math.sign(e.to.y - e.from.y), dur: 220 });
          const dd = framed ? EA.prep : sh ? 120 : 0;
          // 発動のコマに切り替わると同時に、弓・手の先（muzzle）から1回だけ飛ばす（絵の発動のコマには矢・火の玉が無い）
          const sp = framed && D.ENEMIES[sh.type].sprite, mz = framed && SP.enemyMuzzle(sp, SP.enemyFlip(sp, Math.sign(e.to.x - e.from.x)));
          const from = mz ? { x: e.from.x + mz.x, y: e.from.y + mz.y } : e.from;
          RD.addFx({ t: 'dart', from, to: e.to, dur: 300, delay: dd }); AU.sfx('dart');
          hitD = Math.max(hitD, dd + 150);   // 当たり・ミスの表示は、矢が届いた時（判定はゲーム側で1回だけ済んでいる）
          break;
        }
        // 眠り：淡い紫の粒と Zzz（眠っている間は敵の頭に月のしるし）。だれもいなければ理由だけ
        case 'sleep':
          if (e.targets.length) { RD.addFx({ t: 'zzz', targets: e.targets, dur: 900, delay: throwD }); AU.sfx('sleep'); }
          else { toast('見えている敵がいない（効果なし）'); AU.sfx('bump'); }
          break;
        case 'lunge': {
          const dx = Math.sign(p.x - e.x), dy = Math.sign(p.y - e.y);
          const en = run.enemies.find((q) => q.id === e.id), EA = UI.ENEMY_ACT;
          // 通常の敵15種：技の準備のコマ → 発動のコマで踏み込む。当たりの表示は発動に合わせる（判定はゲーム側で1回だけ）
          const framed = en && enemyActFx(en, 'attack', dx, EA.prep, EA.prep + EA.act);
          RD.addFx({ t: 'lunge', id: e.id, dx, dy, dur: 140, delay: framed ? EA.prep : 0 });
          if (framed) hitD = Math.max(hitD, EA.prep);
          if (en && (en.type === 'kill' || en.type === 'kill_clone')) RD.addFx({ t: 'scythe', x: en.x, y: en.y, dx, dy, dur: 300 });   // キルバーンの鎌の弧
          break;
        }
        case 'warn':
          toast(e.msg); AU.sfx('warn');
          if (/霧/.test(e.msg)) RD.addFx({ t: 'darkfog', x: p.x, y: p.y, dur: 800 });   // ミストバーンの暗い霧
          break;
        case 'telegraph': toast(e.name ? e.name : '！' + e.msg.replace(/！$/, ''), 'danger'); AU.sfx('warn'); break;   // name：技名だけを出す技（真大魔王バーン）
        case 'blast': { const dl = blastFx(e, run, p); if (dl) hitD = Math.max(hitD, dl); break; }
        // メタルキングのイオナズン：画面全体の爆発（見た目だけ）。たけへの命中の表示（ダメージは1回だけ）は爆発が広がってから
        case 'iona': {
          const HIT = 520, f = RD.addFx({ t: 'iona', x: e.x, y: e.y, dur: 1500, hitAt: HIT });
          f.bursts = TS.FX.ionaBursts(f.seed);
          if (e.hit) { f.px = p.x; f.py = p.y; hitD = Math.max(hitD, HIT); }
          flash(true); TS.FX.shake(RD, 5, 700); AU.sfx('bolt'); setTimeout(() => AU.sfx('hit'), 260);
          toast(e.hit ? 'イオナズン！' : 'イオナズン！……届かなかった', 'danger');
          break;
        }
        // メタルキングの逃走：光に包まれて消える（この階からいなくなる。経験値なし）
        case 'form': { const fm = e.form === 'take' ? null : D.FORMS[e.form]; RD.addFx({ t: 'smoke', x: p.x, y: p.y, dur: 520 }); AU.sfx('stairs');
          toast(fm ? fm.name + 'に変身！' : '元の姿に戻った'); break; }   // 効果の説明は出さない（11月28日）
        case 'kingWarp': RD.addFx({ t: 'kingWarp', x: e.x, y: e.y, sprite: e.sprite, dur: 1200 }); AU.sfx('stairs'); toast('メタルキングは光に包まれて消えた…'); break;
        // メタルスライムが逃げた：逃走のコマ（見た目だけ）
        case 'eanim': { const en = run.enemies.find((q) => q.id === e.id); if (en) enemyActFx(en, e.kind, e.dx, UI.ENEMY_ACT.prep, UI.ENEMY_ACT.prep + UI.ENEMY_ACT.act); break; }
        // あくまのきしが盾を構えた（ポーズは render.js が e.guard で出す）
        case 'eguard': AU.sfx('bump'); break;
        case 'stance': toast(e.name || '天地魔闘の構え', 'danger'); AU.sfx('bump'); break;
        // 変身中の大技（D.FORM_MOVES）：見た目だけ。当たった敵の数字・消える演出は、技が届いた時（throwD）
        case 'pGiga': {   // ギガブレイク：たけ（竜魔神バランの姿）が突進。位置と突進のポーズは render.js がこの演出から
          const B = TS.FX.DB, n = Math.max(1, Math.max(Math.abs(e.to.x - e.from.x), Math.abs(e.to.y - e.from.y)));
          const hits = e.hits.map((h) => ({ x: h.x, y: h.y, i: Math.max(Math.abs(h.x - e.from.x), Math.abs(h.y - e.from.y)) }));
          RD.addFx({ t: 'gigaDash', id: 'p', from: e.from, to: e.to, dir: e.dir, path: e.path, hit: null, hits, n, move: B.gigaMove, dur: B.gigaMove + B.gigaHold });
          AU.sfx('bolt'); TS.FX.shake(RD, 4, 300);
          throwD = Math.max(throwD, B.gigaMove);
          break;
        }
        case 'pPhoenix': {   // カイザーフェニックス：火の鳥がたけの前から、いちばん遠い当たり（無ければ直線の端）まで飛ぶ
          const far = e.hits.reduce((m, h) => { const d = Math.max(Math.abs(h.x - e.from.x), Math.abs(h.y - e.from.y)); return d > m.d ? { d, t: h } : m; }, { d: 0, t: null });
          const to = far.t || e.end, dist = Math.max(1, Math.max(Math.abs(to.x - e.from.x), Math.abs(to.y - e.from.y)));
          const PH = UI.PHOENIX, fly = Math.max(PH.flyMin, Math.min(PH.flyMax, dist * PH.flyPerTile));
          if (SP.art.fx && SP.art.fx.kaiserPhoenix) RD.addFx({ t: 'kphoenix', from: e.from, to, dx: e.dir[0], dy: e.dir[1], gather: PH.gather, fly, dur: PH.gather + fly + PH.impact });
          else RD.addFx({ t: 'flamewave', tiles: e.tiles, dur: 520 });
          AU.sfx('bolt'); setTimeout(() => AU.sfx('bolt'), PH.gather + fly);
          throwD = Math.max(throwD, PH.gather + fly);
          break;
        }
        // 竜魔神バラン：ギガブレイクの突進（位置とポーズは render.js がこの演出から。たけへの命中の表示は、通り抜けた時）
        case 'gigaBreak': {
          const B = TS.FX.DB, n = Math.max(1, e.path.length), hitI = e.hit ? e.path.findIndex((t) => t.x === e.hit.x && t.y === e.hit.y) + 1 : 0;
          RD.addFx({ t: 'gigaDash', id: e.id, from: e.from, to: e.to, dir: e.dir, path: e.path, hit: e.hit, hitI, move: B.gigaMove, dur: B.gigaMove + B.gigaHold });
          AU.sfx('bolt'); TS.FX.shake(RD, 4, 300);
          if (e.hit) hitD = Math.max(hitD, Math.round(B.gigaMove * hitI / n));
          break;
        }
        // 竜魔神バラン：ギガブレイク（なぎ払い）。たけへの命中の表示は振り抜いた時。押された移動は描画側の補間で見える
        case 'gigaSweep': {
          const B = TS.FX.DB, b = run.enemies.find((q) => q.id === e.id);
          if (b) RD.addFx({ t: 'gigaSweep', id: e.id, c: { x: b.x, y: b.y }, tiles: e.tiles, hit: e.hit, dir: e.dir, dur: B.sweepDur });
          AU.sfx('bolt'); TS.FX.shake(RD, 4, 280);
          if (e.hit) hitD = Math.max(hitD, B.sweepHit);
          break;
        }
        // 竜魔神バラン：竜闘気の始まり（足元の輪）・終わり（炎がはじける）。まとっている間の炎は render.js が e.dora で出す
        case 'dora': { const b = run.enemies.find((q) => q.id === e.id); if (b) RD.addFx({ t: 'doraStart', x: b.x, y: b.y, dur: 520 }); toast(e.name || '竜闘気', 'danger'); AU.sfx('warn'); break; }
        case 'doraEnd': { const b = run.enemies.find((q) => q.id === e.id); if (b) RD.addFx({ t: 'doraBurst', x: b.x, y: b.y, dur: 520 }); AU.sfx('bump'); break; }   // 天地魔闘の構え：技名だけ（構えのポーズと光は render.js が e.stance で出す）
        case 'steal': {
          // おどるほうせき：盗む動作のコマを、逃げる前の場所に残して見せる（盗みはゲーム側で1回だけ済んでいる）
          const th = e.id !== undefined && { id: e.id, x: e.from.x, y: e.from.y, type: (run.enemies.find((q) => q.id === e.id) || {}).type || 'thief' };
          if (th) enemyActFx(th, 'steal', Math.sign(e.x - th.x), UI.ENEMY_ACT.prep, UI.ENEMY_ACT.prep + 280);
          RD.addFx({ t: 'num', x: e.x, y: e.y, text: '-' + e.n + 'G', color: '#ffb0b0' }); toast(e.n + 'G 盗まれた！', 'danger'); AU.sfx('hurt'); break;
        }
        case 'summon': {
          const m = run.enemies.find((q) => q.x === e.x && q.y === e.y);
          // キルバーン・ミストバーンの分身：残像が現れる。ほかは赤い光
          if (m && D.ENEMIES[m.type].clone) RD.addFx({ t: 'afterimage', x: e.x, y: e.y, sprite: D.ENEMIES[m.type].sprite, dur: 500 });
          else RD.addFx({ t: 'sparkle', x: e.x, y: e.y, color: '#ff8a8a', dur: 600 });
          AU.sfx('warn'); break;
        }
        case 'enemyHeal':
          // 仲間を回復した敵：回復のコマがあれば「準備 → 発動」。無ければ（まほうつかい：発動のコマは火の玉）準備のコマだけ
          if (e.by !== undefined) { const hl = run.enemies.find((q) => q.id === e.by); if (hl && !enemyActFx(hl, 'heal', Math.sign(e.x - hl.x), UI.ENEMY_ACT.prep, UI.ENEMY_ACT.prep + UI.ENEMY_ACT.act)) enemyActFx(hl, 'attack', Math.sign(e.x - hl.x), 420, 420); }
          RD.addFx({ t: 'num', x: e.x, y: e.y, text: '+' + e.n, color: '#9effa0', delay: throwD }); RD.addFx({ t: 'sparkle', x: e.x, y: e.y, color: '#9effa0', dur: 600, delay: throwD }); break;
        // 雷鳴の巻物：見えている敵それぞれに空から雷
        case 'fire':
          if (e.targets.length) { RD.addFx({ t: 'thunder', targets: e.targets, dur: 520 }); flash(true); AU.sfx('bolt'); }
          else { toast('見えている敵がいない（雷は空に消えた）'); AU.sfx('bump'); }
          break;
        // 鈍足の粉：粉が対象へ飛び、紫の粉が広がる（鈍足の間は砂時計のしるし）
        case 'slow':
          if (e.thrown) e.targets.forEach((q) => RD.addFx({ t: 'sparkle', x: q.x, y: q.y, color: '#c8a0ff', dur: 700, delay: throwD }));
          else RD.addFx({ t: 'powder', from: { x: p.x, y: p.y }, targets: e.targets, dur: 700 });
          AU.sfx('sleep');
          if (!e.targets.length) toast('見えている敵がいない（粉は風に消えた）');
          break;
        // けむり玉：元の場所と着いた場所に煙
        case 'warp': if (e.from) RD.addFx({ t: 'smoke', x: e.from.x, y: e.from.y, dur: 520, delay: throwD }); if (e.to) RD.addFx({ t: 'smoke', x: e.to.x, y: e.to.y, dur: 520, delay: 120 }); AU.sfx('stairs'); break;
        case 'bagFull': toast('バッグがいっぱい！'); break;
        case 'monsterHouse': toast('モンスターハウスだ！', 'danger'); AU.sfx('warn'); break;
        case 'bossDown': case 'finalWin': for (let i = 0; i < 4; i++) RD.addFx({ t: 'sparkle', x: p.x + (i % 2 ? 2 : -2), y: p.y + (i < 2 ? 1 : -1), color: '#ffe080', dur: 1200 }); AU.sfx('levelup'); break;
        case 'finalTransform': AU.sfx('warn'); break;
        case 'stairs': AU.sfx('stairs'); if (!UI.cover) flash(); break;
        case 'reveal': RD.addFx({ t: 'reveal', x: p.x, y: p.y, dur: 700 }); AU.sfx('heal'); break;
        // 気配察知：たけから赤い輪が広がる（敵の印は地図に出る）
        case 'sense': RD.addFx({ t: 'reveal', x: p.x, y: p.y, dur: 700, color: '#ff8a6a' }); AU.sfx('warn'); toast('敵の気配が地図に出た（この階にいる間）'); break;
        // 商人の呼鈴：この階のどこかに旅商人が現れた（すぐには取引画面を開かない。探して会いに行く）
        case 'merchantCalled': AU.sfx('levelup'); toast('チリン…この階のどこかに旅商人が現れた！'); break;
        // 帰還（成立したときだけ）：足元に青緑の魔法陣と光の柱 → 村へ
        case 'return': if (UI.portalFade) break;   // 帰還口：演出は portalReturn で済んでいる
          RD.addFx({ t: 'circle', x: e.x !== undefined ? e.x : p.x, y: e.y !== undefined ? e.y : p.y, dur: 720 }); AU.sfx('return'); break;
        case 'portal': RD.portalShown = run.portal && { key: run.seed + ':' + run.floor + ':' + run.portal.x + ',' + run.portal.y, t0: performance.now() + throwD }; AU.sfx('levelup'); toast('帰還口が開いた！', 'levelup'); break;
        default: break;
      }
    }
    return { hitD, held };   // 飛ぶ技が届くまでの時間（0：なし）と、その間HPゲージに出さないダメージ
  }

  /* 予告していた攻撃の発動。演出は予告と同じマス（e.tiles）の上だけに出し、安全なマスを隠さない。
   * 画面の揺れは強い技（クロコダインの斧・真大魔王バーンのカラミティエンド・ウォール）だけ、控えめに。 */
  /* カイザーフェニックスの間合い（ms）：光が集まる gather → 飛ぶ fly（距離で変わる：1マス flyPerTile、flyMin〜flyMax）→ 当たる閃光 impact。
   * 全体でおよそ0.8〜1.2秒（調整値） */
  UI.PHOENIX = { gather: 320, flyPerTile: 95, flyMin: 300, flyMax: 560, impact: 260 };
  /* 通常の敵15種の技のコマ（js/assets.js の enemySheets）。kind がその敵の技のコマの種類と合うときだけ演出を足し、true を返す。
   * 見た目だけ：ターン・ダメージ・回復・盗みの判定は足さない（ゲーム側で1回だけ済んでいる）。prep：準備のコマの長さ、dur：全体（ミリ秒）。
   * dx：相手のいる横の向き（-1 左・1 右・0）。絵の向きと反対なら左右を反転して描く */
  UI.ENEMY_ACT = { prep: 140, act: 160, blast: 360 };
  function enemyActFx(en, kind, dx, prep, dur) {
    const sprite = D.ENEMIES[en.type] && D.ENEMIES[en.type].sprite, ES = SP.art.enemySheet && SP.art.enemySheet[sprite];
    if (!ES || ES.kind !== kind || en.boss) return false;
    RD.addFx({ t: 'eact', id: en.id, x: en.x, y: en.y, sprite, prep, dur, flip: SP.enemyFlip(sprite, dx) });
    return true;
  }
  function blastFx(e, run, p) {
    const FXm = TS.FX, tiles = e.tiles || [];
    const b = e.id !== undefined && run.enemies.find((q) => q.id === e.id);
    if (b && e.fx !== 'doruora') RD.addFx({ t: 'lunge', id: b.id, dx: Math.sign(p.x - b.x), dy: Math.sign(p.y - b.y), dur: 160 });   // ドルオーラ：バランは動かない
    if (b && !b.boss) enemyActFx(b, 'attack', Math.sign(p.x - b.x) || (G.DIRS[b.dir] || [0])[0], 0, UI.ENEMY_ACT.blast);   // 予告した大技の発動：発動のコマ
    switch (e.fx) {
      case 'axe': // クロコダイン：重い斧の振り下ろし、衝撃、土煙
        RD.addFx({ t: 'impact', tiles, center: tiles[tiles.length - 1] || null, dur: 420 }); RD.addFx({ t: 'dust', tiles, dur: 650 });
        FXm.shake(RD, 3, 280); AU.sfx('hit'); return;
      case 'rush': RD.addFx({ t: 'dust', tiles, dur: 600 }); AU.sfx('hit'); return;
      case 'sword': // バラン：鋭い剣閃
        RD.addFx({ t: 'swordflash', tiles, dur: 360 }); AU.sfx('bolt'); return;
      case 'bind': // ミストバーン：闇の糸
        RD.addFx({ t: 'darkfog', x: b ? b.x : p.x, y: b ? b.y : p.y, dur: 600 });
        if (tiles.some((t) => t.x === p.x && t.y === p.y) && p.bound > 0) RD.addFx({ t: 'chains', x: p.x, y: p.y, dur: 700 });
        AU.sfx('sleep'); return;
      case 'firebird': {   // 大魔王バーン：カイザーフェニックス（火の鳥の絵が飛ぶ。絵が無ければ今までの炎の帯）
        if (!(SP.art.fx && SP.art.fx.kaiserPhoenix) || !b || !tiles.length) { RD.addFx({ t: 'flamewave', tiles, dur: 520 }); AU.sfx('bolt'); return 0; }
        // 当たる所：たけが列の上ならたけ、外れなら列の端（当たりはゲーム側で決まっている。見た目で広げない）
        const onLine = tiles.some((t) => t.x === p.x && t.y === p.y), to = onLine ? { x: p.x, y: p.y } : tiles[tiles.length - 1];
        const dist = Math.max(Math.abs(to.x - b.x), Math.abs(to.y - b.y));
        const PH = UI.PHOENIX, fly = Math.max(PH.flyMin, Math.min(PH.flyMax, dist * PH.flyPerTile));
        RD.addFx({ t: 'kphoenix', from: { x: b.x, y: b.y }, to, dx: Math.sign(to.x - b.x), dy: Math.sign(to.y - b.y), gather: PH.gather, fly, dur: PH.gather + fly + PH.impact });
        AU.sfx('bolt');
        setTimeout(() => AU.sfx('bolt'), PH.gather + fly);   // 当たる音
        return PH.gather + fly;   // 命中の数字・点滅はこの時間に合わせる
      }
      // 爆弾岩の自爆：まわりへの爆発
      case 'explode': RD.addFx({ t: 'impact', tiles, center: tiles[tiles.length - 1] || null, color: '#ffb040', dur: 460 }); FXm.shake(RD, 4, 300); AU.sfx('hit'); return;
      /* 竜魔神バランのドルオーラ：両手の渦 → 竜の頭が太い青い尾を引いて飛ぶ → 爆発（FX.draw.dbDoruora）。届く所はたけ（当たり）か直線の端。
       * 命中の数字は頭が届いた時に出す（判定はゲーム側で1回だけ）。絵が読めなければ青い光の帯 */
      case 'doruora': {
        if (!b || !tiles.length || !(SP.art.fx && SP.art.fx.db_doruora_head_0)) { RD.addFx({ t: 'flamewave', tiles, color: '#60b0ff', dur: 560 }); FXm.shake(RD, 3, 260); AU.sfx('bolt'); return 0; }
        const to = tiles.some((t) => t.x === p.x && t.y === p.y) ? { x: p.x, y: p.y } : tiles[tiles.length - 1];
        const B = TS.FX.DB, fly = Math.max(B.doruoraFlyMin, Math.max(Math.abs(to.x - b.x), Math.abs(to.y - b.y)) * B.doruoraPerTile);
        RD.addFx({ t: 'dbDoruora', id: b.id, from: { x: b.x, y: b.y }, to, dx: Math.sign(tiles[0].x - b.x), dy: Math.sign(tiles[0].y - b.y), gather: B.doruoraGather, fly, dur: B.doruoraGather + fly + B.doruoraBurst });
        AU.sfx('bolt'); setTimeout(() => { AU.sfx('hit'); FXm.shake(RD, 4, 280); }, B.doruoraGather + fly);
        return B.doruoraGather + fly;
      }
      case 'doomflame': RD.addFx({ t: 'flamewave', tiles, color: '#c8306a', dur: 560 }); AU.sfx('bolt'); return;   // 真大魔王：滅びの炎
      // 真大魔王バーン：カラミティエンド（まわり1マス）・カラミティウォール（まわり3マス）。正式の演出の絵は後で届く予定（それまでの仮）
      // 真大魔王バーンの技：ChatGPT の演出のコマ（assets/fx/truevearn/。FX.draw.vfxFrames）。コマが読めないときだけ、コードで描く仮の演出（cslash・cwall・ccounter）。二重には描かない
      case 'calamityEnd': if (!b) break;
        if (SP.fxFrames('calamityEnd')) RD.addFx({ t: 'vfxFrames', frames: 'calamityEnd', tiles, c: { x: b.x, y: b.y }, size: 3.6, dy: -0.1, dur: 4 * 120 });
        else RD.addFx({ t: 'cslash', tiles, c: { x: b.x, y: b.y }, dur: 560 });
        FXm.shake(RD, 4, 300); AU.sfx('hit'); return;
      case 'calamityWall': if (!b) break;
        if (SP.fxFrames('calamityWall')) RD.addFx({ t: 'vfxFrames', frames: 'calamityWall', tiles, c: { x: b.x, y: b.y }, size: 7, dy: 0, dur: 4 * 120 });
        else RD.addFx({ t: 'cwall', tiles, c: { x: b.x, y: b.y }, step: 110, rise: 260, dur: 110 * 2 + 260 * 1.6 });
        FXm.shake(RD, 4, 420); AU.sfx('bolt'); return;
      case 'stanceCounter': if (!b) break;   // 天地魔闘の構えの反撃：01 → 02 → 03（00 は構えの間の光）
        if (SP.fxFrames('tenchiMato')) RD.addFx({ t: 'vfxFrames', frames: 'tenchiMato', from: 1, c: { x: b.x, y: b.y }, size: 3.4, dy: -0.35, flash: true, dur: 3 * 140 });
        else RD.addFx({ t: 'ccounter', c: { x: b.x, y: b.y }, p: { x: p.x, y: p.y }, dur: 480 });
        FXm.shake(RD, 6, 320); AU.sfx('hit'); return;
      case 'palm': // 真大魔王バーン：速く重い打撃と強い衝撃
        RD.addFx({ t: 'impact', tiles, center: b ? { x: b.x, y: b.y } : null, color: '#ffb0f0', dur: 380 });
        FXm.shake(RD, 4, 300); AU.sfx('hit'); return;
      default: break;
    }
    if (e.id === undefined && tiles.length && tiles[0].kind !== undefined) {
      // 床の危険の発動：種類ごとに分けて出す（炎は上へ舞う火の粉、氷はひし形のかけら、罠は×の破裂、雷は落雷）
      const by = {};
      for (const t of tiles) (by[t.kind] = by[t.kind] || []).push(t);
      /* フレイザードの床の技 v2（試写中。D.HAZARD_FX_V2）：判定は今までどおり、0になったターンの終わりに全部のマスで1回だけ（ゲーム側）。
       * 見た目：氷は一斉に、炎は印を描いた時点のフレイザードの位置（e.from）に近いマスから順に。たけへの命中の表示は、たけのマスで大きく噴き出すコマに合わせ、それまで次の入力を待たせる */
      if (D.HAZARD_FX_V2 && (by.fire || by.ice) && SP.fxFrames('freyIce') && SP.fxFrames('freyFire')) {
        const FR = TS.FX.FREY, boss = run.enemies.find((q) => q.boss), from = e.from || boss || p, dist = (t) => Math.max(Math.abs(t.x - from.x), Math.abs(t.y - from.y));
        let hd = 0;
        for (const [kind, list] of [['ice', by.ice], ['fire', by.fire]]) {
          if (!list) continue;
          const d0 = Math.min(...list.map(dist)), delays = list.map((t) => kind === 'fire' ? (dist(t) - d0) * FR.fireStep : 0);
          RD.addFx({ t: 'freyFloor', frames: kind === 'fire' ? 'freyFire' : 'freyIce', tiles: list, delays, dur: Math.max(...delays) + FR.total() });
          const i = list.findIndex((t) => t.x === p.x && t.y === p.y); if (i >= 0) hd = Math.max(hd, delays[i] + FR.hitAt());
        }
        if (by.ice) TS.FX.shake(RD, 3, 220);
        AU.sfx('bolt');
        return hd;
      }
      if (by.fire) RD.addFx({ t: 'embers', tiles: by.fire, dur: 560 });
      if (by.ice) RD.addFx({ t: 'shards', tiles: by.ice, dur: 560 });
      if (by.trap) RD.addFx({ t: 'trapburst', tiles: by.trap, dur: 480 });
      if (by.bolt) RD.addFx({ t: 'boltstrike', tiles: by.bolt, dur: 420 });
      AU.sfx('bolt');
      return;
    }
    if (tiles.length) RD.addFx({ t: 'burst', tiles, kind: e.kind || 'boss', dur: 420 });
    AU.sfx('bolt');
  }

  function updateHud() {
    const run = UI.S.run;
    if (!run) return;
    const p = run.player;
    $('h-floor').textContent = run.trial ? D.TRIAL.name : '地下' + run.floor + '階';
    $('h-lv').textContent = 'Lv' + p.lvl;
    // 飛ぶ技が届くまでは、当たる前のHPを出す（UI.hpHold）
    const hpNow = UI.hpHold && performance.now() < UI.hpHold.until ? UI.hpHold.hp : p.hp;
    $('h-hp').textContent = Math.max(0, hpNow) + '/' + p.maxhp;
    const r = Math.max(0, hpNow) / p.maxhp;
    const bar = $('h-hpbar');
    bar.style.width = (r * 100) + '%';
    bar.className = r <= 0.3 ? 'low' : r <= 0.6 ? 'mid' : '';
    // HPゲージの反応：減ったら少し揺れて赤く光り、減った分が遅れて縮む。増えたら緑に光る（同じ探索・同じ階の中だけ）
    const key = run.seed + ':' + run.floor, wrap = bar.closest('.hpwrap'), ghost = $('h-hpghost');
    if (UI.hudKey === key && UI.hudHp !== undefined && hpNow !== UI.hudHp) {
      const cls = hpNow < UI.hudHp ? 'hurt' : 'healed';
      wrap.classList.remove('hurt', 'healed'); void wrap.offsetWidth; wrap.classList.add(cls);
      clearTimeout(UI.hudTimer); UI.hudTimer = setTimeout(() => wrap.classList.remove('hurt', 'healed'), 420);
      if (cls === 'hurt') { ghost.style.transition = 'none'; ghost.style.width = (Math.max(0, UI.hudHp) / p.maxhp * 100) + '%'; void ghost.offsetWidth; ghost.style.transition = ''; }
    }
    ghost.style.width = (r * 100) + '%';
    UI.hudKey = key; UI.hudHp = hpNow;
    // 満腹度が増えたらゲージを光らせる（食事）
    if (UI.hudFood !== undefined && UI.hudKey === key && p.hunger > UI.hudFood) { const fw = $('h-foodbar').closest('.foodwrap'); if (fw) { fw.classList.remove('healed'); void fw.offsetWidth; fw.classList.add('healed'); setTimeout(() => fw.classList.remove('healed'), 600); } }
    UI.hudFood = p.hunger;
    $('h-food').textContent = p.hunger;
    const fb = $('h-foodbar'); fb.style.width = Math.max(0, Math.min(100, p.hunger / D.PLAYER.maxHunger * 100)) + '%';
    fb.className = p.hunger <= 10 ? 'low' : p.hunger <= 30 ? 'mid' : '';
    $('h-status').textContent = p.poison ? '毒' + p.poison : '';
    $('h-food').className = p.hunger <= 10 ? 'hungry' : '';
    $('h-atk').textContent = G.playerAtk(run);
    $('h-def').textContent = G.playerDef(run);
    $('h-gold').textContent = run.runGold;
    const hot = G.onStairs(run) || G.onReturnPoint(run) || G.onPortal(run) || G.onCrack(run) || !!G.itemAt(run, p.x, p.y);
    $('b-foot').classList.toggle('hot', hot);
  }

  function pushLog() {
    const run = UI.S.run;
    if (!run) return;
    const lines = run.log.slice(-2);
    $('log-lines').innerHTML = lines.map((l, i) => `<div class="${i === lines.length - 1 ? 'new' : ''}">${logHtml(l)}</div>`).join('');
  }
  /* メッセージの数字を色でも強調：たけが受けたダメージは赤、回復は緑、それ以外（敵へのダメージなど）は金色。
   * 画面の下の欄では（ ）の中の補足を省いて短くする（全文は「履歴」で読める） */
  function logHtml(l, full) {
    let t = full ? l : l.replace(/（[^）]*）/g, '');
    const cls = /\{take\}は\d+のダメージ|\{take\}は.*ダメージ|毒で/.test(t) ? 'n-hurt' : /回復/.test(t) ? 'n-heal' : 'n-dmg';
    return esc(t).replace(/(\d+)/g, `<b class="${cls}">$1</b>`);
  }
  function showLog() {
    const run = UI.S.run;
    modal({ title: 'メッセージ履歴', html: run.log.slice().reverse().map((l) => `<div>${logHtml(l, true)}</div>`).join(''), buttons: [{ label: '閉じる' }] });
  }

  function promptStairs() {
    if (!UI.S.run || UI.modals.length || !G.onStairs(UI.S.run)) return;
    const f = UI.S.run.floor;
    const run = UI.S.run, F1 = G.F(run, f + 1), F0 = G.F(run, f);
    const nextBoss = F1.boss;
    const bossWarn = nextBoss ? `<div class="warnbox">この先は「${G.areaName(F1)}」。${D.ENEMIES[nextBoss].name}が待っています。HPと道具を整えてから進もう。</div>` : '';
    const region = G.areaName(F1) !== G.areaName(F0) && !nextBoss ? `<p class="note">この先は「${G.areaName(F1)}」。</p>` : '';
    modal({ title: '階段', html: `<p>下へ続く階段がある。地下${f + 1}階へ降りますか？</p>${bossWarn}${region}<p class="note">降りなかった場合も「足元」ボタンからいつでも降りられます。</p>`, buttons: [
      { label: 'まだ探索する' },
      { label: '降りる', cls: 'primary', onClick: () => { setTimeout(() => doDescend(), 0); } },
    ] });
  }
  function doDescend() {
    UI.lockUntil = 0;
    const ab = arrivalMovieNext();
    if (!ab) { doAct({ type: 'descend' }); return; }
    // 33階の真大魔王バーン：32階を黒へ暗転（曲も下げる）→ 黒のまま降りる → 登場ムービー（movieOverlay が黒を引き継ぐ）
    const FD = UI.MOVIE_FADE;
    stopAllInput(); prepareBossIntro(ab);
    AU.holdBgm(true, FD.out / 1000);
    cover(FD.out);
    UI.lockUntil = performance.now() + FD.out + 200;
    setTimeout(() => {
      UI.lockUntil = 0;
      doAct({ type: 'descend' });
      if (!UI.movie) { AU.holdBgm(false); uncover(UI.MOVIE_FADE.reveal); }   // ムービーにならなかった（降りられなかった等）：黒を外して元へ
    }, FD.out);
  }
  function promptReturnPoint() {
    const run = UI.S.run;
    if (!run || UI.modals.length) return;
    const portal = G.onPortal(run);
    if (!portal && !G.onReturnPoint(run)) return;
    const orb = run.bag.some((i) => i.id === 'wish_orb');
    const html = portal
      ? `<p>光る帰還口だ。村へ帰りますか？</p>${run.floorItems.some((f) => f.item && G.F(run).boss) ? '<div class="warnbox">まだ拾っていない品（ボスの報酬など）があります！</div>' : ''}`
      : `<p>帰還の祠がある。ここから村へ帰れます。</p><p>持ち物 ${run.bag.length}個・探索中のお金 ${run.runGold}G を持ち帰れます。</p><p class="note">先に進めば、もっと良いお宝があるかもしれません。帰還の巻物は残ります（帰還すると消えます）。</p>`;
    modal({ title: portal ? '帰還口' : '帰還の祠', html, buttons: [
      { label: portal ? 'まだ残る' : '先に進む' },
      { label: '村へ帰る', cls: 'primary', onClick: () => { setTimeout(() => { if (portal) { portalReturn(); return; } UI.lockUntil = 0; doAct({ type: 'returnHome' }); }, 0); } },
    ] });
  }
  /* 帰還口（金の魔法陣）から帰る演出：0〜0.25秒 魔法陣が明るく → 0.25〜0.65秒 光の柱・たけが薄くなる → 0.65〜0.95秒 暗転 →
   * 今までの帰還の処理（returnHome を1回だけ）→ 村で0.35秒かけて明るく。演出の間は入力を受けない（敵・満腹度も進まない）。
   * 帰還の処理はここから1回だけ呼ぶ（描画ループからは呼ばない）。途中で読み込み直しても、まだ帰っていないので帰還口の上に立ったまま */
  UI.PORTAL_GO = { pillar: 250, dark: 650, end: 950, fadeIn: 350 };
  function portalReturn() {
    const run = UI.S.run, P = UI.PORTAL_GO;
    if (!run || run.over || UI.portalGoing || !G.onPortal(run)) return;
    UI.portalGoing = true;
    stopHold();
    UI.lockUntil = performance.now() + 60000;
    closeAllModals();
    RD.addFx({ t: 'portalgo', dur: P.end + 200 });
    AU.sfx('return');
    cover(P.end - P.dark, P.dark);   // すぐ透明な覆いで操作を止め、0.65秒から暗くする
    setTimeout(() => {
      UI.lockUntil = 0;
      UI.portalFade = true;
      doAct({ type: 'returnHome' });
      if (!UI.S.run || !UI.S.run.over) { UI.portalGoing = false; UI.portalFade = false; RD.clearFx(); uncover(P.fadeIn); }   // 帰れなかった（念のため）：元に戻す
    }, P.end);
  }

  function footAction() {
    const run = UI.S.run;
    if (!run || UI.modals.length) return;
    if (G.onStairs(run)) return promptStairs();
    if (G.onCrack(run)) return promptCrack();
    if (G.onReturnPoint(run) || G.onPortal(run)) return promptReturnPoint();
    const f = G.itemAt(run, run.player.x, run.player.y);
    if (f) {
      if (f.gold) { doAct({ type: 'pickup' }); return; }
      footItemMenu(f);
      return;
    }
    toast('足元には何もない');
  }

  /* 足元の道具：名前と説明、できる操作（拾う・使う）を出す。使うときはバッグに入れずに床の1個を使う。
   * 向きを選ぶ道具は、向きを決めるまで使わない（やめるとターンも道具も減らない）。使えない種類には「使う」を出さない */
  function footItemMenu(f) {
    const run = UI.S.run, it = f.item, d = G.def(it), full = run.bag.length >= D.BAG_SIZE;
    const useFloor = (dir) => { closeAllModals(); UI.lockUntil = 0; doAct({ type: 'useFloor', uid: it.uid, dir }); };
    const buttons = [{ label: 'やめる' }];
    if (!full) buttons.push({ label: '拾う（1ターン）', onClick: () => { closeAllModals(); UI.lockUntil = 0; doAct({ type: 'pickup' }); } });
    if (G.canUseFromFloor(run)) {
      if (d.type === 'staff') buttons.push({ label: 'その場でふる（向きを選ぶ）', cls: 'primary', onClick: () => { setTimeout(() => pickDir((dir) => useFloor(dir)), 0); } });
      else if (d.type === 'return') buttons.push({ label: 'その場で使う', cls: 'primary', onClick: () => { setTimeout(() => confirmBox('帰還の巻物', '<p>足元の帰還の巻物を使って村へ帰りますか？</p>', '帰る', () => useFloor(), 'やめる'), 0); } });
      else buttons.push({ label: 'その場で' + USE_LABEL[d.type], cls: 'primary', onClick: () => useFloor() });
    }
    if (G.canThrow(it).ok) buttons.push({ label: '投げる', onClick: () => { setTimeout(() => pickDir((dir) => { closeAllModals(); UI.lockUntil = 0; doAct({ type: 'throw', uid: it.uid, dir, fromFloor: true }); }, throwOpts(it)), 0); } });
    const html = `<div class="detail-head"><img src="${SP.iconURL(d)}" alt=""><div><b>${esc(G.itemName(it))}</b></div></div><p>${esc(d.desc)}</p>` +
      (full ? `<p class="warnbox">バッグがいっぱい（${D.BAG_SIZE}個）で拾えません。${G.canUseFromFloor(run) ? 'その場で使う・' : ''}投げることはできます。</p>` : '') +
      (G.canUseFromFloor(run) ? '<p class="note">「その場で使う」はバッグに入れずに足元の1個を使います。</p>' : '');
    modal({ title: '足元', html, buttons });
  }

  // ---- 道具 ----
  function openItems() {
    const run = UI.S.run;
    if (!run || run.over || UI.modals.length) return;
    stopHold();
    const h = modal({ title: '道具', right: `${run.bag.length}/${D.BAG_SIZE}`, buttons: [
      { label: '整理', keep: true, onClick: () => { sortList(run.bag); render(); } },
      { label: '閉じる' }] });
    function render() {
      let html = '<p class="note">道具を見ている間は時間が進みません。「整理」もターンを使いません。</p><div class="list">';
      if (!run.bag.length) html += '<p>何も持っていない。</p>';
      for (const it of run.bag) html += itemRow(it, '');
      h.body.innerHTML = html + '</div>';
      // 選んだ品は表示位置ではなく uid で特定する（並び替えても取り違えない）
      h.body.querySelectorAll('.row').forEach((r) => r.addEventListener('click', () => {
        AU.sfx('tap');
        const it = run.bag.find((i) => i.uid === +r.dataset.uid);
        if (it) itemDetail(it, h);
      }));
    }
    render();
  }
  // 整理：種類順の安定した並び替え。数・強化値・装備・貸出などは変えない
  function sortList(list) {
    G.sortItems(list);
    AU.sfx('pickup');
    save();
    if (UI.screen === 'village') updateVillageHud();
  }

  // 使える消耗品の種類と、そのボタンの表示（ここにない種類は「置く」だけ）
  const USE_LABEL = { heal: '使う（1ターン）', food: '食べる（1ターン）', sleep: 'たく（1ターン）', map: '読む（1ターン）', sense: '読む（1ターン）',
    slow: 'まく（1ターン）', warp: '使って逃げる（1ターン）', fire: '読む（1ターン）', cure: '使う（1ターン）', clear: 'たく（1ターン）', bell: '鳴らす（1ターン）' };
  UI.USE_LABEL = USE_LABEL;
  function itemDetail(it, listModal) {
    const d = G.def(it);
    const buttons = [{ label: '戻る' }];
    const trialLock = !!(UI.S.run && UI.S.run.trial);   // 最後の試練の間：使えるのは回復薬だけ・投げられない
    const finish = (action) => { closeAllModals(); UI.lockUntil = 0; doAct(action); };
    if (d.type === 'weapon' || d.type === 'shield' || d.type === 'accessory') buttons.push({ label: it.eq ? '外す（1ターン）' : '装備する（1ターン）', cls: 'primary', onClick: () => finish({ type: 'equip', uid: it.uid }) });
    else if (trialLock && d.type !== 'heal') { /* 使えない */ }
    else if (d.type === 'staff') buttons.push({ label: 'ふる（向きを選ぶ）', cls: 'primary', onClick: () => { setTimeout(() => pickDir((dir) => finish({ type: 'use', uid: it.uid, dir })), 0); } });
    else if (d.type === 'return') buttons.push({ label: '使う', cls: 'primary', onClick: () => { setTimeout(() => confirmReturnScroll(it), 0); } });
    else if (USE_LABEL[d.type]) buttons.push({ label: USE_LABEL[d.type], cls: 'primary', onClick: () => finish({ type: 'use', uid: it.uid }) });
    if (G.def(it).type !== 'orb' && !trialLock) buttons.push({ label: it.eq ? '投げる（装備中）' : '投げる', onClick: () => {
      if (it.eq) { setTimeout(() => info('投げられません', '<p>' + esc(G.itemName(it)) + 'は装備中です。外してから投げてください。</p>'), 0); return; }
      setTimeout(() => pickDir((dir) => finish({ type: 'throw', uid: it.uid, dir }), throwOpts(it)), 0);
    } });
    buttons.push({ label: '置く（1ターン）', onClick: () => {
      const run = UI.S.run;
      if (G.itemAt(run, run.player.x, run.player.y) || G.onStairs(run) || G.onCrack(run) || G.onReturnPoint(run) || G.onPortal(run)) { setTimeout(() => info('置けません', 'ここには置けません。'), 0); return; }
      finish({ type: 'drop', uid: it.uid });
    } });
    modal({ title: esc(G.itemName(it)), html: detailHtml(it) + (trialLock && d.type !== 'heal' && !['weapon', 'shield', 'accessory'].includes(d.type) ? '<p class="note">' + D.TRIAL.name + 'では、回復薬しか使えません。</p>' : ''), buttons });
  }

  // 投げる道具の説明（向きを選ぶ画面に出す）
  const THROW_NOTE = { sleep: '当たった敵を眠らせる', slow: '当たった敵の動きを鈍くする', heal: '当たった敵のHPを回復してしまう', warp: '当たった敵を離れた部屋へ飛ばす（ボスには効かない）',
    weapon: '武器の強さに応じたダメージ', small: '小さなダメージ' };
  function throwOpts(it) {
    const d = G.def(it), k = G.throwKind(d);
    let note = '投げると：' + THROW_NOTE[k] + '。直線上の最初の敵に当たる（' + D.THROW.range + 'マスまで）。当たると道具はなくなる。';
    if (d.type === 'staff') note += '<br>杖は投げても雷は出ない（「ふる」と別）。';
    if (['map', 'sense', 'fire', 'return'].includes(d.type)) note += '<br>巻物は投げても読んだ効果は出ない。';
    if (d.type === 'accessory') note += '<br>アクセサリーの効果は出ない。';
    return { title: '投げる向き', note };
  }
  function pickDir(cb, opts) {
    const run = UI.S.run;
    opts = opts || { title: '雷を飛ばす向き' };
    const h = modal({ title: opts.title, html: `${opts.note ? '<p>' + opts.note + '</p>' : ''}<p class="note">今の向き：${G.DIR_NAMES[run.player.dir]}（斜めにも${opts.note ? '投げられます' : '撃てます'}）。「やめる」なら道具もターンも減りません。</p><div class="dir-pick">
      <button data-d="upleft">◤</button><button data-d="up">▲</button><button data-d="upright">◥</button>
      <button data-d="left">◀</button><button data-d="${run.player.dir}" class="primary">今の向き</button><button data-d="right">▶</button>
      <button data-d="downleft">◣</button><button data-d="down">▼</button><button data-d="downright">◢</button></div>`, buttons: [{ label: 'やめる' }] });
    let done = false;   // 1回だけ受け付ける（連打で二重に投げない）
    h.body.querySelectorAll('button[data-d]').forEach((b) => b.addEventListener('click', () => { if (done) return; done = true; const dir = b.dataset.d; h.close(); cb(dir); }));
    h.body.querySelector('.primary').style.fontSize = '14px';
  }

  /* 時空の亀裂。入れるかは G.crackState。
   * 30階（版4）：真大魔王バーンを倒す前は31階へ、倒したあとは隠しダンジョンの入口（まだ無いので入れない）。
   * 35階（版3の探索だけ）：ミストが逃げた先。36階から先はまだ無いので、今は入れない */
  function promptCrack() {
    if (!UI.S.run || UI.modals.length || !G.onCrack(UI.S.run)) return;
    const stt = G.crackState(UI.S);
    // 30階：大魔王バーン撃破後に残った亀裂。真大魔王バーンを倒す前は31階へ、倒したあとは隠しダンジョンへ（まだ準備中）。救援が終わるまでは入らない
    if (stt === 'rescue') { info('時空の亀裂', '<p>ミストバーンが大魔王バーンを連れ去った、時空の亀裂だ。</p><p>ティウの救援が終わってから、先へ進もう。</p>'); return; }
    if (stt === 'next') {
      const f = UI.S.run.floor;
      modal({ title: '時空の亀裂', html: `<p>ミストバーンが大魔王バーンを連れ去った、時空の亀裂だ。</p><p>亀裂の奥へ進みますか？（地下${f + 1}階へ）</p><p class="note">進まなかった場合も「足元」ボタンからいつでも進めます。</p>`, buttons: [
        { label: 'まだ探索する' },
        { label: '進む', cls: 'primary', onClick: () => { setTimeout(() => doDescend(), 0); } },
      ] });
      return;
    }
    if (stt === 'hidden') {
      modal({ title: '時空の亀裂', html: `<p>時空の亀裂の奥から、竜の気配がする……。</p><p>隠しダンジョン「${esc(D.HIDDEN_DUNGEON.name)}」へ進みますか？（地下${D.HIDDEN_DUNGEON.from}階から）</p>`
        + '<div class="warnbox">部屋が広く、強い敵が出ます。帰還の祠はありません。帰るには帰還の巻物を使うか、最奥の竜魔神バランを倒してください。</div>', buttons: [
        { label: 'まだ探索する' },
        { label: '進む', cls: 'primary', onClick: () => { setTimeout(() => doDescend(), 0); } },
      ] });
      return;
    }
    if (stt === 'hiddenNotReady') { info('時空の亀裂', '<p>時空の亀裂の奥から、竜の気配がする……。</p><p class="note">この先の隠しダンジョンは準備中です。</p>'); return; }
    const msg = { unstable: '時空の亀裂が、玉座の後ろで渦を巻いている。……まだ揺らいでいて、入れそうにない。（いまは村へ帰って、物語を見届けよう）',
      notReady: '時空の亀裂の奥から、竜の気配がする。……この先（36階〜）は準備中。', open: '時空の亀裂の奥から、竜の気配がする。' }[stt] || '';
    if (msg) info('時空の亀裂', `<p>${msg}</p>`);
  }
    function confirmReturnScroll(it) {
    const run = UI.S.run;
    const items = run.bag.filter((i) => i.id !== 'return_scroll').length;
    confirmBox('帰還の巻物', `<p>帰還の巻物を使って村へ帰りますか？</p><div class="okbox">持ち物 ${items}個と探索中のお金 ${run.runGold}G を持ち帰れます。</div><p class="note">探索はここで終わります。巻物はなくなります。</p>`, '帰る', () => {
      closeAllModals(); UI.lockUntil = 0;
      doAct({ type: 'use', uid: it.uid });
    }, 'やめる');
  }

  function dungeonMenu() {
    if (UI.modals.length) return;
    stopHold();
    const run = UI.S.run;
    const p = run.player;
    const nextExp = D.EXP_TABLE[p.lvl + 1];
    const html = `<div class="kv"><span>場所</span><span>地下${run.floor}階（${G.areaName(G.F(run))}）</span>
      <span>章</span><span>${G.chapterOf(run) === 'legacy' ? '以前の版の冒険（帰還後に第1章へ）' : esc(D.CHAPTERS[run.chapter].name + '「' + D.CHAPTERS[run.chapter].title + '」')}</span>
      <span>レベル</span><span>${p.lvl}（次まで ${nextExp ? nextExp - p.exp : '-'}）</span>
      <span>HP</span><span>${p.hp}/${p.maxhp}</span><span>満腹度</span><span>${p.hunger}%</span>
      <span>攻撃/防御</span><span>${G.playerAtk(run)} / ${G.playerDef(run)}</span>
      <span>探索中のお金</span><span>${run.runGold}G</span><span>ターン</span><span>${run.turn}</span></div>
      <p class="note">メニューを開いている間は時間が進みません。セーブは行動ごとに自動で行われます。</p>`;
    modal({ title: 'メニュー', html, buttons: [
      { label: '地図：' + ['非表示', '小', '大'][UI.S.settings.minimap], onClick: () => { cycleMap(); setTimeout(dungeonMenu, 0); } },
      { label: 'メッセージ履歴', onClick: () => { setTimeout(showLog, 0); } },
      { label: '遊び方', onClick: () => { setTimeout(() => showHelp(), 0); } },
      { label: '音：' + (UI.S.settings.sound ? 'オン' : 'オフ'), onClick: () => { toggleSound(); setTimeout(dungeonMenu, 0); } },
      { label: '音楽試聴・音量', onClick: () => { setTimeout(() => openMusicRoom(dungeonMenu), 0); } },
      { label: '演出：' + (UI.S.settings.fx === 'calm' ? '控えめ' : '通常'), onClick: () => { toggleFx(); setTimeout(dungeonMenu, 0); } },
      { label: '中断してタイトルへ', onClick: () => { save(); setTimeout(showTitle, 0); } },
      { label: '閉じる', cls: 'primary' },
    ] });
  }

  // ================= 謎の旅商人（ダンジョンの希少素材商人） =================
  /* 商品を見る・説明を読む・やめる・買うのどれもターンは進まない（G.act を通さない）。
   * 買うときは確認を1回はさみ、確定ボタンは1回だけ受け付ける（連打で二重に買わない）。買ったらすぐ保存する。 */
  function materialUses(id) {
    const out = [];
    const pl = [];
    for (let plus = 0; plus < D.SMITH.maxPlus; plus++) { const m = D.SMITH.mats(plus); if (m[id]) pl.push('+' + (plus + 1)); }
    if (pl.length) out.push('鍛冶の強化（' + pl.join('・') + 'にするとき1個）');
    for (const f of D.FACILITIES) if (f.mats && f.mats[id]) out.push(f.name + '（' + f.mats[id] + '個）');
    return out.join('／');
  }
  function openMerchant() {
    const run = UI.S.run;
    if (!run || run.over || !run.merchant || UI.modals.length) return;
    stopAllInput();
    const m = run.merchant, ML = D.STORY.merchant;
    const soldOut = () => m.stock.every((g) => g.left <= 0);
    let line = !m.met ? ML.greet : soldOut() ? ML.soldOut : ML.lines[(UI.merchantTalk = ((UI.merchantTalk || 0) + 1)) % ML.lines.length];
    if (!m.met) { m.met = true; save(); }
    const port = SP.portraitURL('merchant', 72);
    const h = modal({ title: esc(D.MERCHANT.name), buttons: [{ label: '立ち去る' }] });
    function render() {
      const w = G.merchantWallet(UI.S);
      let html = `<div class="talk merchant"><img alt="" src="${port}"><div><div class="who">${esc(D.MERCHANT.name)}</div><div class="txt">${esc(line)}</div></div></div>`;
      html += `<p class="note">お代：探索中のお金 <b>${w.run}G</b> ＋ 村の資金 <b>${w.village}G</b>（探索中のお金から先に使い、足りない分は村の資金からのつけ払い）。持ち物 ${run.bag.length}/${D.BAG_SIZE}</p><div class="list">`;
      m.stock.forEach((g, i) => {
        const d = D.ITEMS[g.id];
        const right = g.left > 0 ? `${g.price}G<br><small>残り${g.left}</small>` : '売り切れ';
        html += `<button class="row ${g.left > 0 ? '' : 'disabled'}" data-i="${i}"><img src="${SP.iconURL(d)}" alt=""><span class="nm">${esc(d.name)}<small>${esc(materialUses(g.id))}</small></span><span class="pr">${right}</span></button>`;
      });
      html += '</div><p class="note">素材は持ち帰ると素材箱に入ります。倒れると、買った素材も持ち物と一緒に失います。</p>';
      // なくしたボスの報酬の買い戻し（入手履歴があって、今は持っていない品だけ）
      const lost = G.buybackList(UI.S);
      if (lost.length) {
        html += `<h3>なくした品</h3><p class="note">ボスの報酬と竜の紋章で、一度手に入れたのに今は持っていない品を売ってくれます（強化は付いていない新しい品）。</p><div class="list">`;
        html += lost.map((g) => { const d = D.ITEMS[g.id]; return `<button class="row buyback" data-id="${g.id}"><img src="${SP.iconURL(d)}" alt=""><span class="nm">${esc(d.name)}<small>${esc(g.boss ? D.ENEMIES[g.boss].name + 'の報酬' : g.note)}</small></span><span class="pr">${g.price}G</span></button>`; }).join('');
        html += '</div>';
      }
      // お宝の買い取り（町の売値の半額。お宝の分類で、町で売れる品だけ）
      const tre = run.bag.filter((it) => G.def(it).type === 'treasure');
      html += `<h3>お宝の買い取り</h3><p class="note">持っている<b>お宝</b>を、<b>町の半額</b>で買い取ります（端数は切り捨て）。武器・盾・アクセサリー・素材・消耗品は買い取りません。代金は探索中のお金に入ります。</p><div class="list">`;
      html += tre.map((it) => { const ok = G.merchantBuysItem(it), d = G.def(it);
        return `<button class="row sellrow ${ok ? '' : 'disabled'}" data-uid="${it.uid}"><img src="${SP.iconURL(d)}" alt=""><span class="nm">${esc(G.itemName(it))}<small>${ok ? '町の売値 ' + G.sellPrice(it) + 'G' : '売れないお宝'}</small></span><span class="pr">${ok ? G.merchantSellPrice(it) + 'G' : '買い取れない'}</span></button>`; }).join('') || '<p class="note">買い取れるお宝を持っていない。</p>';
      html += '</div>';
      h.body.innerHTML = html;
      h.body.querySelectorAll('.row:not(.sellrow):not(.buyback)').forEach((r) => r.addEventListener('click', () => { AU.sfx('tap'); detail(+r.dataset.i); }));
      h.body.querySelectorAll('.row.buyback').forEach((r) => r.addEventListener('click', () => { AU.sfx('tap'); buybackDetail(r.dataset.id); }));
      h.body.querySelectorAll('.row.sellrow').forEach((r) => r.addEventListener('click', () => { AU.sfx('tap'); sellDetail(+r.dataset.uid); }));
    }
    function buybackDetail(id) {
      const g = G.buybackList(UI.S).find((x) => x.id === id);
      if (!g) { render(); return; }
      const d = D.ITEMS[id], w = G.merchantWallet(UI.S);
      let why = '';
      if (run.bag.length >= D.BAG_SIZE) why = '持ち物がいっぱいです（' + D.BAG_SIZE + '個まで）。何か置いてから買えます。';
      else if (w.total < g.price) why = 'お金が足りません（あと' + (g.price - w.total) + 'G）。';
      const payRun = Math.min(w.run, g.price), payV = g.price - payRun;
      const html = `<div class="detail-head"><img src="${SP.iconURL(d)}" alt=""><div><b>${esc(d.name)}</b></div></div><p>${esc(d.desc)}</p>
        <div class="kv"><span>個数</span><span>1個（強化なし）</span><span>値段</span><span>${g.price}G（${esc(g.boss ? D.ENEMIES[g.boss].name + 'の報酬' : g.note)}）</span>
        <span>支払い</span><span>探索中のお金 ${payRun}G${payV ? '＋村の資金 ' + payV + 'G' : ''}</span><span>持ち物</span><span>${run.bag.length}/${D.BAG_SIZE}</span></div>
        ${why ? `<p class="warnbox">${esc(why)}</p>` : '<p class="note">ターンは進みません。</p>'}`;
      let done = false;
      modal({ title: 'なくした品を買い戻す', html, buttons: [
        { label: 'やめる' },
        { label: '買い戻す', cls: 'primary', disabled: !!why, onClick: () => {
          if (done) return false; done = true;   // 確定は1回だけ（買う直前にも持っているかを確かめ直す）
          const res = G.merchantBuyback(UI.S, id);
          if (res.ok) { AU.sfx('buy'); line = ML.thanks; toast(res.msg + (res.paidVillage ? '（村の資金から' + res.paidVillage + 'G）' : '')); }
          else info(D.MERCHANT.name, esc(res.msg));
          save(); updateHud(); pushLog();
          setTimeout(render, 0);
        } },
      ] });
    }
    function sellDetail(uid) {
      const it = run.bag.find((i) => i.uid === uid);
      if (!it) return;
      const d = G.def(it), ok = G.merchantBuysItem(it), price = G.merchantSellPrice(it);
      const html = `<div class="detail-head"><img src="${SP.iconURL(d)}" alt=""><div><b>${esc(G.itemName(it))}</b></div></div>
        <div class="kv"><span>品物</span><span>${esc(G.itemName(it))}</span><span>個数</span><span>1個</span>
        <span>町の売値</span><span>${ok ? G.sellPrice(it) + 'G' : '売れない'}</span><span>買い取り額</span><span>${ok ? price + 'G（町の半額）' : '買い取れない'}</span>
        <span>売ったあと</span><span>探索中のお金 ${run.runGold + price}G／持ち物 ${run.bag.length - (ok ? 1 : 0)}/${D.BAG_SIZE}</span></div>
        ${ok ? '<p class="note">ターンは進みません。</p>' : '<p class="warnbox">このお宝は売れません。</p>'}`;
      let done = false;
      modal({ title: 'お宝を売る', html, buttons: [
        { label: 'やめる' },
        { label: '売る', cls: 'primary', disabled: !ok, onClick: () => {
          if (done) return false; done = true;   // 確定は1回だけ
          const res = G.merchantSell(UI.S, uid);
          if (res.ok) { AU.sfx('gold'); line = ML.thanks; toast(res.msg); } else info(D.MERCHANT.name, esc(res.msg));
          save(); updateHud(); pushLog();
          setTimeout(render, 0);
        } },
      ] });
    }
    function detail(i) {
      const g = m.stock[i], d = D.ITEMS[g.id], w = G.merchantWallet(UI.S);
      let why = '';
      if (g.left <= 0) why = '売り切れです。';
      else if (run.bag.length >= D.BAG_SIZE) why = '持ち物がいっぱいです（' + D.BAG_SIZE + '個まで）。何か置いてから買えます。';
      else if (w.total < g.price) why = 'お金が足りません（あと' + (g.price - w.total) + 'G）。';
      const payRun = Math.min(w.run, g.price), payV = g.price - payRun;
      const html = `<div class="detail-head"><img src="${SP.iconURL(d)}" alt=""><div><b>${esc(d.name)}</b></div></div><p>${esc(d.desc)}</p>
        <div class="kv"><span>使い道</span><span>${esc(materialUses(g.id))}</span><span>値段</span><span>${g.price}G（残り${g.left}）</span>
        <span>支払い</span><span>探索中のお金 ${payRun}G${payV ? '＋村の資金 ' + payV + 'G' : ''}</span>
        <span>買ったあと</span><span>探索中 ${w.run - payRun}G／村 ${w.village - payV}G</span><span>持ち物</span><span>${run.bag.length}/${D.BAG_SIZE}</span></div>
        ${why ? `<p class="warnbox">${esc(why)}</p>` : '<p class="note">ターンは進みません。</p>'}`;
      let done = false;
      modal({ title: '素材を買う', html, buttons: [
        { label: 'やめる' },
        { label: '買う', cls: 'primary', disabled: !!why, onClick: () => {
          if (done) return false; done = true;           // 確定は1回だけ
          const res = G.merchantBuy(UI.S, i);
          if (res.ok) { AU.sfx('buy'); line = ML.thanks; toast(res.msg + (res.paidVillage ? '（村の資金から' + res.paidVillage + 'G）' : '')); }
          else { line = /お金/.test(res.msg) ? ML.noMoney : /持ち物/.test(res.msg) ? ML.bagFull : ML.soldOut; info(D.MERCHANT.name, esc(res.msg)); }
          save(); updateHud(); pushLog();
          setTimeout(render, 0);
        } },
      ] });
    }
    render();
  }
  UI.openMerchant = openMerchant;

  // ================= 35階の最終決戦 =================
  /* 静寂 → ミストバーンの再出現と変身 → サイたちの支援（回復はゲーム処理で1回だけ済んでいる） → 準備画面。
   * 演出は一度だけ（再読み込みで繰り返さない）。準備中は時間が止まっている。 */
  function finalCutscene() {
    const run = UI.S.run;
    if (!run || !run.final || run.final.stage !== 'prep') return;
    if (run.final.cutsceneSeen) { openFinalPrep(); return; }
    closeAllModals();
    talk(D.STORY.finalSilence, () => {
      flash(); AU.sfx('warn');
      talk(D.STORY.finalTransform, () => { G.markFinalCutscene(UI.S); save(); updateHud(); openFinalPrep(); });
    });
  }
  function openFinalPrep() {
    const run = UI.S.run;
    if (!run || !run.final || run.final.stage !== 'prep' || UI.modals.length) return;
    const p = run.player, w = G.equipped(run.bag, 'weapon'), sh = G.equipped(run.bag, 'shield');
    const heal = run.bag.filter((i) => ['heal', 'food', 'cure'].includes(G.def(i).type)).length;
    UI.prepOpen = true;
    modal({ title: '最終決戦の準備', noClose: true, html: `<p>{sai}たちの祈りで、{take}のHPが全回復した。</p>
      <div class="kv"><span>HP</span><span>${p.hp}/${p.maxhp}</span><span>満腹度</span><span>${p.hunger}%</span>
      <span>武器</span><span>${w ? esc(G.itemName(w)) : 'なし'}</span><span>盾</span><span>${sh ? esc(G.itemName(sh)) : 'なし'}</span>
      <span>回復・食料</span><span>${heal}個</span><span>持ち物</span><span>${run.bag.length}/${D.BAG_SIZE}</span></div>
      <p class="note">準備の間は時間が止まっています（敵は動きません）。「道具を確認」で装備の付け替えや回復ができます。</p>
      <div class="warnbox">真大魔王バーン：カラミティエンド・カラミティウォール・カイザーフェニックス・天地魔闘の構え</div>`,
      onClose: () => { UI.prepOpen = false; },
      buttons: [
        { label: '道具を確認', onClick: () => { UI.prepHold = true; setTimeout(() => { UI.prepHold = false; openItems(); }, 0); } },
        { label: '最終決戦へ', cls: 'primary', onClick: () => { G.startFinalBattle(UI.S); save(); AU.playBgm('boss'); flash(); toast('最終決戦！', 'danger'); updateHud(); } },
      ] });
  }

  // ================= 村での章のできごと =================
  /* 章クリアの帰還イベント・エンディングは story.pending に残してあるので、読み込み直しても必ず一度見られる。 */
  function showStoryPending() {
    const V = UI.S.village, st = V.story, pend = st.pending;
    if (!pend && V.giftNotice && !UI.modals.length) {
      // 報酬の入れ替え（2026年10月）の前にボスを倒していた人へ、新しいお宝を倉庫に届けたお知らせ（一度だけ）
      const names = V.giftNotice.filter((id) => D.ITEMS[id]).map((id) => '<b>' + esc(D.ITEMS[id].name) + '</b>');
      const V_hasTreasure = V.giftNotice.some((id) => D.ITEMS[id] && D.ITEMS[id].type === 'treasure');
      V.giftNotice = null; save();
      if (names.length) { info('村からのお知らせ', `<p>ボスを倒した記念の品${names.join('と')}が見つかったので、<b>倉庫</b>に届けました。</p>${V_hasTreasure ? '<p class="note">お宝は展示室に寄贈することもできます。</p>' : ''}`); return true; }
    }
    // 報酬の一覧（絵・名前・種類。持ち物・装備と同じ絵）
    const KIND = { weapon: '武器', shield: '盾', accessory: 'アクセサリー', treasure: 'お宝' };
    const rewardList = (ids) => '<div class="rewards">' + ids.filter((id) => D.ITEMS[id]).map((id) => { const d = D.ITEMS[id];
      return `<div class="reward" data-id="${id}"><img src="${SP.iconURL(d)}" alt=""><span><b>${esc(d.name)}</b><small>${KIND[d.type] || '道具'}</small></span></div>`; }).join('') + '</div>';
    if (!pend && V.rewardNotice && !UI.modals.length) {
      // 持ちきれずに床に残したボスの報酬を、倉庫へ届けたお知らせ（一度だけ）
      const ids = V.rewardNotice.slice(), names = ids.filter((id) => D.ITEMS[id]).map((id) => '<b>' + esc(D.ITEMS[id].name) + '</b>');
      V.rewardNotice = null; save();
      if (names.length) { info('村からのお知らせ', `<p>ボスの部屋に残っていた報酬${names.join('と')}を、<b>倉庫</b>に届けました。</p>` + rewardList(ids)); return true; }
    }
    if (!pend || UI.modals.length) return false;
    const finish = () => { st.pending = null; save(); updateVillageHud(); if (V.rewardNotice || V.giftNotice) setTimeout(showStoryPending, 300); };   // 章のできごとのあとに、届け物のお知らせ
    if (pend.type === 'chapterClear') {
      const ch = pend.chapter, C = D.CHAPTERS[ch], next = D.CHAPTERS[ch + 1];
      const recs = G.recordsOfChapter(ch);
      talk(D.STORY.chapterClear[ch] || [], () => {
        modal({ title: C.name + ' クリア！', html: `<div class="ending"><p class="big-t">${esc(D.ENEMIES[C.boss].name)}を倒した！</p></div>
          <p class="note">ボスの報酬（ボスの部屋に現れた品）</p>${rewardList(C.reward.items)}
          <div class="kv"><span>復興支援金</span><span>${pend.funds ? pend.funds + 'G（村の資金へ）' : '受け取り済み'}</span>
          <span>ヤナイの記録</span><span>${recs.length ? recs.map((r) => '「' + esc(r.title) + '」').join('') + 'が読めるようになった' : '-'}</span>
          <span>次の章</span><span>${next ? esc(next.name + '「' + next.title + '」') + '　目標：地下' + next.goal + '階' : '-'}</span></div>
          <p class="note">村の人が増え、景色も少しずつ元に戻っていきます。記録は村のメニューから読めます。</p>`,
        onClose: finish, buttons: [{ label: 'OK', cls: 'primary' }] });
      });
      return true;
    }
    if (pend.type === 'ending') { ending(true, finish); return true; }
    finish();
    return false;
  }
  /* ヤナイの記録（全8話の日記＋手紙）：開いた話だけ読める。1話ずつ折りたたみ、開いたら読んだ印（「新」が消える）。
   * 後の話は「？？？」。手紙は受け取ったあとだけ、最後に別枠で並ぶ */
  function recordHtml(r) {
    const body = r.text.split('\n\n').map((p) => '<p>' + p.split('\n').map(esc).join('<br>') + '</p>').join('');
    const nw = G.recordRead(UI.S.village, r.id) ? '' : '<span class="rec-new">新</span>';
    // 挿絵つきの話（r.pages）：折りたたまず、押すと絵本の形で1ページずつ読む
    if (r.pages) return `<button class="rec rec-book" data-id="${r.id}"><b>${esc(r.title)}</b>${nw}<span class="rec-open">読む ▶</span></button>`;
    return `<details class="rec${r.id === 'letter' ? ' rec-letter' : ''}" data-id="${r.id}"><summary><b>${esc(r.title)}</b>${nw}</summary><div class="rec-body">${body}</div></details>`;
  }
  /* 挿絵つきの記録（2026年11月28日。記録一）：絵は上〜中央（全体が見える contain）、文は下の半透明の枠。
   * タップ・「次へ」で1ページずつ。「戻る」「閉じる」、最後のページは「一覧へ」。キーボード：→・Enter・Space で次、← で前、Esc で閉じる。
   * 絵が変わるページだけ短くフェードし、同じ絵のページは文だけ替える。絵は開いたときに読み、次の絵も先に読む（ゲーム全体の読み込みは増やさない）。
   * 文は HTML として扱わない（textContent）。読んだ印は今の記録の印と同じ（開いたら読んだ） */
  function showRecordBook(r, onDone) {
    const A = (TS.ASSETS && TS.ASSETS.records) || {}, P = r.pages, cache = {};
    const pre = (k) => { if (k && A[k] && !cache[k]) { cache[k] = new Image(); cache[k].src = A[k]; } return cache[k]; };
    const wrap = document.createElement('div'); wrap.className = 'book';
    wrap.innerHTML = '<div class="book-pic"><img alt=""></div><div class="book-text"><div class="book-no"></div><p></p></div>';
    const img = wrap.querySelector('img'), txt = wrap.querySelector('.book-text p'), no = wrap.querySelector('.book-no');
    let i = 0, shown = null, h = null;
    const show = () => {
      const [k, t] = P[i];
      if (k !== shown) { shown = k; pre(k); img.classList.remove('in'); img.src = A[k] || ''; img.alt = r.title; void img.offsetWidth; img.classList.add('in'); }
      for (let j = i + 1; j < P.length; j++) if (P[j][0] !== k) { pre(P[j][0]); break; }   // 次の絵を先に読む
      txt.textContent = t; no.textContent = (i + 1) + ' / ' + P.length;
      const [bBack, , bNext] = h.el.querySelectorAll('.modal-buttons button');
      bBack.disabled = i === 0; bNext.textContent = i === P.length - 1 ? '一覧へ' : '次へ';
    };
    const go = (d) => { if (i + d < 0) return; if (i + d >= P.length) { h.close(); return; } i += d; show(); };
    h = modal({ cls: 'book-modal', html: wrap, onClose: onDone,
      buttons: [{ label: '戻る', keep: true, onClick: () => go(-1) }, { label: '閉じる' }, { label: '次へ', cls: 'primary', keep: true, onClick: () => go(1) }],
      onKey: (e) => { if (e.key === 'ArrowRight' || e.key === ' ') { go(1); return true; } if (e.key === 'ArrowLeft') { go(-1); return true; } return false; } });
    wrap.querySelector('.book-pic').addEventListener('click', (e) => { if (h.accept(e)) { AU.sfx('tap'); go(1); } });
    show();
    return h;
  }
  UI.showRecordBook = showRecordBook;
  function showRecords() {
    const V = UI.S.village, st = V.story, recs = D.STORY.records, open = G.openRecords(V).map((r) => r.id);
    const html = '<div class="records">' + recs.map((r) => open.includes(r.id) ? recordHtml(r) : '<p class="note rec-lock">？？？（章を進めると読める）</p>').join('')
      + (st.letter ? '<h3 class="rec-sep">ヤナイの手紙</h3>' + recordHtml(Object.assign({}, D.STORY.letter, { title: '{take}へ' })) : '') + '</div>';
    AU.startEventBgm('yanai');   // ヤナイの記録を読む間はヤナイのテーマ
    const h = modal({ title: 'マスターヤナイの記録', right: `${open.length}/${recs.length}`, cls: 'records-modal', html, buttons: [{ label: '閉じる', cls: 'primary' }], onClose: () => AU.endEventBgm() });
    h.el.querySelectorAll('button.rec-book').forEach((b) => b.addEventListener('click', (e) => {
      if (!h.accept(e)) return; AU.sfx('tap');
      const r = recs.find((x) => x.id === b.dataset.id); if (!r) return;
      if (!G.recordRead(V, r.id)) { G.markRecordRead(V, r.id); save(); const n = b.querySelector('.rec-new'); if (n) n.remove(); }
      showRecordBook(r);
    }));
    h.el.querySelectorAll('details.rec').forEach((d) => d.addEventListener('toggle', () => {
      if (!d.open || G.recordRead(V, d.dataset.id)) return;
      G.markRecordRead(V, d.dataset.id); save(); const n = d.querySelector('.rec-new'); if (n) n.remove();
    }));
  }

  // ================= 探索の終了 =================
  function handleRunOver() {
    const S = UI.S;
    if (!S.run || !S.run.over) return;
    closeAllModals();
    const r = S.run.result;
    if (r.type === 'dead') {
      const lostItems = S.run.bag.filter((i) => i.id !== 'return_scroll').length;
      const html = `<div class="ending"><p class="big-t" style="color:#ff8a8a">{take}は倒れた…</p></div>
        <div class="kv"><span>原因</span><span>${esc(r.cause)}</span><span>到達</span><span>地下${r.floor}階</span>
        <span>失った物</span><span>持ち物${lostItems}個・お金${r.lostGold}G</span></div>
        <div class="okbox">村の資金・倉庫・施設は無事です。</div>`;
      modal({ title: '探索失敗', html, noClose: true, buttons: [
        { label: '村へ戻る', onClick: () => { setTimeout(() => backToVillage(false), 0); } },
        { label: 'すぐ再挑戦', cls: 'primary', onClick: () => { setTimeout(() => backToVillage(true), 0); } },
      ] });
    } else if (r.type === 'trialLose') {   // 最後の試練の間で負けた：持ち物はそのまま
      modal({ title: D.TRIAL.name, html: `<div class="ending"><p class="big-t" style="color:#ff8a8a">{take}は力尽きた…</p></div><div class="okbox">試練の間では、持ち物・お金・レベルは失わない。負けた時点のまま村へ帰る。</div>`,
        noClose: true, buttons: [{ label: '村へ戻る', cls: 'primary', onClick: () => { setTimeout(() => backToVillage(false), 0); } }] });
    } else {
      backToVillage(false);
    }
  }

  function backToVillage(retry) {
    const S = UI.S;
    const res = G.finishRun(S);
    save();
    showScreen('village');
    // 帰還口の演出のあと：暗いところから村へ（0.35秒）
    if (UI.portalFade) { UI.portalFade = false; UI.portalGoing = false; uncover(UI.PORTAL_GO.fadeIn); }
    if (!res) return;
    if (res.type === 'dead') {
      talk([
        ['sai', '{take}！気がついた？遺跡の入口で倒れてたんだよ…。'],
        ['take', 'ごめん、地下' + res.floor + '階で無理しちゃった。'],
        ['sai', '無事でよかった。お店のお金と倉庫はそのままだよ。おにぎりは無料で持たせるからね。'],
      ], () => { if (showStoryPending()) return; if (retry) openDepart(); }, { skip: UI.S.village.defeats > 1 });
      return;
    }
    const mats = Object.entries(res.materials || {}).map(([id, n]) => D.ITEMS[id].name + '×' + n).join('、');
    const html = `<div class="kv"><span>到達</span><span>${res.trial ? D.TRIAL.name : '地下' + res.floor + '階'}</span><span>持ち帰ったお金</span><span>${res.gold}G（村の資金へ）</span><span>持ち帰った道具</span><span>${res.items}個</span>${mats ? `<span>素材</span><span>${esc(mats)}（素材箱へ）</span>` : ''}</div>
      <p class="note">お宝は{sai}の店で売るとお金になります。</p>`;
    const after = () => {
      if (showStoryPending()) return;
      const V = S.village;
      const sellable = V.bag.filter((i) => G.def(i).type === 'treasure').length;
      const decor = Object.values(V.decor || {}).filter(Boolean).length;
      // サイのあいさつは村の発展に合わせて変わる
      const hello = decor >= 4 ? 'おかえり！村のみんなも、{take}の帰りを待ってたよ。'
        : V.diner ? 'おかえり、{take}！ワーンの食堂でごはんができてるよ。'
          : V.smithLv ? 'おかえり！鍛冶屋さんも、{take}の装備を見たがってたよ。'
            : V.stage >= 2 ? 'おかえり、{take}！倉庫もちゃんと空けてあるよ。' : 'おかえり、{take}！';
      const lines = [['sai', hello + (res.gold ? '　' + res.gold + 'Gも持って帰ってきたんだね。' : '')]];
      if (res.materials && Object.keys(res.materials).length) lines.push(['take', '深い階の素材も拾ってきたよ。鍛冶屋さんに見せてあげて。']);
      if (sellable) lines.push(['take', 'お宝も見つけたよ！'], ['sai', V.museum ? '売ってもいいし、展示室に飾ってもいいね。' : 'お店で見せて！売ったお金で村をもっとにぎやかにしよう。']);
      else lines.push(['take', 'ただいま！次はもっと奥まで行ってみる。']);
      const g = G.nextGoals(S);
      if (g.can.length) lines.push(['sai', '資金がたまったね！「村の発展」で' + g.can[0].name + 'が作れるよ。']);
      else if (g.next) lines.push(['sai', '次は「' + g.next.name + '」を目指そう。あと' + g.need + 'Gだよ。']);
      talk(lines);
    };
    modal({ title: '帰還！', html, onClose: after, buttons: [{ label: 'OK', cls: 'primary' }] });
  }

  function ending(first, done) {
    const V = UI.S.village;
    talk(D.STORY.ending, () => {
      V.seenEnding = true; save();
      modal({ title: 'エンディング', noClose: true, html: `<div class="ending"><p class="big-t">大魔王の封印は守られた！</p>
        <p>勇者{take}と{sai}、そして村のみんなの力で、アユタヤの村に平和が戻りました。</p>
        <p>マスターヤナイの想いは、これからも村とともに。</p>
        <p>帰還 ${V.returns}回・敗北 ${V.defeats}回</p>
        <p class="big-t">THANK YOU FOR PLAYING!</p>
        <p class="note">このあとも探索・収集・強化・村の発展を続けられます。</p></div>`,
      onClose: done, buttons: [{ label: '村へ', cls: 'primary' }] });
    });
  }

  // テスト用に一部を公開
  UI.debug = { handleRunOver, openDepart, depart, openItems, footAction, save, finalCutscene, openFinalPrep, showStoryPending, showRecords, updateVillageHud, statueTalk, tiwTalk: () => creatureTalk('tiw'), openDevelop };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(globalThis.TS = globalThis.TS || {});
