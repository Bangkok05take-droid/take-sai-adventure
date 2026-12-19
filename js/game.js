/* ゲームの処理（表示とは独立。Node.js のテストからも読み込める）
 * 状態 S = { version, village, run, settings } を受け取り、変更する。 */
(function (TS) {
  'use strict';
  const D = TS.Data, R = TS.RNG, DG = TS.Dungeon;
  const G = {};
  // 8方向（斜めは「左上」などと表記）
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
    upleft: [-1, -1], upright: [1, -1], downleft: [-1, 1], downright: [1, 1] };
  const DIRS4 = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  G.DIRS = DIRS;
  G.DIR_NAMES = { up: '上', down: '下', left: '左', right: '右', upleft: '左上', upright: '右上', downleft: '左下', downright: '右下' };
  // 絵の向き（斜めは左右の絵を使う）
  G.faceOf = (dir) => (dir.includes('left') ? 'left' : dir.includes('right') ? 'right' : dir);
  G.dirOf = function (dx, dy) {
    dx = Math.sign(dx); dy = Math.sign(dy);
    for (const [k, v] of Object.entries(DIRS)) if (v[0] === dx && v[1] === dy) return k;
    return null;
  };
  /* 地形として (x,y) から (dx,dy) へ1歩進めるか。
   * 斜めは、隣接する縦・横の両方のマスが通行可能なときだけ（壁の角をすり抜けない）。 */
  G.canStep = function (map, x, y, dx, dy) {
    if (!DG.passable(map, x + dx, y + dy)) return false;
    if (dx !== 0 && dy !== 0) return DG.passable(map, x + dx, y) && DG.passable(map, x, y + dy);
    return true;
  };

  // ---------- 物語の進行（保存する状態を分けて持つ） ----------
  const BOSS_IDS = ['croc', 'flame', 'kill', 'baran', 'mist', 'vearn', 'truevearn'];
  G.newStory = function () {
    const flags = () => Object.fromEntries(BOSS_IDS.map((b) => [b, false]));
    return {
      chapter: 1,                 // 現在の章（1〜5、6＝最終章）
      defeated: flags(),          // 各ボスの撃破状態
      rewardClaimed: flags(),     // 章の報酬（復興支援金）を受け取ったか
      returnDone: flags(),        // 撃破後の帰還イベントが済んだか
      finalStage: 'none',         // 最終決戦の段階：none / battle1 / prep / battle2 / won
      endingDone: false,          // エンディングを見たか
      records: 1,                 // （旧）読めるマスターヤナイの記録の数。2026年11月6日からは G.openRecords が章の進み具合から決める（この値は使わない）
      recordsRead: {},            // 読んだヤナイの記録（id → true）。読んでいない記録に「新」の印
      letter: false,              // ヤナイの手紙を受け取ったか（全章クリアのあと、ティウから）
      seen: {},                   // 一度見た会話（2回目からスキップできる）
      pending: null,              // 村で見せる章のできごと（帰還イベント・エンディング）
      introDone: false,
      introSeen: {},              // 見終わった（またはスキップした）ボスの登場ムービー（ボスID → true）。一度だけ流す
      found: {},                  // 村で拾った品（D.VILLAGE_PICKUPS の名前 → true）。一度だけ
    };
  };
  // 探索のルール（章）。更新前から続いている探索は 'legacy'（以前の版のルールのまま村へ帰る）
  G.chapterOf = (run) => (run && run.chapter != null ? run.chapter : 'legacy');
  // 配置の版：新しい探索は D.LAYOUT。更新前から続いている探索（layout なし）は以前の配置（第1〜5章のボスは30階）
  G.layoutOf = (run) => (run && run.layout) || 1;
  // 隠しダンジョン（run.hidden）の31〜35階は、本編とは別の階
  G.F = (run, f) => (run && run.hidden && (f == null ? run.floor : f) >= D.HIDDEN_DUNGEON.from) ? D.hiddenFloor(f == null ? run.floor : f) : D.floorFor(G.chapterOf(run), f == null ? run.floor : f, G.layoutOf(run), run.final && run.final.v === 3 ? run.final.skip : null);
  G.finalV3 = (run) => !!(run && run.final && run.final.v === 3);
  G.finalFloors = (run) => D.finalFloors(G.layoutOf(run));   // その探索の最終章のボスの階（版4：30・33階、版3：30・35階）
  // その探索の最深階（＝ボスの階）
  G.maxFloor = (run) => run && run.hidden ? D.HIDDEN_DUNGEON.to : (G.chapterOf(run) === 'legacy' ? D.MAX_FLOOR : D.bossFloorOf(G.chapterOf(run), G.layoutOf(run)));
  // 村に表示する「現在の章・次のボス・目標階」
  G.storyStatus = function (V) {
    const st = V.story || G.newStory(), C = D.CHAPTERS[st.chapter];
    const after = st.endingDone;
    return { chapter: st.chapter, name: C.name, title: C.title, boss: C.boss, bossName: D.ENEMIES[C.boss].name + (C.final ? '（そして……）' : ''),
      goal: C.goal, final: !!C.final, cleared: after, tip: C.tip };
  };

  // ---------- 生成 ----------
  G.newVillage = function () {
    const V = {
      funds: D.START_FUNDS, stage: 1, bag: [], storage: [], nextUid: 1,
      cleared: false, clears: 0, runs: 0, returns: 0, defeats: 0, bestFloor: 0,
      legacyClear10: false, bossKills: {}, materials: {}, scrollTaken: false,
      bossObtained: {}, bossObtainedInit: true,   // ボスの報酬の品を一度でも手に入れたか（拾った・倉庫に届いた）。買い戻しの「入手履歴」
      storageLv: 1, smithLv: 0, built: {}, decor: {}, diner: false, museum: false, meal: null, donated: {},
      lastResult: null, seenIntro: false, seenEnding: false,
      story: G.newStory(),
    };
    G.applyFacilities(V);
    return V;
  };
  G.newState = function () {
    return { version: D.SAVE_VERSION, village: G.newVillage(), run: null, settings: { sound: true, minimap: 1, bgmVol: 1, sfxVol: 1 },
      names: Object.assign({}, TS.Names.DEFAULT) };   // 主人公と恋人の名前（はじめからで決める。村のメニューの「名前の変更」で変えられる）
  };

  G.makeItem = function (S, id, extra) {
    const def = D.ITEMS[id];
    if (!def) throw new Error('unknown item ' + id);
    const it = { uid: S.village.nextUid++, id, plus: 0 };
    if (def.type === 'staff') it.charges = 4;
    return Object.assign(it, extra || {});
  };
  G.def = (it) => D.ITEMS[it.id];
  G.itemName = function (it) {
    const d = G.def(it);
    let n = d.name;
    if (it.plus) n += '+' + it.plus;
    if (d.type === 'staff') n += '[' + (it.charges || 0) + ']';
    return n;
  };
  G.sellPrice = function (it) {
    const d = G.def(it);
    if (d.noSell || d.loan) return 0;
    if (d.type === 'staff' && !it.charges) return Math.floor(d.sell / 3);
    return d.sell + (it.plus || 0) * D.SMITH.sellPerPlus;
  };
  G.canSell = (it) => !G.def(it).noSell && !G.def(it).loan && G.sellPrice(it) > 0;
  G.canStore = (it) => !G.def(it).noStore && !G.def(it).loan;

  // ---------- プレイヤー能力 ----------
  G.maxHpFor = (lvl, run) => D.PLAYER.baseHp + D.PLAYER.hpPerLevel * (lvl - 1) + (run && run.meal && D.MEALS[run.meal] ? (D.MEALS[run.meal].maxhp || 0) : 0);
  G.hungerTurns = (run) => Math.round(D.PLAYER.hungerTurns * (run.meal && D.MEALS[run.meal] ? (D.MEALS[run.meal].hungerMul || 1) : 1));
  G.equipped = function (bag, type) {
    return bag.find((it) => it.eq && G.def(it).type === type) || null;
  };
  /* 装備のセット（D.SETS）。装備はそれぞれ1つずつなので、今の装備から毎回計算する（紋章がなくなればすぐ外れる） */
  G.setsOf = function (bag) {
    const id = (t) => { const it = G.equipped(bag, t); return it ? it.id : null; };
    const w = id('weapon'), s = id('shield'), a = id('accessory');
    const sword = w === 'shinma_sword', crest = a === 'dragon_crest', aura = s === 'dragonic_shield';
    const hero = w === 'hero_sword_relic' && s === 'hero_shield_relic';   // 勇者の剣＋勇者の盾（2026年10月29日）
    return { swordCrest: sword && crest, swordShield: sword && aura, crestShield: crest && aura, all3: sword && crest && aura,
      heroSet: hero, reach: (sword && aura) || hero,   // reach：通常攻撃が正面2マス（真魔剛竜剣＋ドラゴニックオーラの盾、または勇者の剣＋勇者の盾）
      shieldRobe: s === 'phantom_shield' && a === 'demon_robe', robe: a === 'demon_robe' };
  };
  G.sets = (run) => G.setsOf(run.bag);
  G.playerAtk = function (run) {
    const w = G.equipped(run.bag, 'weapon');
    const meal = run.meal && D.MEALS[run.meal];
    const ac = G.equipped(run.bag, 'accessory');   // ボスの報酬のアクセサリーは攻撃力・防御力も上がる（竜の紋章・ファントムマスク）
    const st = G.sets(run);
    const atk = D.PLAYER.baseAtk + D.PLAYER.atkPerLevel * (run.player.lvl - 1) + (w ? G.def(w).atk + (w.plus || 0) : 0) + (meal && meal.atk || 0) + (ac && G.def(ac).atk || 0)
      + (st.swordCrest ? D.SETS.swordCrestAtk : 0);
    // 漆黒の盾＋大魔王のローブ：総攻撃力×0.8（四捨五入。ダメージの計算と同じ丸め方）。真魔剛竜剣なら下がらない
    return st.shieldRobe && !(w && w.id === 'shinma_sword') ? Math.round(atk * D.SETS.shieldRobeAtkMul) : atk;
  };
  G.playerDef = function (run) {
    const s = G.equipped(run.bag, 'shield');
    const meal = run.meal && D.MEALS[run.meal];
    const ac = G.equipped(run.bag, 'accessory');
    return (s ? G.def(s).def + (s.plus || 0) : 0) + (meal && meal.def || 0) + (ac && G.def(ac).def || 0) + (G.sets(run).crestShield ? D.SETS.crestShieldDef : 0);
  };

  // ---------- 地下30階：ティウの救援（オオカミが村の倉庫と荷物を運ぶ） ----------
  /* 流れ：大魔王バーン撃破 → run.final.rescue = 'pending' → 救援の会話で G.beginRescue（回復は1回だけ）→
   * 町の倉庫と同じように、預ける品・取り出す品を選ぶ（選び直しは何度でも。仮の交換予定 run.final.rescuePlan に保存）→
   * 「終える」の確認でOK → G.commitRescue（容量を確かめ直して一括で交換・rescue = 'done'）→ オオカミの演出（run.final.wolf）→ 31階へ。
   * 確定したあとは、同じ挑戦の中ではもう交換できない。
   * 預ける：持ち物の品（装備中でもよい。外れて能力とセットは計算し直し）。素材は村の素材箱（V.materials、帰ったときと同じ。倉庫の枠を使わない）へ。
   * 取り出す：倉庫の品、素材箱の素材（個数を選ぶ。持ち物では1個1枠、帰ったときと同じ扱い）。
   * 送れないのは、倉庫に入れられない品（帰還の巻物・貸出品）だけ */
  G.canRescue = (run) => !!(G.finalV3(run) && run.final.rescue === 'pending');
  /* 救援の回復（1回だけ）：HPと満腹度を今の最大まで・毒と拘束を治す（最大値は増やさない）。戻り値：回復したか */
  G.beginRescue = function (S) {
    const run = S.run;
    if (!G.canRescue(run) || run.final.rescueHealed) return false;
    run.final.rescueHealed = true;
    G.fullRecover(run);
    G.log(run, 'ティウが駆けつけた！ HPと満腹度が回復し、体の不調も消えた。');
    return true;
  };
  // HP・満腹度を今の最大まで、毒・拘束を治す（救援・真大魔王バーンの前の祈り）
  G.fullRecover = function (run) {
    const p = run.player;
    p.hp = p.maxhp; p.hunger = D.PLAYER.maxHunger; p.poison = 0; p.bound = 0; p.lowWarned = false; p.starveAcc = 0;
  };
  G.rescuePlan = (run) => (run.final.rescuePlan = run.final.rescuePlan || { out: [], in: [], mats: {} });
  // 預けられる品か（倉庫に入れられない品だけ不可。装備中・素材はよい）
  G.canRescueSend = (it) => G.canStore(it);
  /* 交換予定を確かめる。戻り値：{ ok, msg, out, inn, mats, bagAfter, storageAfter } */
  G.checkRescuePlan = function (S, plan) {
    const run = S.run, V = S.village;
    const out = [...new Set(plan.out || [])].map((u) => run.bag.find((i) => i.uid === u));
    const inn = [...new Set(plan.in || [])].map((u) => V.storage.find((i) => i.uid === u));
    if (out.some((x) => !x) || inn.some((x) => !x)) return { ok: false, msg: '見つからない品があります。' };
    const bad = out.find((it) => !G.canRescueSend(it));
    if (bad) return { ok: false, msg: G.itemName(bad) + 'は預けられません。' };
    const mats = {};
    for (const [id, n0] of Object.entries(plan.mats || {})) {
      const n = Math.floor(n0);
      if (!n) continue;
      if (!D.ITEMS[id] || D.ITEMS[id].type !== 'material' || n < 0) return { ok: false, msg: '素材の数が正しくありません。' };
      if (n > (V.materials[id] || 0)) return { ok: false, msg: D.ITEMS[id].name + 'が素材箱に足りません。' };
      mats[id] = n;
    }
    const nMats = Object.values(mats).reduce((a, n) => a + n, 0);
    const toStorage = out.filter((it) => G.def(it).type !== 'material').length;
    const bagAfter = run.bag.length - out.length + inn.length + nMats;
    const storageAfter = V.storage.length - inn.length + toStorage;
    if (bagAfter > D.BAG_SIZE) return { ok: false, msg: '持ち物が' + D.BAG_SIZE + '個をこえます。（交換のあと ' + bagAfter + '個）' };
    if (storageAfter > G.storageSize(V)) return { ok: false, msg: '倉庫がいっぱいになります。（交換のあと ' + storageAfter + '／' + G.storageSize(V) + '）' };
    return { ok: true, out, inn, mats, bagAfter, storageAfter };
  };
  /* 交換を確定する（1回だけ）。容量を確かめ直してから一括で動かし、救援を終える。失敗したら何も動かさない（救援は続く）。
   * 戻り値：{ ok, msg, sent, got, mats } */
  G.commitRescue = function (S, plan) {
    const run = S.run, V = S.village;
    if (!G.canRescue(run)) return { ok: false, msg: '今は荷物を運べません。' };
    const c = G.checkRescuePlan(S, plan || G.rescuePlan(run));
    if (!c.ok) return c;
    for (const it of c.out) { it.eq = false; run.bag.splice(run.bag.indexOf(it), 1); }
    for (const it of c.inn) V.storage.splice(V.storage.indexOf(it), 1);
    for (const it of c.out) {
      if (G.def(it).type === 'material') V.materials[it.id] = (V.materials[it.id] || 0) + 1;   // 素材は素材箱へ（帰ったときと同じ）
      else { delete it.bossReward; V.storage.push(it); }
    }
    for (const it of c.inn) { it.eq = false; run.bag.push(it); }
    let nm = 0;
    for (const [id, n] of Object.entries(c.mats)) { V.materials[id] -= n; for (let i = 0; i < n; i++) run.bag.push(G.makeItem(S, id)); nm += n; }
    run.final.rescue = 'done';
    run.final.rescuePlan = null;
    // ティウがオリハルコンを拾って、町まで持ち帰ってくれる（村の記録。このあと倒れても・途中で帰っても、町でティウから受け取れる。1回だけ）
    const st = V.story; if (!st.oriTiw) st.oriTiw = 'holding';
    run.final.wolf = { sent: c.out.length, got: c.inn.length + nm };
    G.log(run, 'オオカミが荷物を運んだ。（預けた ' + c.out.length + '個・受け取った ' + (c.inn.length + nm) + '個）');
    return { ok: true, sent: c.out.length, got: c.inn.length + nm };
  };
  // オオカミの演出を見せ終えた（読み込み直したときに出し直すための印を消す）
  G.wolfShown = function (S) { if (S.run && S.run.final) S.run.final.wolf = null; };

  // ---------- 村で拾える品 ----------
  /* 今拾える品の名前の一覧（条件を満たし、まだ拾っていないもの） */
  G.villagePickups = function (V) {
    const st = V.story || {}, found = st.found || {};
    return Object.keys(D.VILLAGE_PICKUPS || {}).filter((k) => !found[k] && (V.built || {})[D.VILLAGE_PICKUPS[k].need]);
  };
  /* 拾う。持ち物がいっぱいなら倉庫へ（倉庫がいっぱいでも届ける）。記録して二度と出さない。戻り値：{ ok, to: 'bag'|'storage', item } */
  G.takeVillagePickup = function (S, key) {
    const V = S.village, P = D.VILLAGE_PICKUPS[key];
    if (!P || !G.villagePickups(V).includes(key)) return { ok: false };
    const it = G.makeItem(S, P.item);
    let to = 'bag';
    if (V.bag.length < D.BAG_SIZE) V.bag.push(it); else { V.storage = V.storage || []; V.storage.push(it); to = 'storage'; }
    V.story.found = V.story.found || {}; V.story.found[key] = true;
    return { ok: true, to, item: it };
  };

  // ---------- 探索の開始 ----------
  G.canDepart = function (S) {
    if (S.run) return { ok: false, msg: '探索中です。' };
    return { ok: true };   // 帰還の巻物は出発画面で借りる（任意）。持ち物がいっぱいでも出発できる
  };
  /* 帰還の巻物の無料の貸し出し：1回の冒険（出発から村へ戻るまで）につき1枚まで。受け取りは任意。
   * V.scrollTaken：今度の冒険の分を受け取ったか。閉じる・開き直す・読み込み直しでは戻らず、
   * 巻物を手放しても（倉庫・売却・破棄）同じ準備中は再び出さない。冒険を終えて村へ戻ったら（帰還でも敗北でも）戻す（G.finishRun）。
   * 持ち物がいっぱいで受け取れなかったときは受取済みにしない */
  G.scrollStatus = function (S) {
    const V = S.village;
    if (V.scrollTaken) return { can: false, taken: true, msg: '今度の冒険の分は受取済みです。' };
    if (V.bag.length >= D.BAG_SIZE) return { can: false, taken: false, full: true, msg: '持ち物がいっぱいです。1枠空けると受け取れます。' };
    return { can: true, taken: false };
  };
  G.takeReturnScroll = function (S) {
    if (S.run) return { ok: false, msg: '探索中です。' };
    const st = G.scrollStatus(S);
    if (!st.can) return { ok: false, msg: st.msg };
    S.village.bag.push(G.makeItem(S, 'return_scroll'));
    S.village.scrollTaken = true;
    return { ok: true, msg: '帰還の巻物を借りた。' };
  };

  /* 大魔王のローブ（装備して出発）：21階から始められる。今の章のボスの階が21階より深いときだけ（ボスの階を飛ばさない） */
  G.DEEP_START = 21;
  G.canDeepStart = function (S, ch) {
    const ac = G.equipped(S.village.bag, 'accessory');
    return !!(ac && G.def(ac).acc === 'deep' && D.bossFloorOf(ch || S.village.story.chapter) > G.DEEP_START);
  };
  /* ---------- ボスとの再戦（たけの日記。D.REMATCH） ---------- */
  G.rematchOpen = (S) => !!S.village.story.defeated.vearn;
  G.rematchChapter = (id) => id === 'vearn' ? D.FINAL_CHAPTER : +Object.keys(D.CHAPTERS).find((c) => D.CHAPTERS[c].boss === id);
  // 日記の一覧：ok＝選べる（倒したことがある。大魔王バーンのセットは真大魔王バーンも）、wins＝再戦で勝った回数
  G.rematchList = function (S) {
    const st = S.village.story, W = S.village.rematchWins || {};
    return D.REMATCH.bosses.map((id) => ({ id, ch: G.rematchChapter(id), floor: D.bossFloorOf(G.rematchChapter(id), D.LAYOUT),
      name: id === 'vearn' ? D.ENEMIES.vearn.name + '・' + D.ENEMIES.truevearn.name : D.ENEMIES[id].name,
      ok: !!(st.defeated[id] && (id !== 'vearn' || st.defeated.truevearn)), wins: W[id] || 0 }));
  };
  // 再戦のボスの強さ：たけの攻撃力・防御・最大HPに合わせる（本編の強さより下げない）。戦いが始まるときに1回だけ
  G.rematchScale = function (run, e) {
    const RM = D.REMATCH, E = D.ENEMIES[e.type], pa = G.playerAtk(run), pd = G.playerDef(run), ph = run.player.maxhp;
    const def = Math.max(E.def, Math.round(pa * RM.defRate));
    const atk = Math.max(E.atk, Math.round(ph / RM.hpDiv + pd * 0.7));
    const hp = Math.max(E.hp, Math.round(RM.hits * Math.max(1, pa - def * 0.7)));
    e.def = def; e.atk = atk; e.maxhp = e.hp = hp; e.rematchScaled = true;
  };
  // 登場ムービーを見たことがあるか（再戦では毎回流すので「まだ」）
  G.introSeen = (S, id) => !(S.run && S.run.rematch) && !!(S.village.story.introSeen && S.village.story.introSeen[D.introSeenKey(id)]);
  G.depart = function (S, seed, opts) {
    const chk = G.canDepart(S);
    if (!chk.ok) return chk;
    const rm = opts && opts.rematch ? G.rematchList(S).find((b) => b.id === opts.rematch) : null;
    if (opts && opts.rematch && !(rm && rm.ok && G.rematchOpen(S))) return { ok: false, msg: 'そのボスとはまだ再戦できません。' };
    if (opts && opts.trial && !G.trialOpen(S)) return { ok: false, msg: '最後の試練の間の扉は、まだ開かない。' };
    const deep = !!(opts && opts.deep && G.canDeepStart(S, rm ? rm.ch : null));
    const V = S.village;
    // 出発は「全部できる」か「何もしない」か（2026年11月20日）：途中で失敗したら、持ち物・料理・回数を元に戻して失敗を返す（荷物が消えないように）
    const before = { bag: V.bag, meal: V.meal, runs: V.runs, run: S.run };
    try { return departBody(S, seed, opts, rm, deep); }
    catch (err) { V.bag = before.bag; V.meal = before.meal; V.runs = before.runs; S.run = before.run; return { ok: false, msg: '出発の準備中にエラーが起きました。持ち物はそのままです。（' + (err && err.message || err) + '）', error: true }; }
  };
  function departBody(S, seed, opts, rm, deep) {
    const V = S.village;
    V.runs++;
    if (seed === undefined) seed = (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0;
    const bag = V.bag;
    V.bag = [];
    // 帰還の巻物は自動では配らない（出発画面で借りる。G.takeReturnScroll）。帰還・敗北で必ず消える
    S.run = {
      seed, rng: R.create(seed), floor: 0, turn: 0, runGold: 0, bag,
      player: { x: 0, y: 0, lvl: 1, exp: 0, hp: G.maxHpFor(1), maxhp: G.maxHpFor(1), hunger: D.PLAYER.maxHunger,
        hungerAcc: 0, regenAcc: 0, starveAcc: 0, dir: 'down', lowWarned: false, poison: 0, poisonGuard: 0, bound: 0, bindGuard: 0 },
      enemies: [], floorItems: [], map: null, explored: null, stairs: null, returnPoint: null, portal: null,
      log: [], over: false, result: null, nextEnemyId: 1, killedBy: null, revealed: false,
      chapter: V.story.chapter, layout: D.LAYOUT, hazards: [], fog: 0,
      // 最終章：版3は v:3（30階で大魔王バーン、35階で真大魔王バーン）。skip：もう倒したボス（その階には出ない）。rescue：30階のティウの救援
      final: V.story.chapter === D.FINAL_CHAPTER ? { v: 3, stage: 'none', healed: false, cutsceneSeen: false, rescue: null,
        skip: { vearn: !!V.story.defeated.vearn, truevearn: !!V.story.defeated.truevearn } } : null,
    };
    // 再戦：そのボスの章のダンジョン（章は進まない）。大魔王バーンのセットは最終章（30階・33階のどちらも出る）
    if (rm) {
      S.run.rematch = { boss: rm.id };
      S.run.chapter = rm.ch;
      S.run.final = rm.id === 'vearn' ? { v: 3, stage: 'none', healed: false, cutsceneSeen: false, rescue: null, skip: { vearn: false, truevearn: false } } : null;
    }
    // 最後の試練の間（D.TRIAL）：章・物語は進まない。負けても持ち物を失わない（die）
    if (opts && opts.trial) { S.run.trial = true; S.run.chapter = D.FINAL_CHAPTER; S.run.final = null; }
    // 無事に帰還したときのレベル（D.KEEP_LEVEL。2026年11月3日・試験）：前回の探索で生きて帰っていれば、そのレベルと経験値から始める
    const kept = D.KEEP_LEVEL && V.keptLevel;
    if (kept && kept.lvl > 1) { const p = S.run.player; p.lvl = kept.lvl; p.exp = kept.exp || 0; p.maxhp = p.hp = G.maxHpFor(p.lvl, S.run); }
    // 食堂の料理（この探索だけ）
    if (V.meal && D.MEALS[V.meal]) {
      S.run.meal = V.meal;
      V.meal = null;
      const p = S.run.player;
      p.maxhp = p.hp = G.maxHpFor(p.lvl, S.run);
    }
    G.log(S.run, '{take}は遺跡へ出発した！' + (S.run.meal ? '（' + D.MEALS[S.run.meal].name + 'で元気いっぱい）' : ''));
    if (deep) G.log(S.run, '大魔王のローブの力で、' + G.DEEP_START + '階へ降り立った！');
    if (S.run.trial) enterTrialRoom(S); else enterFloor(S, deep ? G.DEEP_START : 1);
    if (!S.run.map || !S.run.player) throw new Error('階を作れませんでした');
    return { ok: true };
  }

  G.log = function (run, msg) {
    run.log.push(msg);
    if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
  };

  /* ---------- 最後の試練の間（D.TRIAL） ---------- */
  G.formsOpen = (S) => !!(S.village.story && S.village.story.trialCleared);
  G.trialOpen = (S) => { const d = S.village.story.defeated; return !!(d.truevearn && d.dragonbaran); };
  // 部屋を作って、すぐ戦い（登場ムービーなし。2体とも本来の強さ）
  function enterTrialRoom(S) {
    const run = S.run, T = D.TRIAL, p = run.player;
    run.floor = T.floor;
    const gen = DG.generate(T.floor, run.rng, { boss: true, arenaOnly: true });
    run.map = gen.map; run.map.theme = 'arena_baran'; run.map.bg = 'TRIAL_ROOM';
    run.hazards = []; run.fog = 0; run.sense = 0; p.half = 0;
    run.stairs = null; run.returnPoint = null; run.crack = null; run.portal = null; run.revealed = true;
    run.enemies = []; run.floorItems = [];
    run.explored = new Array(run.map.w * run.map.h).fill(1);
    p.x = T.start.x; p.y = T.start.y; p.dir = 'up';
    const A = run.map.rooms[0];
    run.bossFight = { x: A.x, y: A.y, w: A.w, h: A.h, engaged: false, intro: 'done' };
    for (const [id, x, y] of T.bosses) { const b = makeEnemy(run, id, x, y); b.boss = true; run.enemies.push(b); }
    G.updateVision(run);
    G.log(run, T.name + '。' + T.bosses.map(([id]) => D.ENEMIES[id].name).join('と') + 'が待ち構えている！');
    engageBoss(S, [], false);
  }
  // 試練の間のボスを倒した：もう1体が残っていれば続き。2体とも倒したら勝ち（初めてなら称号と記念の品）・帰還口
  function trialBossDown(S, e, ev) {
    const run = S.run, V = S.village, st = V.story, T = D.TRIAL;
    V.bossKills[e.type] = (V.bossKills[e.type] || 0) + 1;
    run.enemies = run.enemies.filter((o) => !(o.summoned && o.master === e.id));
    const left = run.enemies.filter((o) => o.boss);
    if (left.length) {
      G.log(run, D.ENEMIES[e.type].name + 'を倒した！ 残るは' + left.map((o) => D.ENEMIES[o.type].name).join('と') + '！');
      ev.push({ t: 'bossDown', boss: e.type, trialLeft: left.length });
      return;
    }
    run.bossFight.won = true;
    run.enemies = run.enemies.filter((o) => !o.clone && !o.summoned);
    run.hazards = []; run.fog = 0; run.player.bound = 0;
    st.trialWins = (st.trialWins || 0) + 1;
    const center = G.arenaCenter(run, []);
    run.portal = DG.same(center, run.player) ? DG.freeTile(run.map, run.rng, [run.player], run.map.rooms[0]) : center;
    G.log(run, T.name + 'の試練を越えた！ 帰還口が開いた。');
    if (st.trialWins === 1) {
      st.trialCleared = true;
      const taken = [run.player, run.portal];
      const spot = DG.freeTile(run.map, run.rng, taken, run.map.rooms[0]);
      if (spot) run.floorItems.push({ x: spot.x, y: spot.y, item: Object.assign(G.makeItem(S, T.reward), { bossReward: true }) });
      G.log(run, '称号「' + T.title + '」を手に入れた！ 記念の「' + D.ITEMS[T.reward].name + '」が現れた。');
    }
    ev.push({ t: 'bossDown', boss: e.type }, { t: 'portal' }, { t: 'trialWin', first: st.trialWins === 1 });
  }
  function enterFloor(S, floor) {
    const run = S.run, rng = run.rng;
    run.floor = floor;
    S.village.bestFloor = Math.max(S.village.bestFloor, floor);
    const Fdef = G.F(run), ch = G.chapterOf(run);
    const rpFloors = ch === 'legacy' ? D.RETURN_POINT_FLOORS : D.returnFloors(ch);
    // 帰還の祠は25階に1回だけ。ただしボスの階には置かない（第3章は25階がボスの階なので出ない）
    // 最終章（版3・版4）の2体のボスの階は、ボスを倒したあとの再探索でも玉座の間（ボスの階の形）。
    // 30階は大魔王バーンの玉座の間（D.THRONE_ROOM。下の通路から入る）で、撃破後は時空の亀裂から先へ。
    // 真大魔王バーンの階（版4は33階・版3は35階）は以前の形のまま。版3だけ、そこにも時空の亀裂（以前の仕様）
    const FF = G.finalFloors(run);
    const throne = !Fdef.hidden && G.finalV3(run) && Object.values(FF).includes(floor);   // 隠しダンジョンの階は別（玉座の間ではない）
    const throne30 = throne && floor === FF.vearn;
    // 隠しダンジョン：部屋の大きい地図（D.HIDDEN_MAP）。帰還の祠は無い
    // 通常バラン戦（第4章）：背景の絵の部屋（D.BARAN_ROOM。下の通路から入る）。竜魔神バラン（隠しダンジョン）には使わない
    const room = Fdef.boss === 'baran' ? D.BARAN_ROOM_LAYOUT || 'BARAN_ROOM' : null;
    // 33階・真大魔王バーン（版4）：正方形の決戦場だけ（前室・通路・最初に置く道具なし）。倒したあとに来ても同じ形。版3の35階は以前の形のまま
    const arenaOnly = throne && !throne30 && G.layoutOf(run) >= 4;
    const genOpts = { boss: !!Fdef.boss || throne, throne: throne30, arenaOnly, room, hidden: !!Fdef.hidden, returnPoint: !Fdef.hidden && !Fdef.boss && !throne && rpFloors.includes(floor) };
    // 固定マップ（D.FIXED_MAP_FLOORS。1〜32階）：ボス・以前の版の探索には使わない。隠しダンジョンの階は別の一覧（D.FIXED_MAP_HIDDEN。広い地図）。
    // 候補はこの階の乱数で選ぶ。同じ探索ですでに使った地図は避ける（run.fixedUsed。候補が尽きたら全部から）
    const fixedList = Fdef.hidden ? D.FIXED_MAP_HIDDEN : D.FIXED_MAP_FLOORS;
    const fixedAll = (fixedList && fixedList[floor] || []).filter((id) => D.FIXED_MAPS && D.FIXED_MAPS[id]);
    const fixedNew = fixedAll.filter((id) => !(run.fixedUsed || []).includes(id));
    const fixedIds = fixedNew.length ? fixedNew : fixedAll;
    const fixedId = fixedIds.length && !genOpts.boss && ch !== 'legacy' ? fixedIds[R.int(rng, 0, fixedIds.length - 1)] : null;
    if (fixedId) run.fixedUsed = (run.fixedUsed || []).concat(fixedId);
    const gen = fixedId ? DG.generateFixed(fixedId, floor, rng, genOpts) : DG.generate(floor, rng, genOpts);
    run.hazards = []; run.fog = 0; run.sense = 0;   // 気配察知は階を移ると切れる
    run.player.half = 0;   // 2回行動の途中は、階を移ると数え直す
    run.map = gen.map;
    // ボスの部屋の見た目（地域）は、作ったときのものを地図に残す。最終章のボスは倒すと階の定義からボスが外れ、地域が変わってしまうため
    //（例：33階の白い異空間が、真大魔王バーンを倒した直後に魔王の城の見た目になっていた）。見た目だけで、判定には使わない
    if (Fdef.boss) run.map.theme = Fdef.theme;
    if (Fdef.boss && D.BOSS_ROOM_PREVIEW && D.BOSS_ROOM_PREVIEW[Fdef.boss] && !run.map.bg && G.layoutOf(run) >= 2) run.map.bg = D.BOSS_ROOM_PREVIEW[Fdef.boss];
    // 1枚絵のボス部屋（本番。D.BOSS_ROOM_ART：竜魔神バラン）。下から入る今の形の地図だけ（以前の左から入る形で作った階は今までの描き方）
    if (Fdef.boss && D.BOSS_ROOM_ART && D.BOSS_ROOM_ART[Fdef.boss] && !run.map.bg && G.layoutOf(run) >= 2) run.map.bg = D.BOSS_ROOM_ART[Fdef.boss];   // パーツ方式のプレビューだけ（本番は空）
    run.stairs = gen.stairs;
    run.returnPoint = gen.returnPoint;
    run.crack = null;
    if (throne && !Fdef.boss) {
      if (throne30) { run.stairs = null; run.crack = G.throneCrack(run.map); }   // 30階（倒したあと）：玉座の右手前に時空の亀裂（下り階段は無い）
      else {
        /* 真大魔王バーンの階（倒したあと）：下への階段は無い。帰れるように前室に帰還の祠を置く。
         * 版3（35階）だけ、ミストが逃げた時空の亀裂が残る（以前の仕様。版4の隠しダンジョンの入口は30階の亀裂） */
        run.stairs = null;
        if (G.layoutOf(run) < 4) run.crack = G.throneBack(run.map);
        run.returnPoint = DG.freeTile(run.map, rng, [gen.start], run.map.rooms[0]);
      }
    }
    run.portal = null;
    run.revealed = false;
    run.enemies = [];
    run.floorItems = [];
    run.explored = new Array(run.map.w * run.map.h).fill(0);
    const p = run.player;
    p.x = gen.start.x; p.y = gen.start.y;
    const F = Fdef;
    const occupied = [gen.start];
    if (gen.stairs) occupied.push(gen.stairs);
    if (gen.returnPoint) occupied.push(gen.returnPoint);

    // 道具（33階の決戦場には置かない。持ってきた道具は使える）
    const nItems = run.map.arenaOnly ? 0 : R.int(rng, F.itemCount[0], F.itemCount[1]);
    for (let i = 0; i < nItems; i++) {
      const room = F.boss ? run.map.rooms[0] : null;
      const pos = DG.freeTile(run.map, rng, occupied, room);
      if (!pos) break;
      occupied.push(pos);
      // 30階から：置く道具のうち D.ORICHALCUM.floor の割合でオリハルコン
      const id = run.floor >= D.ORICHALCUM.from && R.chance(rng, D.ORICHALCUM.floor) ? 'orichalcum' : R.weighted(rng, F.items);
      run.floorItems.push({ x: pos.x, y: pos.y, item: G.makeItem(S, id, D.ITEMS[id].type === 'staff' ? { charges: R.int(rng, 3, 5) } : null) });
    }
    const nGold = R.int(rng, F.goldCount[0], F.goldCount[1]);
    for (let i = 0; i < nGold; i++) {
      const pos = DG.freeTile(run.map, rng, occupied);
      if (!pos) break;
      occupied.push(pos);
      run.floorItems.push({ x: pos.x, y: pos.y, gold: D.goldAmount(floor, R.next(rng)) });
    }
    // 敵（最初はプレイヤーと同じ部屋には置かない）
    const nEnemies = R.int(rng, F.enemyCount[0], F.enemyCount[1]);
    const otherRooms = run.map.rooms.filter((r) => r.id !== gen.startRoom);
    for (let i = 0; i < nEnemies; i++) {
      const pos = DG.freeTile(run.map, rng, occupied, R.pick(rng, otherRooms));
      if (!pos || DG.roomAt(run.map, pos.x, pos.y).id === gen.startRoom) continue;
      occupied.push(pos);
      run.enemies.push(makeEnemy(run, R.weighted(rng, F.enemies), pos.x, pos.y));
    }
    // ミミック（隠しダンジョンの強敵の階）：床のお宝に化けて置く。たけのいる部屋には置かない
    if (F.mimics) for (let i = 0, n = R.int(rng, F.mimics[0], F.mimics[1]); i < n; i++) {
      const pos = DG.freeTile(run.map, rng, occupied, R.pick(rng, otherRooms));
      if (!pos || DG.roomAt(run.map, pos.x, pos.y).id === gen.startRoom) continue;
      occupied.push(pos);
      const m = makeEnemy(run, 'mimic', pos.x, pos.y); m.disguised = true;
      run.enemies.push(m);
    }
    placeMonsterHouse(S, gen, occupied);
    placeMerchant(S, gen);
    placeRareKing(S, gen, occupied);
    run.bossFight = null;
    if (F.boss) {
      /* ボス部屋：ボスは部屋の中央で待ち、たけが部屋の中へ初めて入ったときに戦いが始まる（run.bossFight.engaged）。
       * ボスと呼び出された敵は、この部屋の中だけを動く */
      const room = DG.roomAt(run.map, gen.bossPos.x, gen.bossPos.y) || run.map.rooms[run.map.rooms.length - 1];
      run.bossFight = { x: room.x, y: room.y, w: room.w, h: room.h, engaged: false };
      const c = G.arenaCenter(run, occupied);
      const b = makeEnemy(run, F.boss, c.x, c.y);
      b.boss = true;
      run.enemies.push(b);
      if (run.final && !G.finalV3(run) && F.boss === 'vearn') { run.final.stage = 'battle1'; run.final.healed = false; run.final.cutsceneSeen = false; S.village.story.finalStage = 'battle1'; }
    }
    G.log(run, '地下' + floor + '階　' + G.areaName(F));
    if (F.strong) G.log(run, '強敵の気配がする……。');
    if (run.returnPoint) G.log(run, 'この階には村へ帰れる「帰還の祠」がある。');
    if (F.boss) G.log(run, '奥から大きな気配がする…。' + D.ENEMIES[F.boss].name + 'が部屋の奥で待ち構えている！');
    G.updateVision(run);
  }

  /* モンスターハウス：敵とお宝の多い部屋。階を作るときに一度だけ置く（出入りや再読み込みで作り直さない）。
   * 開始部屋・帰還の祠のある部屋・ボス階は対象外。敵は深さに合った通常の出現表から選び、重ならないように置く。
   * 部屋の敵は眠っていて、たけが初めて部屋に入ると目を覚ます（その直後のターンは動かない＝入室直後の追加攻撃なし）。 */
  function placeMonsterHouse(S, gen, occupied) {
    const run = S.run, rng = run.rng, f = run.floor, F = G.F(run), MH = D.MONSTER_HOUSE;
    run.map.monsterHouse = null;
    if (F.boss || f < MH.minFloor || !R.chance(rng, MH.chance)) return;
    const rp = run.returnPoint;
    const cand = run.map.rooms.filter((r) => r.id !== gen.startRoom && r.w * r.h >= MH.minArea &&
      !(rp && rp.x >= r.x && rp.x < r.x + r.w && rp.y >= r.y && rp.y < r.y + r.h));
    if (!cand.length) return;
    const room = R.pick(rng, cand);
    run.map.monsterHouse = room.id;
    const free = [];
    for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) {
      if (occupied.some((o) => o.x === x && o.y === y) || G.enemyAt(run, x, y)) continue;
      free.push({ x, y });
    }
    // 空きマスが少なく4体置けない部屋はモンスターハウスにしない（道具・階段などで埋まっていることがある）
    if (Math.floor(free.length * 0.6) < 4) { run.map.monsterHouse = null; return; }
    R.shuffle(rng, free);
    const nE = Math.min(MH.enemiesMax, 4 + Math.floor(room.w * room.h / 6), Math.floor(free.length * 0.6));
    for (let i = 0; i < nE; i++) {
      const pos = free.pop();
      occupied.push(pos);
      const e = makeEnemy(run, R.weighted(rng, F.enemies), pos.x, pos.y);
      e.mh = true; e.sleep = 999;
      run.enemies.push(e);
    }
    const nI = MH.extraItems + Math.floor(f / 10);
    for (let i = 0; i < nI && free.length; i++) {
      const pos = free.pop();
      occupied.push(pos);
      if (i % 3 === 2) { run.floorItems.push({ x: pos.x, y: pos.y, gold: D.goldAmount(f, R.next(rng)) * 2 }); continue; }
      // 30階から：置く道具のうち D.ORICHALCUM.floor の割合でオリハルコン
      const id = run.floor >= D.ORICHALCUM.from && R.chance(rng, D.ORICHALCUM.floor) ? 'orichalcum' : R.weighted(rng, F.items);
      run.floorItems.push({ x: pos.x, y: pos.y, item: G.makeItem(S, id, D.ITEMS[id].type === 'staff' ? { charges: R.int(rng, 3, 5) } : null) });
    }
  }
  /* 謎の旅商人：階を作るときに一度だけ決める（出現・場所・品ぞろえ・価格・在庫は run.merchant に保存。
   * 再読み込みや話しかけ直しで作り直さない）。この階の乱数とは別の乱数を使い、ほかの出現を変えない。
   * 場所：ふつうの部屋（3×3以上。モンスターハウス・開始部屋以外）の角のマス。入口（通路）のとなり・階段・帰還の祠・道具・敵の上には置かない。 */
  /* レア敵メタルキング（D.RARE_KING）：階を作るときに一度だけ抽選（その階の種から作る別の乱数。階の作り方の乱数は変えない＝今までの階はそのまま）。
   * 本編21〜30階（4%）・隠しダンジョン（8%）。ボスの階には出ない。モンスターハウスと、たけのいる部屋には置かない。1階に1匹まで */
  function placeRareKing(S, gen, occupied) {
    const run = S.run, f = run.floor, K = D.RARE_KING, F = G.F(run);
    if (!K || F.boss) return;
    const chance = run.hidden ? K.hiddenChance : (f >= K.main.from && f <= K.main.to ? K.main.chance : 0);
    if (!chance) return;
    const kr = R.create(((run.seed ^ Math.imul(f + 7, 0x85EBCA6B)) >>> 0) ^ 0x2545F491);
    if (!R.chance(kr, chance)) return;
    const m = run.map, rooms = m.rooms.filter((r) => r.id !== gen.startRoom && r.id !== m.monsterHouse);
    for (let i = 0; i < 12 && rooms.length; i++) {
      const pos = DG.freeTile(m, kr, occupied, R.pick(kr, rooms));
      if (!pos || DG.same(pos, run.stairs) || (run.returnPoint && DG.same(pos, run.returnPoint))) continue;
      const r = DG.roomAt(m, pos.x, pos.y);
      if (!r || r.id === gen.startRoom || r.id === m.monsterHouse) continue;
      occupied.push(pos);
      const e = makeEnemy(run, K.type, pos.x, pos.y);
      run.enemies.push(e);
      run.rareNotice = true;   // 画面に「ただならぬ気配を感じる…」（一度だけ）
      G.log(run, 'ただならぬ気配を感じる……。');
      return;
    }
  }
  function placeMerchant(S, gen) {
    const run = S.run, f = run.floor, M = D.MERCHANT, F = G.F(run);
    run.merchant = null;
    if (F.boss || f < M.minFloor || f >= G.maxFloor(run)) return;
    const mr = R.create(((run.seed ^ Math.imul(f + 1, 0x9E3779B1)) >>> 0) ^ 0x5bd1e995);
    if (!R.chance(mr, M.chance)) return;
    const m = run.map, W = m.w;
    const roomTile = (x, y) => { const r = DG.roomAt(m, x, y); return !!r; };
    const blocked = (x, y) => (run.stairs && DG.same(run.stairs, { x, y })) || (run.returnPoint && DG.same(run.returnPoint, { x, y })) ||
      DG.same(gen.start, { x, y }) || G.itemAt(run, x, y) || G.enemyAt(run, x, y);
    const rooms = R.shuffle(mr, m.rooms.filter((r) => r.id !== gen.startRoom && r.id !== m.monsterHouse && r.w >= 3 && r.h >= 3));
    for (const r of rooms) {
      const corners = R.shuffle(mr, [[r.x, r.y], [r.x + r.w - 1, r.y], [r.x, r.y + r.h - 1], [r.x + r.w - 1, r.y + r.h - 1]]);
      for (const [x, y] of corners) {
        if (blocked(x, y)) continue;
        let nearDoor = false;   // 8方向のとなりに、部屋の外の歩ける所（通路）があれば入口のそば
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && DG.passable(m, x + dx, y + dy) && !roomTile(x + dx, y + dy)) nearDoor = true;
        if (nearDoor) continue;
        // 品ぞろえ：この階で並べられる素材のうち、貴重なものから最大3種類
        run.merchant = { x, y, stock: merchantStock(f, mr), met: false };
        return;
      }
    }
  }
  G.merchantAt = (run, x, y) => !!(run.merchant && run.merchant.x === x && run.merchant.y === y);
  // 敵が入れないマス（ほかの敵・商人）
  const blockedForEnemy = (run, x, y) => !!G.enemyAt(run, x, y) || G.merchantAt(run, x, y);
  // 払えるお金：探索中のお金＋村の資金
  G.merchantWallet = (S) => ({ run: S.run ? S.run.runGold : 0, village: S.village.funds, total: (S.run ? S.run.runGold : 0) + S.village.funds });
  /* 商人から1つ買う。ターンは進まない。お金・持ち物の空き・在庫を確かめてから、まとめて差し引く。
   * 戻り値 { ok, msg, paidRun, paidVillage } */
  G.merchantBuy = function (S, idx) {
    const run = S.run, V = S.village;
    if (!run || run.over || !run.merchant) return { ok: false, msg: '商人がいない。' };
    const g = run.merchant.stock[idx];
    if (!g) return { ok: false, msg: 'その品はない。' };
    if (g.left <= 0) return { ok: false, msg: '売り切れです。' };
    if (run.bag.length >= D.BAG_SIZE) return { ok: false, msg: '持ち物がいっぱいです（' + D.BAG_SIZE + '個まで）。' };
    const w = G.merchantWallet(S);
    if (w.total < g.price) return { ok: false, msg: 'お金が足りません（あと' + (g.price - w.total) + 'G）。' };
    const paidRun = Math.min(run.runGold, g.price), paidVillage = g.price - paidRun;
    run.runGold -= paidRun; V.funds -= paidVillage;
    g.left--;
    run.bag.push(G.makeItem(S, g.id));
    G.log(run, D.MERCHANT.name + 'から' + D.ITEMS[g.id].name + 'を' + g.price + 'Gで買った。');
    return { ok: true, msg: D.ITEMS[g.id].name + 'を買った。', paidRun, paidVillage };
  };

  /* 旅商人の買い取り：お宝の分類（type: 'treasure'）で、町で売れる品だけ。名前や見た目では判定しない。
   * 武器・盾・アクセサリー・素材・消耗品・売れないお宝（noSell）は買い取らない。値段は町の売値の50%（切り捨て） */
  G.merchantBuysItem = (it) => !!it && G.def(it).type === 'treasure' && G.canSell(it);
  G.merchantSellPrice = (it) => (G.merchantBuysItem(it) ? Math.floor(G.sellPrice(it) * D.MERCHANT.buyRate) : 0);
  /* 旅商人にお宝を1つ売る。ターンは進まない。代金は探索中のお金へ。戻り値 { ok, msg, price } */
  G.merchantSell = function (S, uid) {
    const run = S.run;
    if (!run || run.over || !run.merchant) return { ok: false, msg: '商人がいない。' };
    const it = run.bag.find((i) => i.uid === uid);
    if (!it) return { ok: false, msg: 'その品は持っていない。' };
    if (!G.merchantBuysItem(it)) return { ok: false, msg: G.itemName(it) + 'は買い取ってもらえない（お宝だけ）。' };
    const price = G.merchantSellPrice(it);
    run.bag.splice(run.bag.indexOf(it), 1);
    run.runGold += price;
    G.log(run, D.MERCHANT.name + 'に' + G.itemName(it) + 'を' + price + 'Gで売った。');
    return { ok: true, msg: G.itemName(it) + 'を' + price + 'Gで売った。', price };
  };

  // ---------- なくしたボスの報酬の買い戻し ----------
  /* 対象の品と値段：章の報酬の品（D.CHAPTERS[c].reward.items）。値段は報酬をくれたボス（D.MERCHANT.buyback）。値段の決まっていないボスは対象外 */
  G.buybackPrice = function (id) {
    for (const C of Object.values(D.CHAPTERS)) if (C.reward.items.includes(id) && D.MERCHANT.buyback[C.boss]) return { boss: C.boss, price: D.MERCHANT.buyback[C.boss] };
    const X = (D.MERCHANT.buybackItems || {})[id];   // 竜の紋章など、章の報酬でない品（boss なし）
    if (X) return { boss: null, price: X.price, note: X.note };
    return null;
  };
  G.markBossObtained = function (V, id) { if (G.buybackPrice(id)) { V.bossObtained = V.bossObtained || {}; V.bossObtained[id] = true; } };
  /* 今その品を持っているか（なくしていないか）：持ち物（装備中を含む）・倉庫・探索中の持ち物・この階の床（未回収の報酬・落とした品）・
   * 展示室に寄贈済み。ティウの交換予定は持ち物・倉庫の品の番号を指すだけなので、品はどちらかにある */
  G.holdsItem = function (S, id) {
    const V = S.village, run = S.run;
    const has = (list) => (list || []).some((it) => it && it.id === id);
    if (has(V.bag) || has(V.storage)) return true;
    if (run && (has(run.bag) || (run.floorItems || []).some((f) => f.item && f.item.id === id))) return true;
    if ((V.donated || {})[id]) return true;
    return false;
  };
  /* 竜魔神バランの報酬（D.DRAGON_KING.rewards）のうち、所有していない品。
   * 所有＝装備中・持ち物・倉庫・村のかばん・床に落ちたまま（未回収・帰還時に倉庫へ届く品）・展示室（G.holdsItem）。
   * アクセサリーの竜の紋章は、村の赤い橋の向こうでまだ拾っていない間も「未回収」として出さない（あとで二重に手に入らないように） */
  G.dragonKingRewards = function (S) {
    const st = S.village.story || {}, found = st.found || {};
    return D.DRAGON_KING.rewards.filter((id) => {
      if (G.holdsItem(S, id)) return false;
      const pk = Object.keys(D.VILLAGE_PICKUPS || {}).find((k) => D.VILLAGE_PICKUPS[k].item === id);
      if (pk && !found[pk]) return false;
      return true;
    });
  };
  /* 買い戻せる品：入手履歴があって、今は持っていない品。ボスを倒しただけで、まだ受け取っていない品は対象にしない */
  G.buybackList = function (S) {
    const V = S.village, out = [];
    for (const C of Object.values(D.CHAPTERS)) for (const id of C.reward.items) {
      const bp = G.buybackPrice(id);
      if (!bp || out.some((x) => x.id === id) || !(V.bossObtained || {})[id] || G.holdsItem(S, id)) continue;
      out.push({ id, boss: bp.boss, price: bp.price });
    }
    // 竜の紋章など：入手履歴（竜魔神バランの報酬を拾った）か、村で拾ったことがあれば（D.VILLAGE_PICKUPS）
    const found = (V.story || {}).found || {};
    for (const [id, X] of Object.entries(D.MERCHANT.buybackItems || {})) {
      const bp = G.buybackPrice(id), pk = Object.keys(D.VILLAGE_PICKUPS || {}).find((k) => D.VILLAGE_PICKUPS[k].item === id);
      const got = (V.bossObtained || {})[id] || (pk && found[pk]) || (X.story || []).some((k) => (V.story || {})[k])   // 勇者の剣・盾：村で受け取った記録
        || !!(X.defeated && ((V.story || {}).defeated || {})[X.defeated]);   // ドラゴニックオーラの盾：竜魔神バランを倒した
      if (out.some((x) => x.id === id) || !got || G.holdsItem(S, id)) continue;
      out.push({ id, boss: null, price: bp.price, note: bp.note });
    }
    return out;
  };
  /* 1個買い戻す。ターンは進まない。買う直前に持っているかを確かめ直す。払い方は素材と同じ（探索中のお金から先に、足りない分は村の資金）。
   * 強化値は付かない（+0の新しい品）。戻り値 { ok, msg, paidRun, paidVillage } */
  G.merchantBuyback = function (S, id) {
    const run = S.run, V = S.village;
    if (!run || run.over || !run.merchant) return { ok: false, msg: '商人がいない。' };
    const g = G.buybackList(S).find((x) => x.id === id);
    if (!g) return { ok: false, msg: 'その品は買い戻せない（持っている・まだ手に入れていない）。' };
    if (run.bag.length >= D.BAG_SIZE) return { ok: false, msg: '持ち物がいっぱいです（' + D.BAG_SIZE + '個まで）。' };
    const w = G.merchantWallet(S);
    if (w.total < g.price) return { ok: false, msg: 'お金が足りません（あと' + (g.price - w.total) + 'G）。' };
    const paidRun = Math.min(run.runGold, g.price), paidVillage = g.price - paidRun;
    run.runGold -= paidRun; V.funds -= paidVillage;
    run.bag.push(G.makeItem(S, id));
    G.log(run, D.MERCHANT.name + 'から' + D.ITEMS[id].name + 'を' + g.price + 'Gで買い戻した。');
    return { ok: true, msg: D.ITEMS[id].name + 'を買い戻した。', paidRun, paidVillage };
  };

  // ---------- 商人の呼鈴 ----------
  // 品ぞろえ（ふつうの旅商人と同じ：この階で並べられる素材のうち、貴重なものから最大3種類。値段は固定）
  function merchantStock(f, mr) {
    const M = D.MERCHANT;
    return M.goods.filter((gd) => f >= gd.from).sort((a, b) => b.price - a.price).slice(0, M.maxKinds)
      .map((gd) => ({ id: gd.id, price: Math.round(gd.price * (1 + (R.next(mr) * 2 - 1) * M.priceSpread) / 10) * 10, left: R.int(mr, M.stock[0], M.stock[1]) }));
  }
  /* 呼べるか。ボス戦中（ボス部屋の戦いが終わっていない階）・もう商人がいる階では呼べない。戻り値：理由の文（呼べるなら null） */
  G.bellBlock = function (S) {
    const run = S.run;
    if (!run || run.over) return '探索中だけ使える。';
    if (run.bossFight && !run.bossFight.won) return 'ボスのいる階では、呼鈴の音が届かない。';
    if (run.merchant) return '旅商人はもうこの階にいる。';
    return null;
  };
  /* 歩いて行ける安全な空きマス（部屋の中・たけから4マス以上・階段や道具や敵の上でない・モンスターハウスの部屋でない）に商人を置く。
   * 置けたら true（呼鈴を使った扱い）。置けなければ false（呼鈴は減らない） */
  G.summonMerchant = function (S) {
    const run = S.run, m = run.map, p = run.player;
    if (G.bellBlock(S)) return false;
    const W = m.w, seen = new Uint8Array(W * m.h), q = [[p.x, p.y]]; seen[p.y * W + p.x] = 1;
    const cand = [];
    const taken = (x, y) => [run.stairs, run.returnPoint, run.portal, run.crack].some((o) => o && o.x === x && o.y === y) || G.itemAt(run, x, y) || G.enemyAt(run, x, y) || (x === p.x && y === p.y);
    while (q.length) {
      const [x, y] = q.shift();
      const r = DG.roomAt(m, x, y);
      if (r && r.id !== m.monsterHouse && Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) >= 4 && !taken(x, y)) cand.push({ x, y });
      for (const [dx, dy] of Object.values(DIRS)) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= m.h || seen[ny * W + nx] || !G.canStep(m, x, y, dx, dy)) continue;
        seen[ny * W + nx] = 1; q.push([nx, ny]);
      }
    }
    if (!cand.length) return false;
    const pos = cand[R.int(run.rng, 0, cand.length - 1)];
    run.merchant = { x: pos.x, y: pos.y, stock: merchantStock(run.floor, run.rng), met: false, called: true };
    return true;
  };

  // たけがモンスターハウスに初めて入ったか（入ったら敵が目を覚ます）
  function checkMonsterHouse(run, ev) {
    const m = run.map;
    if (m.monsterHouse == null || run.mhTriggered) return;
    const r = DG.roomAt(m, run.player.x, run.player.y);
    if (!r || r.id !== m.monsterHouse) return;
    run.mhTriggered = true;
    for (const e of run.enemies) if (e.mh && e.sleep > 0) { e.sleep = 0; e.hold = 1; }
    G.log(run, 'モンスターハウスだ！');
    ev.push({ t: 'monsterHouse' });
  }
  G.checkMonsterHouse = checkMonsterHouse;

  function makeEnemy(run, type, x, y) {
    const E = D.ENEMIES[type], f = run.floor;
    const k = E.noScale ? 0 : Math.max(0, f - (E.base || 1));
    const cm = E.noScale ? 1 : D.chapterMul(run.chapter, f);   // 章が進むと少しずつ強く（浅い階はほぼ同じ）
    // hpRange：深さで増えないHPの幅（メタルスライム 3〜5）
    const hp = E.hpRange ? R.int(run.rng, E.hpRange[0], E.hpRange[1]) : Math.round(E.hp * (1 + D.ENEMY_SCALE.hp * k) * cm);
    return {
      id: run.nextEnemyId++, type, x, y, hp, maxhp: hp,
      atk: Math.round(E.atk * (1 + D.ENEMY_SCALE.atk * k) * cm),
      def: E.def,
      exp: Math.round(E.exp * (1 + D.ENEMY_SCALE.exp * k)),
      sleep: E.ai === 'dormant' ? 9999 : 0,
      tx: null, ty: null, acts: 0, dir: 'down', cycle: 0, rest: 0, charge: null, stolen: 0,
    };
  }
  G.makeEnemy = makeEnemy;
  /* 読み込んだ探索の敵の能力を、今のデータで計算し直す（2026年10月21日）。敵の能力は階を作ったときに決まって保存されるので、
   * 調整（例：ギガンテスを弱めた）のあとも、作ってあった階の敵は以前の数値のままだった。ボスは対象外（怒りで攻撃が上がるなど、戦いの途中の変化を保つ）。
   * HPは今の割合を保つ。経験値・状態（眠り・予告・盗んだお金など）はそのまま。HPの幅で決まる敵（メタルスライム）はHPを変えない */
  G.restatEnemy = function (run, e) {
    const E = D.ENEMIES[e.type];
    if (!E || e.boss) return;
    const f = run.floor, k = E.noScale ? 0 : Math.max(0, f - (E.base || 1)), cm = E.noScale ? 1 : D.chapterMul(run.chapter, f);
    e.atk = Math.round(E.atk * (1 + D.ENEMY_SCALE.atk * k) * cm);
    e.def = E.def;
    if (!E.hpRange) {
      const mx = Math.round(E.hp * (1 + D.ENEMY_SCALE.hp * k) * cm);
      if (mx !== e.maxhp && e.maxhp > 0) { e.hp = Math.max(1, Math.min(mx, Math.round(e.hp * mx / e.maxhp))); e.maxhp = mx; }
    }
  };
  // 階の名前（隠しダンジョンは地域の名前の代わりに「時空の狭間」）
  G.areaName = (F) => F.areaName || D.THEMES[F.theme].name;

  // ---------- 視界 ----------
  // 部屋の中（入口のマスを含む）なら部屋全体と周囲の壁、通路では周囲1マスが見える。
  G.roomForView = function (run, x, y) {
    const m = run.map;
    let r = DG.roomAt(m, x, y);
    if (r) return r;
    for (const [dx, dy] of Object.values(DIRS4)) {
      r = DG.roomAt(m, x + dx, y + dy);
      if (r) return r;
    }
    return null;
  };
  G.updateVision = function (run) {
    const m = run.map, p = run.player;
    const vis = new Uint8Array(m.w * m.h);
    const mark = (x, y) => { if (x >= 0 && y >= 0 && x < m.w && y < m.h) { vis[y * m.w + x] = 1; run.explored[y * m.w + x] = 1; } };
    const r = G.roomForView(run, p.x, p.y);
    if (run.fog > 0) { // 霧：まわり2マスしか見えない（ボスの予告・床の印は表示される）
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(p.x + dx, p.y + dy);
    } else {
      if (r) for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) mark(x, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) mark(p.x + dx, p.y + dy);
    }
    Object.defineProperty(run, '_vis', { value: vis, enumerable: false, configurable: true, writable: true });
    return vis;
  };
  G.isVisible = function (run, x, y) {
    if (!run._vis) G.updateVision(run);
    return x >= 0 && y >= 0 && x < run.map.w && y < run.map.h && run._vis[y * run.map.w + x] === 1;
  };
  // 化けているミミックは、お宝に見えるので「見えている敵」に入れない（ダッシュなどが止まらない）
  G.visibleEnemies = (run) => run.enemies.filter((e) => G.isVisible(run, e.x, e.y) && !e.disguised);

  // ---------- 行動 ----------
  // 足元の道具をその場で使えるか（使う種類だけ。装備・お宝・素材などは拾うだけ）
  const FLOOR_USE = ['heal', 'food', 'cure', 'sleep', 'staff', 'map', 'sense', 'warp', 'slow', 'fire', 'clear', 'return'];
  G.canUseFromFloor = function (run) {
    const f = G.itemAt(run, run.player.x, run.player.y);
    return !!(f && f.item && FLOOR_USE.includes(G.def(f.item).type));
  };
  G.enemyAt = (run, x, y) => run.enemies.find((e) => e.x === x && e.y === y) || null;
  G.itemAt = (run, x, y) => run.floorItems.find((f) => f.x === x && f.y === y) || null;
  G.onStairs = (run) => !!run.stairs && DG.same(run.stairs, run.player);
  G.onReturnPoint = (run) => !!run.returnPoint && DG.same(run.returnPoint, run.player);
  G.onPortal = (run) => !!run.portal && DG.same(run.portal, run.player);
  G.onCrack = (run) => !!run.crack && DG.same(run.crack, run.player);
  /* 玉座の後ろ（玉座の間の奥の壁ぎわ、絨毯の先）。版3の探索の35階の時空の亀裂の場所（仮の位置） */
  G.throneBack = function (map) {
    const rm = map.rooms[1] || map.rooms[0];
    return { x: rm.x + Math.floor(rm.w / 2), y: rm.y };
  };
  // 30階の時空の亀裂（大魔王バーン撃破後に残る）：玉座の右手前の決まったマス。kind: 'throne30' で版3の35階の亀裂と区別する
  // 以前の形の30階（更新前から続いている探索）は、玉座の後ろの位置に出す
  G.throneCrack = (map) => Object.assign(map && !map.throne ? G.throneBack(map) : { x: D.THRONE_ROOM.crack.x, y: D.THRONE_ROOM.crack.y }, { kind: 'throne30' });
  /* 30階の時空の亀裂（行き先は進行で切り替わる。2026年10月確定）：
   *  'rescue' … ティウの救援が終わるまで（入れない）
   *  'next'   … 真大魔王バーンを倒す前：次の階（31階）へ進む
   *  'hidden' … 真大魔王バーンを倒したあと：隠しダンジョンへ（D.HIDDEN_DUNGEON。開始階などは保留中で、まだ無い → 'hiddenNotReady'。入れない）
   * 版3の探索（35階）の時空の亀裂：
   *  'none'     … 亀裂が無い（真大魔王バーンを倒す前。36階へは進めない）
   *  'unstable' … 真大魔王バーンを倒した直後、エンディングの前（入れない。判断待ち：エンディング前でも入れるか）
   *  'notReady' … クリア後も入れない（2026年10月23日：隠しダンジョンは35階までと確定。36階より先は作らない）
   *  'open'     … （D.POSTGAME_FLOORS があれば。作らないので使わない） */
  G.crackState = function (S) {
    const run = S.run, st = S.village.story;
    if (run && run.crack && run.crack.kind === 'throne30') return G.canRescue(run) ? 'rescue' : (!st.defeated.truevearn || run.rematch) ? 'next' : D.HIDDEN_DUNGEON ? 'hidden' : 'hiddenNotReady';
    if (!run || !run.crack || !st.defeated.truevearn) return 'none';
    if (!st.endingDone) return 'unstable';
    return D.POSTGAME_FLOORS ? 'open' : 'notReady';
  };

  /* 1回の入力を処理する。ターンを消費したら敵が1回ずつ行動する。
   * 戻り値 { consumed, events } */
  G.act = function (S, a) {
    const run = S.run;
    const ev = [];
    if (!run || run.over) return { consumed: false, events: ev };
    let consumed = false;
    const dbl = G.sets(run).all3;   // この行動の前に3点セットか（2回行動）
    // 最終決戦の準備中は時間が止まっている（道具・装備の確認だけ。ターンは進まない）
    if (run.final && run.final.stage === 'prep') {
      if (a.type === 'equip') toggleEquip(S, a.uid, ev);
      else if (a.type === 'use') { const it = G.findBag(run, a.uid); if (it && ['heal', 'food', 'cure', 'clear'].includes(G.def(it).type)) useItem(S, a.uid, a.dir, ev); }
      return { consumed: false, events: ev };
    }
    /* ボスの登場ムービーの途中（ふつうは画面の動画が入力を止めている）：動画を出せずに行動が来たときの安全策として、
     * ムービーを終えた扱いにして戦いを始める（行動はしない・ターンは進まない）。固まったままにしない */
    if (run.bossFight && run.bossFight.intro === 'pending') return { consumed: false, events: G.finishBossIntro(S) };
    // 撃破後ムービーの途中も同じ：行動はせず、ターンも進めずに、ムービーを終えた扱いにする（固まらない）
    if (run.postMovie) { G.finishPostMovie(S); return { consumed: false, events: ev }; }
    // すでにボス部屋の中にいる（読み込み直し・移動以外で入った）なら、行動の前に戦いを始める
    if (run.bossFight && !run.bossFight.engaged) { checkBossRoom(S, ev); if (run.bossFight.intro === 'pending') return { consumed: false, events: ev }; }
    // 最後の試練の間（D.TRIAL）：使える道具は回復薬（type heal）だけ。投げるのも不可（装備の付け外し・置くはできる）。ターンは進まない
    if (run.trial && (a.type === 'use' || a.type === 'useFloor' || a.type === 'throw')) {
      const it = G.findBag(run, a.uid) || ((run.floorItems || []).find((f) => f.item && f.item.uid === a.uid) || {}).item;
      if (a.type === 'throw' || !it || G.def(it).type !== 'heal') { G.log(run, D.TRIAL.name + 'では、回復薬しか使えない。'); ev.push({ t: 'warn', msg: '試練の間では回復薬だけ' }); return { consumed: false, events: ev }; }
    }
    switch (a.type) {
      case 'move': consumed = doMove(S, a.dir, ev); break;
      case 'wait': consumed = true; ev.push({ t: 'wait' }); break;
      case 'pickup': consumed = pickup(S, ev, true); break;
      case 'use': consumed = useItem(S, a.uid, a.dir, ev); break;
      case 'useFloor': consumed = G.canUseFromFloor(run) ? useItem(S, a.uid, a.dir, ev, true) : false; break;
      case 'equip': consumed = toggleEquip(S, a.uid, ev); break;
      case 'drop': consumed = dropItem(S, a.uid, ev); break;
      case 'throw': consumed = throwItem(S, a.uid, a.dir, ev, !!a.fromFloor); break;
      case 'face': if (DIRS[a.dir]) run.player.dir = a.dir; break;
      case 'form': {   // 変身（ターンは進まない）。最後の試練の間に勝ったあと、ダンジョンの中だけ
        if (!G.formsOpen(S)) break;
        const order = D.FORM_ORDER, cur = run.form || 'take', next = a.form && order.includes(a.form) ? a.form : order[(order.indexOf(cur) + 1) % order.length];
        run.form = next === 'take' ? null : next;
        for (const e of run.enemies) if (!e.boss && run.form) e.charge = null;   // 予告していた技は取りやめ
        G.log(run, next === 'take' ? '{take}は元の姿に戻った。' : '{take}は' + D.FORMS[next].name + 'の姿に変身した！');
        ev.push({ t: 'form', form: next }); break;
      }
      case 'bigMove': {   // 変身中の大技（D.FORM_MOVES）。満腹度が足りなければ使えない（ターンは進まない）
        const M = run.form && D.FORM_MOVES[run.form], d = DIRS[a.dir], p = run.player;
        if (!M || !d) break;
        if (p.hunger < M.hunger) { G.log(run, '満腹度が足りず、' + M.name + 'を放てない。'); ev.push({ t: 'warn', msg: '満腹度が足りない' }); return { consumed: false, events: ev }; }
        p.dir = a.dir; p.hunger -= M.hunger;
        G.log(run, '{take}の' + M.name + '！');
        const hitAll = (list) => { for (const e of list) if (run.enemies.includes(e)) { const n = calcDamage(run.rng, G.playerAtk(run) * M.mult, e.def); damageEnemy(S, e, n, ev, D.ENEMIES[e.type].name + 'に' + n + 'のダメージ。'); } };
        if (run.form === 'dragonbaran') {   // ギガブレイク：突進（敵を通り抜け、壁の手前で止まる。敵の上には止まらない）
          const from = { x: p.x, y: p.y }, path = [], hits = [];
          let x = p.x, y = p.y, stop = from;
          for (let i = 0; i < M.range; i++) {
            if (!G.canStep(run.map, x, y, d[0], d[1]) || !DG.passable(run.map, x + d[0], y + d[1]) || G.merchantAt(run, x + d[0], y + d[1])) break;
            const e = G.enemyAt(run, x + d[0], y + d[1]);
            if (e && G.bossWaiting(run, e)) break;
            x += d[0]; y += d[1]; path.push({ x, y });
            if (e) hits.push(e); else stop = { x, y };
          }
          path.length = path.findIndex((t) => t.x === stop.x && t.y === stop.y) + 1;   // 動いた所まで（止まった先の敵は、そこから斬る）
          p.x = stop.x; p.y = stop.y; G.updateVision(run);
          ev.push({ t: 'pGiga', from, to: stop, dir: d, path: path.slice(), hits: hits.map((e) => ({ x: e.x, y: e.y })) });
          hitAll(hits);
        } else {   // カイザーフェニックス：直線と両どなりの列
          const center = lineTiles(run, p, d[0], d[1], M.range), px = -d[1], py = d[0], tiles = center.slice();
          for (const sg of [1, -1]) for (const t of center) { const tx = t.x + px * sg, ty = t.y + py * sg; if (DG.passable(run.map, tx, ty) && !tiles.some((o) => o.x === tx && o.y === ty)) tiles.push({ x: tx, y: ty }); }
          const hits = run.enemies.filter((e) => tiles.some((t) => t.x === e.x && t.y === e.y) && !G.bossWaiting(run, e));
          ev.push({ t: 'pPhoenix', from: { x: p.x, y: p.y }, dir: d, tiles, end: center[center.length - 1] || { x: p.x, y: p.y }, hits: hits.map((e) => ({ x: e.x, y: e.y })) });
          hitAll(hits);
        }
        consumed = true; break;
      }
      case 'attack': consumed = doAttack(S, DIRS[a.dir] ? a.dir : run.player.dir, ev); break;   // 攻撃ボタン：向いている方へ（敵がいなくても振る）
      case 'descend':
        // 30階：ティウの救援（倉庫との交換）が終わるまでは降りない
        if ((G.onStairs(run) || G.onCrack(run)) && G.canRescue(run)) { G.log(run, 'ティウの救援が終わってから、先へ進もう。'); ev.push({ t: 'warn', msg: '先に救援を終えよう' }); return { consumed: false, events: ev }; }
        // 30階の時空の亀裂：真大魔王バーンを倒す前は次の階（31階）へ
        if (G.onCrack(run) && run.crack.kind === 'throne30' && G.crackState(S) === 'next') {
          G.log(run, '{take}は時空の亀裂へ飛びこんだ。');
          enterFloor(S, run.floor + 1);
          ev.push({ t: 'stairs' });
        } else if (G.onCrack(run) && run.crack.kind === 'throne30' && G.crackState(S) === 'hidden') {
          // 真大魔王バーンを倒したあと：同じ亀裂から隠しダンジョンへ（31階から。本編の31階とは別の階）
          run.hidden = true;
          G.log(run, '{take}は時空の亀裂へ飛びこんだ。……ここは時空の狭間だ。');
          enterFloor(S, D.HIDDEN_DUNGEON.from);
          ev.push({ t: 'stairs' }, { t: 'hiddenEnter' });
        } else if (G.onStairs(run)) {
          G.log(run, '{take}は階段を降りた。');
          enterFloor(S, run.floor + 1);
          ev.push({ t: 'stairs' });
          G.arriveBossFloor(S, ev);   // 33階の真大魔王バーン：着いた直後に登場ムービー → 戦い
          // 着くたびに流すムービー（D.ARRIVAL_MOVIES。隠しダンジョン35階の竜魔神バラン）。ターン・戦いの始まりは変えない（画面が流すだけ）
          const am = run.hidden && D.ARRIVAL_MOVIES && D.ARRIVAL_MOVIES[G.F(run).boss];
          if (am) ev.push({ t: 'arrivalMovie', key: am });
        }
        return { consumed: false, events: ev, floorChanged: true };
      case 'returnHome':
        if (G.onReturnPoint(run) || G.onPortal(run)) {
          endRun(S, 'return', G.onPortal(run) ? '帰還口から村へ戻った。' : '帰還の祠から村へ戻った。');
          ev.push({ t: 'return' });
        }
        return { consumed: false, events: ev };
      default: break;
    }
    /* 3点セット：2回行動。行動の前に3点セットだったら、2回に1回だけ時間（敵・満腹度・回復・毒・状態・敵の出現）を進める。
     * 装備の付け替えも1行動なので、付け替えで行動が増えたり、敵のターンが消えたりはしない（途中で外れたら、次の行動で残りの時間が進む） */
    if (consumed && !run.over) {
      if (dbl && !run.player.half) { run.player.half = 1; G.updateVision(run); ev.push({ t: 'extraAction' }); }
      else { run.player.half = 0; endTurn(S, ev); }
    }
    if (run.revived) { ev.push({ t: 'revive', x: run.player.x, y: run.player.y, name: typeof run.revived === 'string' ? run.revived : '命つなぎの首飾り' }); run.revived = false; }
    return { consumed, events: ev };
  };

  function doMove(S, dir, ev) {
    const run = S.run, p = run.player;
    const d = DIRS[dir];
    if (!d) return false;
    p.dir = dir;
    const nx = p.x + d[0], ny = p.y + d[1];
    if (!G.canStep(run.map, p.x, p.y, d[0], d[1])) return false; // 壁・角：ターン消費なし
    // 商人には攻撃しない。ぶつかると話しかける（ターンは進まない）
    if (G.merchantAt(run, nx, ny)) { ev.push({ t: 'merchant' }); return false; }
    const e = G.enemyAt(run, nx, ny);
    if (e && G.bossWaiting(run, e)) { G.log(run, WAIT_MSG); ev.push({ t: 'warn', msg: WAIT_MSG }); return false; }
    /* 真魔剛竜剣＋ドラゴニックオーラの盾（または勇者の剣＋勇者の盾）：正面2マス目の敵にも届く（1マス目から2マス目へも壁・角を越えない）。
     * 戦いの前で待っているボスと商人には届かない（ふつうに歩ける）。手前に敵がいれば貫通して奥の敵にも当たる（2体まで） */
    const far = farTarget(run, nx, ny, d);
    if (e) {
      playerAttack(S, e, ev);
      if (far && run.enemies.includes(far)) { playerAttack(S, far, ev); ev.push({ t: 'reach', tiles: [{ x: nx, y: ny }, { x: far.x, y: far.y }] }); }
      return true;
    }
    if (far) { playerAttack(S, far, ev); ev.push({ t: 'reach', tiles: [{ x: far.x, y: far.y }] }); return true; }
    if (p.bound > 0) { // 拘束中は移動できない（攻撃・道具・足踏みはできる）。ターンは消費しない
      G.log(run, '体が動かない！（攻撃・道具・足踏みはできる。あと' + p.bound + 'ターン）');
      ev.push({ t: 'warn', msg: '拘束されている！' });
      return false;
    }
    p.x = nx; p.y = ny;
    ev.push({ t: 'move' });
    G.updateVision(run);
    pickup(S, ev, false);
    checkMonsterHouse(run, ev);
    checkBossRoom(S, ev);
    if (G.onStairs(run)) ev.push({ t: 'onStairs' });
    if (G.onReturnPoint(run)) ev.push({ t: 'onReturnPoint' });
    if (G.onPortal(run)) ev.push({ t: 'onPortal' });
    if (G.onCrack(run)) ev.push({ t: 'onCrack', state: G.crackState(S) });
    return true;
  }

  // 2マス攻撃の組み合わせで、正面2マス目に届く敵（1マス目から2マス目へも壁・角を越えない。待っているボス・商人は除く）
  function farTarget(run, nx, ny, d) {
    if (!G.sets(run).reach || !G.canStep(run.map, nx, ny, d[0], d[1])) return null;
    const e2 = G.enemyAt(run, nx + d[0], ny + d[1]);
    return e2 && !G.bossWaiting(run, e2) && !G.merchantAt(run, nx + d[0], ny + d[1]) ? e2 : null;
  }
  /* 攻撃ボタン（2026年11月）：向いている方へ攻撃する。敵がいれば、その方向へ進んだときと同じ攻撃（2マス攻撃も同じ）。
   * 敵がいない・壁に向かっていても剣を振って1ターン（空振り）。商人・戦いの前で待っているボスには攻撃しない（ターンは進まない） */
  function doAttack(S, dir, ev) {
    const run = S.run, p = run.player, d = DIRS[dir];
    if (!d) return false;
    p.dir = dir;
    const nx = p.x + d[0], ny = p.y + d[1];
    if (G.canStep(run.map, p.x, p.y, d[0], d[1])) {
      if (G.merchantAt(run, nx, ny)) { ev.push({ t: 'merchant' }); return false; }
      const e = G.enemyAt(run, nx, ny);
      if (e && G.bossWaiting(run, e)) { G.log(run, WAIT_MSG); ev.push({ t: 'warn', msg: WAIT_MSG }); return false; }
      const far = farTarget(run, nx, ny, d);
      if (e) {
        playerAttack(S, e, ev);
        if (far && run.enemies.includes(far)) { playerAttack(S, far, ev); ev.push({ t: 'reach', tiles: [{ x: nx, y: ny }, { x: far.x, y: far.y }] }); }
        return true;
      }
      if (far) { playerAttack(S, far, ev); ev.push({ t: 'reach', tiles: [{ x: far.x, y: far.y }] }); return true; }
    }
    G.log(run, '{take}の攻撃は空を切った。');
    ev.push({ t: 'swing', x: nx, y: ny });
    return true;
  }

  function pickup(S, ev, explicit) {
    const run = S.run, p = run.player;
    const f = G.itemAt(run, p.x, p.y);
    if (!f) { if (explicit) G.log(run, '足元には何もない。'); return false; }
    if (f.gold) {
      run.runGold += f.gold;
      run.floorItems.splice(run.floorItems.indexOf(f), 1);
      G.log(run, f.gold + 'G 拾った。');
      ev.push({ t: 'gold', x: p.x, y: p.y, n: f.gold });
      return explicit;
    }
    if (run.bag.length >= D.BAG_SIZE) {
      G.log(run, G.itemName(f.item) + 'がある。バッグがいっぱいで拾えない。');
      ev.push({ t: 'bagFull' });
      return false; // 拾えないときはターン消費なし
    }
    run.bag.push(f.item);
    run.floorItems.splice(run.floorItems.indexOf(f), 1);
    if (f.item.bossReward) G.markBossObtained(S.village, f.item.id);   // ボスの報酬を手に入れた（買い戻しの入手履歴）
    G.log(run, G.itemName(f.item) + 'を拾った。');
    ev.push({ t: 'pickup', x: p.x, y: p.y, id: f.item.id });
    if (f.item.id === 'wish_orb') G.log(run, 'ついに願いの宝珠を手に入れた！帰還口から村へ帰ろう。');
    if (G.def(f.item).type === 'material') G.log(run, '（素材は村に持ち帰ると素材箱に入る）');
    return explicit;
  }

  function calcDamage(rng, atk, def) {
    const v = atk * (0.85 + R.next(rng) * 0.3) - def * 0.7;
    return Math.max(1, Math.round(v));
  }

  function playerAttack(S, e, ev) {
    const run = S.run;
    const name = D.ENEMIES[e.type].name;
    if (!R.chance(run.rng, D.PLAYER.hitRate)) {
      G.log(run, '{take}の攻撃は外れた。');
      ev.push({ t: 'miss', x: e.x, y: e.y });
      return;
    }
    // メタルスライム（metal）：通常攻撃は ミス・1・2 のどれか（防御の計算はしない）
    const M = D.ENEMIES[e.type].metal;
    if (M) {
      const r = R.next(run.rng);
      if (r < M.miss) { G.log(run, name + 'はひらりと身をかわした！ ミス！'); ev.push({ t: 'miss', x: e.x, y: e.y }); return; }
      const d1 = r < M.miss + M.one ? 1 : 2;
      damageEnemy(S, e, d1, ev, name + 'に' + d1 + 'のダメージ。', 'metal');
      return;
    }
    const dmg = calcDamage(run.rng, G.playerAtk(run), e.def);
    damageEnemy(S, e, dmg, ev, name + 'に' + dmg + 'のダメージ。');
  }

  /* kind：'magic'（杖・巻物の雷）・'metal'（メタルスライムへの通常攻撃。決まった値）。
   * メタルスライム：雷は効かない（ミス）。通常攻撃以外（投げた道具・ほかの敵の攻撃など）は1。
   * 防御中のあくまのきし（e.guard）：受けるダメージが defend.cut 倍（最低1） */
  function damageEnemy(S, e, dmg, ev, msg, kind) {
    const run = S.run, E = D.ENEMIES[e.type], nm = E.name;
    // 天地魔闘の構え（真大魔王バーン e.stance）：たけの攻撃（直接・投げる・杖や巻物）は当たらず、そのダメージの reflect 倍を防御無視ではね返す。ほかの敵の攻撃（kind 'enemy'）は対象外
    if (e.stance > 0 && kind !== 'enemy') {
      const ST = D.TRUEVEARN.stance, n = Math.max(1, Math.round(dmg * ST.reflect));
      G.log(run, nm + 'の' + ST.name + '！');
      ev.push({ t: 'blast', id: e.id, tiles: [{ x: run.player.x, y: run.player.y }], fx: 'stanceCounter' });
      damagePlayer(S, e, n, ev, nm + 'の反撃', { big: true });
      return;
    }
    if (E.metal) {
      if (kind === 'magic') { G.log(run, nm + 'には効かなかった！'); ev.push({ t: 'miss', x: e.x, y: e.y }); return; }
      if (kind !== 'metal') { dmg = 1; msg = nm + 'に1のダメージ。'; }
    }
    if (e.guard > 0 && E.defend) { dmg = Math.max(1, Math.round(dmg * E.defend.cut)); msg = nm + 'は盾で受け止めた！ ' + dmg + 'のダメージ。'; }
    e.hp -= dmg;
    if (e.sleep > 1000) e.sleep = 0; // 眠っていたきりかぶおばけは起きる
    if (e.disguised) revealMimic(run, e, ev);   // 化けているミミックは、攻撃されると正体を現す
    G.log(run, msg);
    ev.push({ t: 'hit', x: e.x, y: e.y, n: dmg, target: 'enemy' });
    // 倒れたかを先に判定する（一撃で0以下なら自爆せずに倒れる）。爆弾岩は残りが0より大きく最大の10%以下になったら、すぐに自爆
    if (e.hp <= 0) killEnemy(S, e, ev);
    else if (D.ENEMIES[e.type].ai === 'bomb' && e.hp <= e.maxhp * D.STRONG.bombrock.blastAt) selfDestruct(S, e, ev);
  }
  G._damageEnemy = damageEnemy;
  // ミミックが正体を現す（追加の攻撃はしない。攻撃はいつもの敵の手番で）
  function revealMimic(run, e, ev) {
    e.disguised = false;
    G.log(run, '宝箱はミミックだった！');
    ev.push({ t: 'warn', msg: 'ミミックだ！' });
  }
  /* 爆弾岩の自爆：まわり（D.STRONG.bombrock.radius マス）に爆発。たけが範囲にいればダメージ。
   * 仮：まわりの敵・道具には影響しない。自爆した爆弾岩は消える（経験値は入らない） */
  function selfDestruct(S, e, ev) {
    const run = S.run, p = run.player, E = D.ENEMIES[e.type], B = D.STRONG.bombrock;
    const tiles = areaTiles(run, e, B.radius).concat([{ x: e.x, y: e.y }]);
    run.enemies.splice(run.enemies.indexOf(e), 1);
    G.log(run, E.name + 'が自爆した！');
    ev.push({ t: 'blast', id: e.id, tiles, fx: 'explode' });
    ev.push({ t: 'kill', x: e.x, y: e.y, sprite: E.sprite, exp: 0 });
    if (Math.max(Math.abs(p.x - e.x), Math.abs(p.y - e.y)) <= B.radius) {
      const dmg = calcDamage(run.rng, e.atk * B.mult, G.playerDef(run));
      p.hp -= dmg;
      G.log(run, '{take}は爆発に巻きこまれ、' + dmg + 'のダメージ。');
      ev.push({ t: 'hit', x: p.x, y: p.y, n: dmg, target: 'player', big: true });
      if (p.hp <= 0) die(S, E.name + 'の自爆に巻きこまれた');
    }
  }

  function killEnemy(S, e, ev) {
    const run = S.run, E = D.ENEMIES[e.type];
    run.enemies.splice(run.enemies.indexOf(e), 1);
    // つかんでいたマドハンドを倒すと、拘束がすぐ解ける
    if (run.player.boundBy === e.id && run.player.bound > 0) { run.player.bound = 0; run.player.boundBy = null; run.player.bindGuard = 4; G.log(run, 'マドハンドの手がはなれた！ 動けるようになった。'); }
    // メタルスライム（expLevelUp）：倒した時のたけが、ちょうど1つレベルが上がる経験値（最低 expLevelUp。最高レベルなら最低値）
    if (E.expLevelUp) { const p = run.player; e.exp = Math.max(E.expLevelUp, p.lvl < D.EXP_TABLE.length - 1 ? D.EXP_TABLE[p.lvl + 1] - p.exp : 0); }
    G.log(run, E.name + 'をたおした！ 経験値' + e.exp);
    ev.push({ t: 'kill', x: e.x, y: e.y, boss: !!e.boss, sprite: E.sprite, exp: e.exp });
    gainExp(S, e.exp, ev);
    if (e.stolen) {
      run.runGold += e.stolen;
      G.log(run, '盗まれた' + e.stolen + 'Gを取り返した！');
      ev.push({ t: 'gold', x: e.x, y: e.y, n: e.stolen });
    }
    // おどるほうせき（dropGold）：盗む前に倒すと、その階のお金の山1つ分を落とす（盗んだ後は上で全額戻る）
    if (E.dropGold && !e.stolen && !e.summoned && !G.itemAt(run, e.x, e.y) && !DG.same(run.stairs, e) && !DG.same(run.returnPoint, e)) {
      const n = D.goldAmount(run.floor, R.next(run.rng));
      run.floorItems.push({ x: e.x, y: e.y, gold: n });
      G.log(run, E.name + 'はお金を落とした。');
      ev.push({ t: 'loot', x: e.x, y: e.y });
    }
    if (E.clone) {
      G.log(run, 'それは幻だった！');
    } else if (e.boss) {
      bossDefeated(S, e, ev);
    } else if (!e.summoned && run.floor >= D.ORICHALCUM.from && !G.itemAt(run, e.x, e.y) && !DG.same(run.stairs, e) && !DG.same(run.returnPoint, e) && R.chance(run.rng, D.ORICHALCUM.drop)) {
      // 30階から：敵を倒すと D.ORICHALCUM.drop の確率でオリハルコンを落とす（ふつうの落とし物の代わり）
      run.floorItems.push({ x: e.x, y: e.y, item: G.makeItem(S, 'orichalcum') });
      G.log(run, E.name + 'はオリハルコンを落とした！');
      ev.push({ t: 'loot', x: e.x, y: e.y });
    } else if (!e.summoned && R.chance(run.rng, D.ENEMY_DROP_RATE) && !G.itemAt(run, e.x, e.y) && !DG.same(run.stairs, e) && !DG.same(run.returnPoint, e)) {
      const F = G.F(run);
      const id = R.weighted(run.rng, F.items);
      run.floorItems.push({ x: e.x, y: e.y, item: G.makeItem(S, id, D.ITEMS[id].type === 'staff' ? { charges: R.int(run.rng, 3, 5) } : null) });
      G.log(run, E.name + 'は何かを落とした。');
      ev.push({ t: 'loot', x: e.x, y: e.y });
    }
  }

  /* ボスを倒したとき。
   * 章のボス：撃破を記録し、報酬の品と帰還口が現れる（その章ではボスの階より下へは進めない）。章は村へ帰ったときに進む。
   * 大魔王バーン（35階・1戦目）：静寂のあと変身の場面へ（回復はここで1回だけ）。準備画面で「最終決戦へ」を押すと2戦目。
   * 真大魔王バーン：最終決戦の勝利。帰還口から帰るとエンディング。
   * 以前の版のボス（更新前から続く探索）：お宝と帰還口・階段（以前と同じ。宝珠は出ない）。 */
  function bossDefeated(S, e, ev) {
    const run = S.run, V = S.village, E = D.ENEMIES[e.type], st = V.story;
    if (run.trial) { trialBossDown(S, e, ev); return; }   // 最後の試練の間（2体同時）
    V.bossKills[e.type] = (V.bossKills[e.type] || 0) + 1;
    // 再戦の勝ち（日記に残す）。大魔王バーンのセットは真大魔王バーンを倒したとき
    const rmb = run.rematch && run.rematch.boss;
    if (rmb && (rmb === 'vearn' ? e.type === 'truevearn' : rmb === e.type)) { V.rematchWins = V.rematchWins || {}; V.rematchWins[rmb] = (V.rematchWins[rmb] || 0) + 1; }
    // 再戦の報酬：初回と同じ品のうち、持っていない品だけ（全部持っていれば命つなぎの首飾り。D.REMATCH.fallback）
    const rematchGifts = (items) => { const g = items.filter((id) => !G.holdsItem(S, id)); return g.length ? g : [D.REMATCH.fallback]; };
    // ボスがいなくなったら戦いは終わり（大魔王バーン1戦目のあとは、真大魔王バーンとの戦いが続く）
    if (run.bossFight && !(e.type === 'vearn' && run.final && !G.finalV3(run))) run.bossFight.won = true;
    // 分身・呼ばれた手下・床の危険は消える
    run.enemies = run.enemies.filter((o) => !o.clone && !o.summoned);
    run.hazards = []; run.fog = 0; run.player.bound = 0;
    const room = run.bossFight || DG.roomAt(run.map, e.x, e.y);   // 報酬と帰還口はボス部屋の中に
    /* 帰還口はボス部屋の中央（たけ・時空の亀裂のマスは避けて、中央にいちばん近い床）。報酬の品はこのマスに置かない。
     * 以前は部屋の中のでたらめなマスで、ふさがっていると別の部屋（前室など）に出ることがあった */
    const center = run.bossFight ? G.arenaCenter(run, run.crack ? [run.crack] : []) : null;
    const drop = (id) => {
      const taken = run.floorItems.concat([run.player], run.crack ? [run.crack] : [], center ? [center] : []);   // 30階：時空の亀裂のマスには置かない
      // ボスが倒れたマス。ふさがっていれば、ボス部屋の中でそのマスにいちばん近い空いた床（部屋の外には出さない）
      const pos = !taken.some((t) => t.x === e.x && t.y === e.y) ? { x: e.x, y: e.y }
        : run.bossFight ? G.arenaNear(run, e.x, e.y, taken) : DG.freeTile(run.map, run.rng, taken, room);
      // bossReward：拾わずに探索を終えても失わないための印（G.finishRun で倉庫へ届ける。拾った品・村の品からは外す）
      if (pos) run.floorItems.push({ x: pos.x, y: pos.y, item: Object.assign(G.makeItem(S, id), { bossReward: true }) });
    };
    const openPortal = () => {
      const taken = run.floorItems.concat([run.player], run.crack ? [run.crack] : []);
      run.portal = center && !taken.some((t) => t.x === center.x && t.y === center.y) ? center
        : run.bossFight ? G.arenaCenter(run, taken) : DG.freeTile(run.map, run.rng, taken, room);
      G.updateVision(run);
      ev.push({ t: 'portal' });
    };
    if (G.chapterOf(run) === 'legacy') {
      const id = E.drop === 'wish_orb' ? 'dream_crown' : E.drop;
      drop(id); openPortal();
      if (run.floor < D.MAX_FLOOR) run.stairs = DG.freeTile(run.map, run.rng, run.floorItems.concat([run.player, run.portal]), room);
      G.log(run, E.name + 'を倒した！' + D.ITEMS[id].name + 'が残された。');
      ev.push({ t: 'bossDown', boss: e.type });
      return;
    }
    if (e.type === 'vearn' && G.finalV3(run)) {
      /* 版3：地下30階の大魔王バーン。一度倒したら二度と出ない。報酬は大魔王のローブ（初めて倒したとき）。
       * 村への帰還口・下り階段は出さない。ミストバーンが連れ去ったあとに残る時空の亀裂から先へ（真大魔王バーンを倒す前は31階へ。31〜32階を探索して33階へ）。
       * このあとミストバーンが連れ去るムービーとティウの救援（画面側）。亀裂は撃破のときに決めて保存し、ムービーの間は画面に出さない */
      const first = !st.defeated.vearn;
      st.defeated.vearn = true;
      run.final.skip.vearn = true;
      run.stairs = null;
      run.crack = G.throneCrack(run.map);   // 報酬より先に決める（ローブを亀裂のマスに置かない）
      const gifts = run.rematch ? rematchGifts(D.CHAPTERS[D.FINAL_CHAPTER].reward.items) : first ? D.CHAPTERS[D.FINAL_CHAPTER].reward.items : [];
      for (const id of gifts) drop(id);
      G.updateVision(run);
      G.log(run, '大魔王バーンを倒した！' + (gifts.length ? ' ' + gifts.map((id) => D.ITEMS[id].name).join('と') + 'が残された。' : ''));
      ev.push({ t: 'bossDown', boss: e.type });
      // 再戦：連れ去るムービーとティウの救援は無し。すぐ時空の亀裂から真大魔王バーンへ（31階・32階 → 33階）
      if (run.rematch) { G.log(run, '時空の亀裂が開いた。真大魔王バーンが待っている……！'); return; }
      run.final.rescue = 'pending';
      ev.push({ t: 'vearnFall' });
      /* 撃破後ムービー（ミストバーンが大魔王バーンを時の裂け目へ連れ去る）。通常のバランと同じ run.postMovie の仕組み：
       * 撃破の演出のあとに流し、流すまでの間・流している間は行動を受けつけない。終わったらこの部屋のまま、ティウの救援へ */
      run.postMovie = 'vearnTaken';
      ev.push({ t: 'bossOutro', boss: e.type, movie: 'vearnTaken' });
      return;
    }
    if (e.type === 'vearn' && run.final) {
      // 1戦目の勝利 → 静寂 → ミストバーンの再出現と変身 → 準備（この時点の状態を保存する）
      st.defeated.vearn = true;
      run.final.stage = 'prep';
      st.finalStage = 'prep';
      if (!run.final.healed) {
        const p = run.player;
        run.final.healed = true;
        p.hp = p.maxhp; p.poison = 0; p.bound = 0; p.hunger = Math.max(p.hunger, 50);
      }
      run.enemies = [];
      G.log(run, '大魔王バーンを倒した……！');
      G.log(run, 'しかし、影が集まり、真大魔王バーンがよみがえった！ {sai}たちの祈りでHPが全回復した。');
      ev.push({ t: 'finalTransform' });
      return;
    }
    if (e.type === D.HIDDEN_DUNGEON.boss) {
      // 竜魔神バラン（隠しダンジョン35階）：所有していない報酬の品だけ出す（重ねない）＋専用強化素材を各1個（種類は未定）→ 帰還口
      st.defeated[e.type] = true;
      const gifts = G.dragonKingRewards(S);
      for (const id of gifts) drop(id);
      for (const id of D.DRAGON_KING.materials) drop(id);
      openPortal();
      G.log(run, E.name + 'を倒した！' + (gifts.length ? ' ' + gifts.map((id) => D.ITEMS[id].name).join('と') + 'が残された。' : '') + ' 光る帰還口が開いた。村へ帰ろう。');
      ev.push({ t: 'bossDown', boss: e.type });
      return;
    }
    if (e.type === 'truevearn') {
      const firstFinal = !st.defeated.truevearn;   // 版2：大魔王のローブは初めて倒したときだけ。2回目からは黄金の象
      st.defeated.truevearn = true;
      if (run.final) run.final.stage = 'won';
      if (G.finalV3(run)) run.final.skip.truevearn = true;
      if (!run.rematch) st.finalStage = 'won';
      // 版3：ローブは30階の大魔王バーンの報酬。真大魔王バーンの品の報酬は無い（再戦も無い）
      if (!G.finalV3(run)) for (const id of firstFinal ? D.CHAPTERS[D.FINAL_CHAPTER].reward.items : ['golden_elephant']) drop(id);
      openPortal();
      // 版3（35階）だけ：ミストが逃げた時空の亀裂が、玉座の後ろに残る（入れるかは G.crackState）。版4は30階の亀裂が隠しダンジョンの入口
      if (G.finalV3(run) && G.layoutOf(run) < 4) { run.crack = G.throneBack(run.map); if (DG.same(run.crack, run.portal) || DG.same(run.crack, run.player)) run.crack = DG.freeTile(run.map, run.rng, run.floorItems.concat([run.player, run.portal]), room); }
      G.log(run, '真大魔王バーンを倒した！ 光る帰還口が開いた。');
      ev.push({ t: 'finalWin' });
      return;
    }
    // 章のボス
    const firstTime = !st.defeated[e.type];
    st.defeated[e.type] = true;
    const C = D.CHAPTERS[run.chapter];
    const items = run.rematch && C && C.boss === e.type ? rematchGifts(C.reward.items) : C && C.boss === e.type && firstTime ? C.reward.items : ['golden_elephant'];
    for (const id of items) drop(id);
    openPortal();
    G.log(run, E.name + 'を倒した！ ' + items.map((id) => D.ITEMS[id].name).join('と') + 'が現れた。');
    G.log(run, '光る帰還口が開いた。村へ帰ろう。');
    ev.push({ t: 'bossDown', boss: e.type });
    /* 撃破後ムービー（通常のバラン：ミストバーンが連れ去る）。報酬・撃破の記録・帰還口は上で1回だけ済んでいる。
     * run.postMovie の間は行動を受けつけない（画面がムービーを流し、終わり・スキップ・失敗のどれでも G.finishPostMovie） */
    const outro = !run.rematch && D.BOSS_OUTROS && D.BOSS_OUTROS[e.type];   // 再戦では本編の撃破後ムービーは流さない
    if (outro) { run.postMovie = outro; ev.push({ t: 'bossOutro', boss: e.type, movie: outro }); }
  }
  /* 撃破後ムービーの終わり（何度呼んでも1回だけ）。ターンは進めない。戻り値：終えたムービーの名前（無ければ null） */
  G.finishPostMovie = function (S) {
    const run = S.run, key = run && run.postMovie;
    if (!key) return null;
    run.postMovie = null;
    return key;
  };

  // 準備画面で「最終決戦へ」：真大魔王バーンが現れる（ターンは進めない）
  G.startFinalBattle = function (S) {
    const run = S.run;
    if (!run || !run.final || run.final.stage !== 'prep') return false;
    const room = run.map.rooms[1] || run.map.rooms[0];
    let pos = { x: room.x + (room.w >> 1), y: room.y + 2 };
    if (run.bossFight) { run.bossFight.engaged = true; if (!G.inArena(run, pos.x, pos.y)) pos = G.arenaCenter(run, [run.player]); }
    if (DG.same(pos, run.player) || G.itemAt(run, pos.x, pos.y)) pos = DG.freeTile(run.map, run.rng, run.floorItems.concat([run.player]), room);
    const b = makeEnemy(run, 'truevearn', pos.x, pos.y);
    b.boss = true; b.hold = 1;   // 現れたターンは動かない
    run.enemies.push(b);
    run.final.stage = 'battle2';
    S.village.story.finalStage = 'battle2';
    G.updateVision(run);
    G.log(run, '最終決戦！ 真大魔王バーンが立ちはだかる！');
    return true;
  };
  G.markFinalCutscene = function (S) { if (S.run && S.run.final) S.run.final.cutsceneSeen = true; };

  function gainExp(S, n, ev) {
    const run = S.run, p = run.player;
    p.exp += n;
    while (p.lvl < D.EXP_TABLE.length - 1 && p.exp >= D.EXP_TABLE[p.lvl + 1]) {
      p.lvl++;
      const old = p.maxhp;
      p.maxhp = G.maxHpFor(p.lvl, run);
      p.hp += p.maxhp - old;
      G.log(run, '{take}のレベルが' + p.lvl + 'に上がった！');
      ev.push({ t: 'levelup', x: p.x, y: p.y });
    }
  }

  // ---------- ダッシュ（安全な連続移動） ----------
  /* 1マスだけ通常の移動をし（1ターン）、続けてよいかを判定する。
   * 戻り値 { res, stop }。stop が null 以外ならダッシュを止める（理由の文字列）。
   * 敵への自動攻撃はしない。 */
  G.DASH_STOP = { enemy: '敵を発見', near: '敵が近い', attackBlocked: '前に敵がいる', damage: 'ダメージを受けた', wall: '壁の前', branch: '分かれ道',
    item: '足元に道具', stairs: '階段', returnPoint: '帰還地点', merchant: '商人がいる', danger: 'HP・満腹度が危険', room: '部屋の出入り', over: '探索終了', event: 'できごと', monsterHouse: 'モンスターハウス', bossStart: 'ボス戦' };
  /* ダッシュ開始時の状況を記録する。すでに見えている敵や、すでに危険域であることでは
   * 毎回止まらない（押し直せば必ず進める）。新しく起きたことだけで止まる。 */
  G.dashContext = function (S) {
    const run = S.run, p = run.player;
    return { seen: G.visibleEnemies(run).map((e) => e.id), danger: p.hp <= p.maxhp * 0.3 || p.hunger <= 10, hunger: p.hunger };
  };
  G.dashStep = function (S, dir, ctx) {
    const run = S.run;
    const none = { res: { consumed: false, events: [] }, stop: 'over' };
    if (!run || run.over || !DIRS[dir]) return none;
    ctx = ctx || G.dashContext(S);
    const p = run.player, [dx, dy] = DIRS[dir];
    if (!G.canStep(run.map, p.x, p.y, dx, dy)) { p.dir = dir; return { res: { consumed: false, events: [] }, stop: 'wall' }; }
    if (G.enemyAt(run, p.x + dx, p.y + dy)) return { res: { consumed: false, events: [] }, stop: 'attackBlocked' };
    if (G.merchantAt(run, p.x + dx, p.y + dy)) return { res: { consumed: false, events: [] }, stop: 'merchant' };
    const hp = p.hp;
    const roomBefore = G.roomForView(run, p.x, p.y);
    const from = { x: p.x, y: p.y };
    const res = G.act(S, { type: 'move', dir });
    if (!res.consumed) return { res, stop: 'wall' };
    const stop = G.dashCheck(S, dir, hp, roomBefore, from, res, ctx);
    for (const e of G.visibleEnemies(run)) if (!ctx.seen.includes(e.id)) ctx.seen.push(e.id);
    return { res, stop };
  };
  G.dashCheck = function (S, dir, hpBefore, roomBefore, from, res, ctx) {
    const run = S.run, p = run.player;
    ctx = ctx || { seen: [], danger: false };
    if (run.over) return 'over';
    const ev = res.events;
    if (ev.some((e) => e.t === 'monsterHouse')) return 'monsterHouse';
    if (ev.some((e) => e.t === 'bossStart' || e.t === 'bossIntro')) return 'bossStart';   // ボス部屋に入った：ダッシュ・長押しを止める
    if (p.hp < hpBefore || ev.some((e) => e.t === 'hit' && e.target === 'player')) return 'damage';
    if (G.visibleEnemies(run).some((e) => !ctx.seen.includes(e.id))) return 'enemy';
    if (run.enemies.some((e) => G.adjacent(run, p, e))) return 'near';
    if (run.merchant && G.adjacent(run, p, run.merchant)) return 'merchant';
    if (G.onStairs(run) || G.onCrack(run)) return 'stairs';
    if (G.onReturnPoint(run) || G.onPortal(run)) return 'returnPoint';
    if (G.itemAt(run, p.x, p.y) || ev.some((e) => e.t === 'pickup' || e.t === 'gold' || e.t === 'bagFull')) return 'item';
    const danger = p.hp <= p.maxhp * 0.3 || p.hunger <= 10;
    if ((danger && !ctx.danger) || ev.some((e) => e.t === 'warn')) return 'danger';
    if (ev.some((e) => e.t === 'telegraph' || e.t === 'steal' || e.t === 'levelup')) return 'event';
    if (G.roomForView(run, p.x, p.y) !== roomBefore) return 'room';
    const [dx, dy] = DIRS[dir];
    if (!G.canStep(run.map, p.x, p.y, dx, dy)) return 'wall';
    if (G.enemyAt(run, p.x + dx, p.y + dy)) return 'attackBlocked';
    // 通路の分かれ道：来た方向以外に2つ以上の道がある
    if (!DG.roomAt(run.map, p.x, p.y)) {
      let exits = 0;
      for (const [ox, oy] of Object.values(DIRS4)) {
        const nx = p.x + ox, ny = p.y + oy;
        if (nx === from.x && ny === from.y) continue;
        if (DG.passable(run.map, nx, ny)) exits++;
      }
      if (exits >= 2) return 'branch';
    }
    return null;
  };

  /* 通常移動の長押し：1歩ごとに続けてよいかを判定する。
   * 敵が隣に来た・攻撃になる・ダメージ・道具・階段などで止める（押しっぱなしで攻撃を繰り返さない）。 */
  G.walkCheck = function (S, dir, res) {
    const run = S.run, p = run.player;
    if (!run || run.over) return 'over';
    if (!res.consumed) return 'wall';
    const ev = res.events;
    if (!ev.some((e) => e.t === 'move')) return 'attackBlocked'; // 攻撃や行動になった
    if (ev.some((e) => e.t === 'monsterHouse')) return 'monsterHouse';
    if (ev.some((e) => e.t === 'bossStart' || e.t === 'bossIntro')) return 'bossStart';   // ボス部屋に入った：ダッシュ・長押しを止める
    if (ev.some((e) => e.t === 'hit' && e.target === 'player')) return 'damage';
    if (run.enemies.some((e) => G.adjacent(run, p, e))) return 'near';
    if (run.merchant && G.adjacent(run, p, run.merchant)) return 'merchant';
    if (G.onStairs(run) || G.onCrack(run)) return 'stairs';
    if (G.onReturnPoint(run) || G.onPortal(run)) return 'returnPoint';
    if (G.itemAt(run, p.x, p.y) || ev.some((e) => e.t === 'pickup' || e.t === 'gold' || e.t === 'bagFull')) return 'item';
    if (ev.some((e) => e.t === 'warn' || e.t === 'telegraph' || e.t === 'steal' || e.t === 'levelup')) return 'event';
    const [dx, dy] = DIRS[dir];
    if (!G.canStep(run.map, p.x, p.y, dx, dy)) return 'wall';
    if (G.enemyAt(run, p.x + dx, p.y + dy)) return 'attackBlocked';
    return null;
  };

  // ---------- 休息（「向き」ボタンの長押しで連続足踏み） ----------
  /* 通常の「待つ」を1ターンずつ繰り返すだけ。回復は既存の自然回復ルールのみ（即時・無料回復なし）。
   * 敵の行動・満腹度・状態異常も通常どおり進む。 */
  G.REST_STOP = { full: 'HPが満タン', enemy: '敵が見えている', newEnemy: '敵が現れた', damage: 'ダメージを受けた', hunger: '満腹度が少ない',
    poison: '毒で回復できない', over: '探索終了', event: 'できごと' };
  // 休息を始められるか（だめなら理由）
  G.restBlock = function (S) {
    const run = S.run;
    if (!run || run.over) return 'over';
    const p = run.player;
    if (G.visibleEnemies(run).length) return 'enemy';
    if (p.poison > 0) return 'poison';
    if (p.hunger <= 10) return 'hunger';
    if (p.hp >= p.maxhp) return 'full';
    return null;
  };
  /* 1ターン待って、続けてよいかを返す { res, stop } */
  G.restStep = function (S) {
    const block = G.restBlock(S);
    if (block) return { res: { consumed: false, events: [] }, stop: block };
    const run = S.run, p = run.player, hp = p.hp;
    const res = G.act(S, { type: 'wait' });
    let stop = null;
    if (run.over) stop = 'over';
    else if (p.hp < hp || res.events.some((e) => e.t === 'hit' && e.target === 'player')) stop = 'damage';
    else if (G.visibleEnemies(run).length) stop = 'newEnemy';
    else if (p.poison > 0) stop = 'poison';
    else if (p.hunger <= 10) stop = 'hunger';
    else if (res.events.some((e) => e.t === 'warn' || e.t === 'telegraph' || e.t === 'steal')) stop = 'event';
    else if (p.hp >= p.maxhp) stop = 'full';
    return { res, stop };
  };

  // ---------- 持ち物の整理 ----------
  // 種類の順：武器→盾→食料→回復→状態異常回復→攻撃・補助→帰還→素材→お宝
  const SORT_GROUP = { weapon: 0, shield: 1, accessory: 1.5, food: 2, heal: 3, cure: 4, sleep: 5, staff: 5, fire: 5, slow: 5, warp: 5, map: 5, sense: 5, clear: 5, charm: 5, return: 6, material: 7, treasure: 8, orb: 9 };
  const ITEM_ORDER = Object.keys(D.ITEMS);
  G.itemSortKey = (it) => [SORT_GROUP[G.def(it).type] ?? 9, ITEM_ORDER.indexOf(it.id), -(it.plus || 0), -(it.charges || 0), it.uid];
  /* 安定した並び替え（同じ並びに対して何度押しても順序が変わらない）。
   * 配列の中身（品物そのもの）は入れ替えるだけで、数・強化値・装備・貸出などは変えない。ターンも消費しない。 */
  G.sortItems = function (list) {
    const keyed = list.map((it) => ({ it, k: G.itemSortKey(it) }));
    keyed.sort((a, b) => { for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i]; return 0; });
    for (let i = 0; i < keyed.length; i++) list[i] = keyed[i].it;
    return list;
  };

  // ---------- 道具 ----------
  G.findBag = (run, uid) => run.bag.find((it) => it.uid === uid) || null;
  // 持っているだけで効く護符
  G.hasCharm = (run, effect) => !!effect && run.bag.some((it) => G.def(it).type === 'charm' && G.def(it).effect === effect);
  // 装備しているアクセサリーの効果（持っているだけでは効かない。装備枠は1つ）
  // 大魔王のローブ（2026年10月21日）：装備している間、状態異常（毒・闇の糸の拘束）を受けない。ただしマドハンドにはつかまれる
  G.robeGuard = (run) => { const a = G.equipped(run.bag, 'accessory'); return !!(a && a.id === 'demon_robe'); };
  G.hasAcc = (run, key) => { const a = G.equipped(run.bag, 'accessory'); return !!(a && G.def(a).acc === key); };

  /* 道具を使う。fromFloor が true なら、バッグではなく足元に落ちている道具を使う（バッグの中身は変わらない。
   * 消費する道具は床から1個なくなる。効果・ターン・対象の選び方はバッグから使うときと同じ処理） */
  function useItem(S, uid, dir, ev, fromFloor) {
    const run = S.run, p = run.player;
    const fl = fromFloor ? G.itemAt(run, p.x, p.y) : null;
    const it = fromFloor ? (fl && fl.item && fl.item.uid === uid ? fl.item : null) : G.findBag(run, uid);
    if (!it) return false;
    const d = G.def(it);
    const remove = () => { if (fromFloor) run.floorItems.splice(run.floorItems.indexOf(fl), 1); else run.bag.splice(run.bag.indexOf(it), 1); };
    // 戦いの前のボスには、道具・杖の効果をかけない（使う前に止める。道具・杖の回数・ターンは減らない）
    if (G.bossWaiting(run) && waitingBossTargeted(run, d, dir)) { G.log(run, WAIT_MSG); ev.push({ t: 'warn', msg: WAIT_MSG }); return false; }
    switch (d.type) {
      case 'bell': {   // 商人の呼鈴：呼べたときだけ1個使う（ターンも1つ）。呼べないときは減らない・ターンも進まない
        const why = G.bellBlock(S);
        if (why || !G.summonMerchant(S)) { G.log(run, why || 'この階には、商人が来られる場所がない。'); ev.push({ t: 'warn', msg: why || '商人を呼べない' }); return false; }
        remove();
        G.log(run, d.name + 'を鳴らした。この階のどこかに旅商人が現れた！');
        ev.push({ t: 'merchantCalled', x: run.merchant.x, y: run.merchant.y });
        return true;
      }
      case 'heal': {
        const before = p.hp;
        p.hp = Math.min(p.maxhp, p.hp + d.heal);
        p.poison = 0; // 回復薬は毒も治す
        remove();
        G.log(run, d.name + 'を使った。HPが' + (p.hp - before) + '回復した。');
        ev.push({ t: 'heal', x: p.x, y: p.y, n: p.hp - before });
        if (p.hp > p.maxhp * 0.3) p.lowWarned = false;
        return true;
      }
      case 'food': {
        const before = p.hunger;
        p.hunger = Math.min(D.PLAYER.maxHunger, p.hunger + d.food);
        remove();
        G.log(run, d.name + 'を食べた。満腹度が' + (p.hunger - before) + '回復した。');
        ev.push({ t: 'eat', x: p.x, y: p.y, n: p.hunger - before });
        return true;
      }
      case 'sleep': {
        remove();
        const vis = G.visibleEnemies(run);
        for (const e of vis) e.sleep = Math.max(e.sleep, e.boss ? 3 : d.turns);
        G.log(run, d.name + 'をたいた。' + (vis.length ? '見えている敵が眠った！' : 'あたりにいい香りが広がった。'));
        ev.push({ t: 'sleep', targets: vis.map((e) => ({ x: e.x, y: e.y })) });
        return true;
      }
      case 'staff': {
        if (dir && DIRS[dir]) p.dir = dir;
        if (!it.charges) {
          G.log(run, d.name + 'をふったが、何も出なかった。');
          ev.push({ t: 'fizzle' });
          return true;
        }
        it.charges--;
        const [dx, dy] = DIRS[p.dir];
        let x = p.x, y = p.y, hitE = null;
        const path = [];
        for (let i = 0; i < 20; i++) {
          if (!G.canStep(run.map, x, y, dx, dy)) break;
          x += dx; y += dy;
          path.push({ x, y });
          hitE = G.enemyAt(run, x, y);
          if (hitE) break;
        }
        ev.push({ t: 'bolt', path, dir: p.dir, kind: d.tint === 'king' ? 'king' : 'staff', hit: !!hitE });
        if (hitE) damageEnemy(S, hitE, d.dmg, ev, '雷が' + D.ENEMIES[hitE.type].name + 'に命中！ ' + d.dmg + 'のダメージ。', 'magic');
        else G.log(run, '雷は壁に当たって消えた。');
        return true;
      }
      case 'sense': { // 気配察知：この階の敵の位置を地図に出す（視界・敵の索敵は変えない。地形や道具は明かさない）
        remove();
        run.sense = run.floor;
        G.log(run, d.name + 'を読んだ。この階にいる敵の気配が地図に浮かんだ！');
        ev.push({ t: 'sense' });
        return true;
      }
      case 'map': {
        remove();
        run.explored.fill(0);
        for (let i = 0; i < run.explored.length; i++) if (run.map.tiles[i] !== DG.WALL) run.explored[i] = 1;
        run.revealed = true;
        G.log(run, 'みとおしの巻物を読んだ。この階の様子がわかった！');
        ev.push({ t: 'reveal' });
        return true;
      }
      case 'warp': {
        remove();
        const from = { x: p.x, y: p.y };   // 演出用（煙を出す場所）
        // 今いる部屋以外で、できるだけ遠い部屋へ
        const here = G.roomForView(run, p.x, p.y);
        let best = null, bd = -1;
        for (let i = 0; i < 12; i++) {
          const room = R.pick(run.rng, run.map.rooms.filter((r) => r !== here).concat(run.map.rooms.length === 1 ? run.map.rooms : []));
          const t = DG.randomRoomTile(run.rng, room);
          if (G.enemyAt(run, t.x, t.y) || G.merchantAt(run, t.x, t.y)) continue;
          const d = Math.abs(t.x - p.x) + Math.abs(t.y - p.y);
          if (d > bd) { bd = d; best = t; }
        }
        if (best) { p.x = best.x; p.y = best.y; G.updateVision(run); }
        G.log(run, 'けむり玉を投げた！{take}は煙にまぎれて逃げ出した。');
        ev.push({ t: 'warp', from, to: { x: p.x, y: p.y } });
        checkMonsterHouse(run, ev);
        checkBossRoom(S, ev);
        return true;
      }
      case 'slow': {
        remove();
        const vis = G.visibleEnemies(run);
        for (const e of vis) e.slow = Math.max(e.slow || 0, e.boss ? 6 : d.turns);
        G.log(run, d.name + 'をまいた。' + (vis.length ? '見えている敵の動きが鈍くなった！' : '粉は風に消えた。'));
        ev.push({ t: 'slow', targets: vis.map((e) => ({ x: e.x, y: e.y })) });
        return true;
      }
      case 'fire': {
        remove();
        const vis = G.visibleEnemies(run);
        G.log(run, d.name + 'を読んだ！雷鳴がとどろく！');
        ev.push({ t: 'fire', targets: vis.map((e) => ({ x: e.x, y: e.y })) });
        for (const e of vis) if (run.enemies.includes(e)) damageEnemy(S, e, d.dmg, ev, D.ENEMIES[e.type].name + 'に' + d.dmg + 'のダメージ。', 'magic');
        return true;
      }
      case 'clear': {
        remove();
        run.fog = 0; p.bound = 0; p.bindGuard = 12;
        G.log(run, d.name + 'をたいた。霧が晴れ、体が軽くなった！');
        ev.push({ t: 'heal', x: p.x, y: p.y, n: 0, kind: 'clear' });
        G.updateVision(run);
        return true;
      }
      case 'cure': {
        remove();
        p.poison = 0; p.poisonGuard = 30;
        const before = p.hp; p.hp = Math.min(p.maxhp, p.hp + 20);
        G.log(run, d.name + 'を使った。毒が消え、体が軽くなった。');
        ev.push({ t: 'heal', x: p.x, y: p.y, n: p.hp - before, kind: 'cure' });
        return true;
      }
      case 'return': {
        endRun(S, 'return', '帰還の巻物で村へ戻った。');
        ev.push({ t: 'return', scroll: true, x: p.x, y: p.y });
        return false; // 探索終了（敵の行動なし）
      }
      case 'weapon': case 'shield': case 'accessory':
        return fromFloor ? false : toggleEquip(S, uid, ev);
      default:
        G.log(run, d.name + 'は使う道具ではない。');
        return false;
    }
  }

  // 装備の付け替え（村ではターンの概念なし）
  G.toggleEquipInBag = function (bag, uid) {
    const it = bag.find((x) => x.uid === uid);
    if (!it) return null;
    const type = G.def(it).type;
    if (type !== 'weapon' && type !== 'shield' && type !== 'accessory') return null;
    if (it.eq) { it.eq = false; return 'off'; }
    for (const o of bag) if (o !== it && G.def(o).type === type) o.eq = false;
    it.eq = true;
    return 'on';
  };

  function toggleEquip(S, uid, ev) {
    const run = S.run;
    const it = G.findBag(run, uid);
    const r = G.toggleEquipInBag(run.bag, uid);
    if (!r) return false;
    G.log(run, G.itemName(it) + (r === 'on' ? 'を装備した。' : 'を外した。'));
    ev.push({ t: 'equip' });
    return true;
  }

  function dropItem(S, uid, ev) {
    const run = S.run, p = run.player;
    const it = G.findBag(run, uid);
    if (!it) return false;
    if (G.itemAt(run, p.x, p.y) || G.onStairs(run) || G.onCrack(run) || G.onReturnPoint(run) || G.onPortal(run)) {
      G.log(run, 'ここには置けない。');
      return false;
    }
    it.eq = false;
    run.bag.splice(run.bag.indexOf(it), 1);
    run.floorItems.push({ x: p.x, y: p.y, item: it });
    G.log(run, G.itemName(it) + 'を足元に置いた。');
    ev.push({ t: 'drop' });
    return true;
  }

  /* ---------- 投げる ----------
   * 8方向のどれかへ1個投げる。直線上の最初の敵に当たる（壁は通らず、斜めでも壁の角は抜けない）。射程は D.THROW.range。
   * 当たった道具はなくなり、種類ごとの効果（G.throwEffect）が敵だけにかかる。外れたら、止まった所かその近くの床に落ちる。
   * fromFloor：足元の道具を直接投げる（バッグがいっぱいでも投げられる）。装備中の品・大切な物は投げられない（ターンも消費しない）。 */
  G.canThrow = function (it) {
    const d = G.def(it);
    if (!d || d.type === 'orb') return { ok: false, msg: d ? d.name + 'は大切な物なので投げられない。' : '' };
    if (it.eq) return { ok: false, msg: G.itemName(it) + 'は装備中。外してから投げよう。' };
    return { ok: true };
  };
  // 投げた道具が敵に当たったときの効果の種類（一覧表示・テスト用）
  G.throwKind = function (d) {
    if (d.type === 'sleep') return 'sleep';
    if (d.type === 'slow') return 'slow';
    if (d.type === 'heal' || d.type === 'cure') return 'heal';
    if (d.type === 'warp') return 'warp';
    if (d.type === 'weapon') return 'weapon';
    return 'small';
  };
  G.throwSmallDamage = (run) => Math.max(1, Math.round(D.THROW.small.base + D.THROW.small.perFloor * run.floor));
  /* 道具・杖・投げた物が、戦いの前のボスに当たるか（効果をかける前に調べる） */
  function firstEnemyInLine(run, dir, range, stopAtMerchant) {
    const p = run.player, [dx, dy] = DIRS[dir];
    let x = p.x, y = p.y;
    for (let i = 0; i < range; i++) {
      if (!G.canStep(run.map, x, y, dx, dy)) return null;
      if (stopAtMerchant && G.merchantAt(run, x + dx, y + dy)) return null;
      x += dx; y += dy;
      const e = G.enemyAt(run, x, y);
      if (e) return e;
    }
    return null;
  }
  function waitingBossTargeted(run, d, dir) {
    if (['sleep', 'slow', 'fire'].includes(d.type)) return G.visibleEnemies(run).some((e) => e.boss);
    if (d.type === 'staff' && run.bag) { const dd = dir && DIRS[dir] ? dir : run.player.dir; const e = DIRS[dd] && firstEnemyInLine(run, dd, 20); return !!(e && e.boss); }
    return false;
  }
  function throwItem(S, uid, dir, ev, fromFloor) {
    const run = S.run, p = run.player, T = D.THROW;
    if (!DIRS[dir]) return false;
    const fl = fromFloor ? G.itemAt(run, p.x, p.y) : null;
    const it = fromFloor ? (fl && fl.item && fl.item.uid === uid ? fl.item : null) : G.findBag(run, uid);
    if (!it) return false;
    if (G.bossWaiting(run)) { const e = firstEnemyInLine(run, dir, T.range, true); if (e && e.boss) { G.log(run, WAIT_MSG); ev.push({ t: 'warn', msg: WAIT_MSG }); return false; } }
    const chk = G.canThrow(it);
    if (!chk.ok) { G.log(run, chk.msg); return false; }
    const d = G.def(it);
    // 手から離す（ここで1個だけ。二重に投げられない）
    if (fromFloor) run.floorItems.splice(run.floorItems.indexOf(fl), 1); else run.bag.splice(run.bag.indexOf(it), 1);
    p.dir = dir;
    const [dx, dy] = DIRS[dir];
    let x = p.x, y = p.y, hitE = null;
    const path = [];
    for (let i = 0; i < T.range; i++) {
      if (!G.canStep(run.map, x, y, dx, dy)) break;
      if (G.merchantAt(run, x + dx, y + dy)) break;   // 商人の手前で落ちる（商人には当てない）
      x += dx; y += dy;
      path.push({ x, y });
      hitE = G.enemyAt(run, x, y);
      if (hitE) break;
    }
    const to = path.length ? path[path.length - 1] : { x: p.x, y: p.y };
    ev.push({ t: 'throw', from: { x: p.x, y: p.y }, to, id: it.id, hit: !!hitE });
    G.log(run, G.itemName(it) + 'を投げた。');
    if (hitE) { throwHit(S, hitE, it, d, ev); return true; }
    // 外れた：止まった所に落ちる。ふさがっていれば近くの空いた床へ（なければ消える）
    const spot = G.landingSpot(run, to.x, to.y);
    if (spot) {
      run.floorItems.push({ x: spot.x, y: spot.y, item: it });
      G.log(run, G.itemName(it) + 'は床に落ちた。');
      ev.push({ t: 'land', x: spot.x, y: spot.y });
    } else G.log(run, G.itemName(it) + 'は落ちる場所がなく、どこかへ消えてしまった。');
    return true;
  }
  /* 落ちる場所：そのマスが空いていればそこ。だめなら、壁を通らずに歩いて行ける近くの空いた床（2マス以内）から一番近い所。
   * 空いた床＝通れる床で、道具・階段・帰還の祠・帰還口・商人がないマス（敵やたけの足元は可。既存の「置く」と同じく1マスに道具1つ）。 */
  G.landingSpot = function (run, x0, y0) {
    const free = (x, y) => DG.passable(run.map, x, y) && !G.itemAt(run, x, y) && !DG.same(run.stairs, { x, y }) && !DG.same(run.returnPoint, { x, y }) &&
      !DG.same(run.portal, { x, y }) && !G.merchantAt(run, x, y);
    if (free(x0, y0)) return { x: x0, y: y0 };
    const seen = new Set([x0 + ',' + y0]), q = [{ x: x0, y: y0, d: 0 }];
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      if (c.d >= 2) continue;
      for (const [dx, dy] of STEP8) {
        const nx = c.x + dx, ny = c.y + dy, k = nx + ',' + ny;
        if (seen.has(k) || !G.canStep(run.map, c.x, c.y, dx, dy)) continue;
        seen.add(k);
        if (free(nx, ny)) return { x: nx, y: ny };
        q.push({ x: nx, y: ny, d: c.d + 1 });
      }
    }
    return null;
  };
  // 当たった敵にだけ効果をかける（たけ・階全体にはかけない）。当たった道具はなくなる
  function throwHit(S, e, it, d, ev) {
    const run = S.run, T = D.THROW, name = D.ENEMIES[e.type].name, kind = G.throwKind(d);
    const at = { x: e.x, y: e.y };
    G.log(run, G.itemName(it) + 'は' + name + 'に当たった！');
    switch (kind) {
      case 'sleep': {
        const n = e.boss ? T.sleepBoss : d.turns;
        e.sleep = Math.max(e.sleep, n);
        if (e.charge) { e.charge = null; G.log(run, name + 'の構えがとけた。'); }
        G.log(run, name + 'は眠ってしまった！（' + n + 'ターン）');
        ev.push({ t: 'sleep', targets: [at], thrown: true });
        return;
      }
      case 'slow': {
        const n = e.boss ? T.slowBoss : d.turns;
        e.slow = Math.max(e.slow || 0, n);
        G.log(run, name + 'の動きが鈍くなった！（' + n + 'ターン）');
        ev.push({ t: 'slow', targets: [at], thrown: true });
        return;
      }
      case 'heal': {
        const amt = d.type === 'cure' ? T.cureHeal : d.heal;
        const before = e.hp;
        e.hp = Math.min(e.maxhp, e.hp + amt);
        G.log(run, name + 'のHPが' + (e.hp - before) + '回復してしまった。');
        ev.push({ t: 'enemyHeal', x: e.x, y: e.y, n: e.hp - before });
        return;
      }
      case 'warp': {
        if (!e.boss && !D.ENEMIES[e.type].clone) {
          for (let i = 0; i < 30; i++) {
            const t = DG.randomRoomTile(run.rng, R.pick(run.rng, run.map.rooms));
            if (G.isVisible(run, t.x, t.y) || G.enemyAt(run, t.x, t.y) || G.merchantAt(run, t.x, t.y) || DG.same(t, run.player)) continue;
            e.x = t.x; e.y = t.y; e.tx = e.ty = null; e.charge = null;
            G.log(run, name + 'は煙に包まれて、どこかへ消えた！');
            ev.push({ t: 'warp', from: at, to: null });
            return;
          }
        }
        const n = G.throwSmallDamage(run);
        damageEnemy(S, e, n, ev, '煙は効かなかった。' + name + 'に' + n + 'のダメージ。');
        return;
      }
      case 'weapon': {
        const atk = T.weapon.base + (d.atk + (it.plus || 0)) * T.weapon.mul;
        const n = calcDamage(run.rng, atk, e.def);
        damageEnemy(S, e, n, ev, name + 'に' + n + 'のダメージ。');
        return;
      }
      default: {
        const n = G.throwSmallDamage(run);
        damageEnemy(S, e, n, ev, name + 'に' + n + 'のダメージ。');
      }
    }
  }

  // ---------- ターン終了処理 ----------
  function endTurn(S, ev) {
    const run = S.run, p = run.player;
    checkBossRoom(S, ev);
    run.turn++;
    // 満腹度（満腹の腕輪を装備している間は減らない。今の満腹度はそのまま）
    if (!G.hasAcc(run, 'hunger') && !G.sets(run).shieldRobe) p.hungerAcc++;   // 満腹の腕輪・ファントムマスク・漆黒の盾＋ローブ
    if (p.hungerAcc >= G.hungerTurns(run)) {
      p.hungerAcc = 0;
      if (p.hunger > 0) {
        p.hunger--;
        if (p.hunger === 30) { G.log(run, 'おなかが減ってきた…。'); ev.push({ t: 'warn', msg: 'おなかが減ってきた' }); }
        if (p.hunger === 10) { G.log(run, 'おなかがペコペコだ！何か食べよう。'); ev.push({ t: 'warn', msg: 'おなかがペコペコ！' }); }
        if (p.hunger === 0) { G.log(run, '空腹で力が出ない…。HPが減っていく！'); ev.push({ t: 'warn', msg: '満腹度0！HPが減っていく' }); }
      }
    }
    if (p.poisonGuard > 0) p.poisonGuard--;
    if (p.poison > 0) {
      p.poison--;
      const n = Math.max(1, Math.round(p.maxhp * D.POISON.dmgRate));
      p.hp -= n;
      ev.push({ t: 'hit', x: p.x, y: p.y, n, target: 'player', poison: true });
      if (p.hp <= 0 && die(S, '毒で倒れた')) return;
      if (p.poison === 0) { p.poisonGuard = D.POISON.guard; G.log(run, '毒が抜けた。'); }
    }
    if (p.hunger > 0 && !p.poison) {
      p.starveAcc = 0;
      p.regenAcc += p.maxhp / D.PLAYER.regenTurns * (G.sets(run).robe ? D.SETS.robeRegen : 1);   // 大魔王のローブ：2倍（セットでも2倍まで）
      if (p.regenAcc >= 1) {
        const n = Math.floor(p.regenAcc);
        p.regenAcc -= n;
        p.hp = Math.min(p.maxhp, p.hp + n);
      }
    } else if (p.hunger <= 0) {
      p.regenAcc = 0;
      p.starveAcc++;
      if (p.starveAcc >= D.PLAYER.starveTurns) {
        p.starveAcc = 0;
        p.hp -= 1;
        ev.push({ t: 'hit', x: p.x, y: p.y, n: 1, target: 'player' });
        if (p.hp <= 0 && die(S, '空腹で倒れた')) return;
      }
    }
    // 敵の行動（1ターンに各敵1回まで）
    for (const e of run.enemies.slice()) {
      if (run.over) break;
      if (!run.enemies.includes(e)) continue;
      enemyAct(S, e, ev);
    }
    if (run.over) return;
    // 床の危険（予告の数字が0になると発動。印の上にいるとダメージ）
    if (run.hazards && run.hazards.length) {
      for (const h of run.hazards) h.t--;
      const fire = run.hazards.filter((h) => h.t <= 0);
      run.hazards = run.hazards.filter((h) => h.t > 0);
      if (fire.length) {
        ev.push({ t: 'blast', tiles: fire.map((h) => ({ x: h.x, y: h.y, kind: h.kind, circle: h.name === '魔法陣の炎' })), kind: fire[0].kind, from: fire[0].from || null });   // from：演出の起点（フレイザードの床）
        const h0 = fire.find((o) => o.x === p.x && o.y === p.y), h = h0 && !G.sets(run).all3 ? h0 : null;   // 3点セット：飛んでいるので床の印のダメージを受けない
        if (h0 && !h) G.log(run, '宙を舞って、' + h0.name + 'を受けなかった！');
        if (h) {
          let dmg = calcDamage(run.rng, h.dmg, G.playerDef(run));
          if (G.hasCharm(run, h.kind === 'bolt' ? 'bolt' : (h.kind === 'fire' || h.kind === 'ice') ? 'fireice' : '')) dmg = Math.ceil(dmg / 2);
          dmg = Math.min(dmg, Math.max(1, Math.round(p.maxhp * (h.cap || 0.6))));   // 罠などで一撃で倒れない上限
          p.hp -= dmg;
          G.log(run, h.name + '！ {take}は' + dmg + 'のダメージ。');
          ev.push({ t: 'hit', x: p.x, y: p.y, n: dmg, target: 'player', big: true });
          if (p.hp <= 0 && die(S, h.name + 'にやられた')) return;
        } else if (fire.some((o) => Math.max(Math.abs(o.x - p.x), Math.abs(o.y - p.y)) <= 1)) G.log(run, '床の印をかわした！');
      }
    }
    if (run.fog > 0) { run.fog--; if (!run.fog) G.log(run, '霧が晴れた。'); }
    if (p.bound > 0) { p.bound--; if (!p.bound) { p.bindGuard = 4; p.boundBy = null; G.log(run, '体が動くようになった！'); } }
    else if (p.bindGuard > 0) p.bindGuard--;
    // 時間経過で敵が湧く（見えない場所）
    if (run.turn % D.SPAWN_INTERVAL === 0 && run.enemies.length < D.maxEnemies(run.floor) && !G.F(run).boss) spawnEnemy(S);
    G.updateVision(run);
    if (p.hp <= p.maxhp * 0.3 && !p.lowWarned) {
      p.lowWarned = true;
      G.log(run, 'HPが残りわずか！回復するか逃げよう。');
      ev.push({ t: 'warn', msg: 'HPが少ない！' });
    } else if (p.hp > p.maxhp * 0.5) p.lowWarned = false;
  }

  function spawnEnemy(S) {
    const run = S.run, F = G.F(run);
    for (let tries = 0; tries < 30; tries++) {
      const room = R.pick(run.rng, run.map.rooms);
      const pos = DG.randomRoomTile(run.rng, room);
      if (G.isVisible(run, pos.x, pos.y) || G.enemyAt(run, pos.x, pos.y) || DG.same(pos, run.player)) continue;
      if (Math.abs(pos.x - run.player.x) + Math.abs(pos.y - run.player.y) < 6) continue;
      run.enemies.push(makeEnemy(run, R.weighted(run.rng, F.enemies), pos.x, pos.y));
      return;
    }
  }

  // 近接攻撃できる隣接（斜めも可。ただし壁の角越しは不可）
  function adjacent(run, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1) return false;
    return G.canStep(run.map, a.x, a.y, dx, dy);
  }
  G.adjacent = adjacent;

  // ---------- ボス部屋 ----------
  // 描くときの地域：地図に残した見た目（ボスの部屋）を優先。無ければ階の定義
  G.themeOf = (run) => (run.map && run.map.theme) || G.F(run).theme;
  G.inArena = (run, x, y) => { const A = run && run.bossFight; return !!A && x >= A.x && x < A.x + A.w && y >= A.y && y < A.y + A.h; };
  // 部屋から出られない敵：ボス本人と、ボスが呼んだ敵・分身
  const confined = (run, e) => !!(run.bossFight && (e.boss || e.summoned));
  G.confined = confined;
  // 戦いが始まる前（たけがまだボス部屋に入っていない）
  G.bossWaiting = (run, e) => !!(run.bossFight && !run.bossFight.engaged && (!e || e.boss));
  /* 部屋の中央に近い、空いている床（ボスの置き場所・補正先）。avoid：重ねたくない位置 */
  G.arenaCenter = function (run, avoid) {
    const A = run.bossFight;
    return G.arenaNear(run, A.x + (A.w >> 1), A.y + (A.h >> 1), avoid);
  };
  // ボス部屋の中で (cx, cy) にいちばん近い、空いている床（敵・たけ・avoid のマスは除く）
  G.arenaNear = function (run, cx, cy, avoid) {
    const A = run.bossFight;
    let best = null, bd = 1e9;
    for (let y = A.y; y < A.y + A.h; y++) for (let x = A.x; x < A.x + A.w; x++) {
      if (!DG.passable(run.map, x, y) || G.enemyAt(run, x, y) || (run.player && run.player.x === x && run.player.y === y)) continue;
      if (avoid && avoid.some((o) => o && o.x === x && o.y === y)) continue;
      const d = Math.max(Math.abs(x - cx), Math.abs(y - cy)) * 100 + Math.abs(x - cx) + Math.abs(y - cy);
      if (d < bd) { bd = d; best = { x, y }; }
    }
    return best || { x: cx, y: cy };
  };
  /* たけがボス部屋の中へ初めて入ったら戦い開始（1回だけ）。入ったターンにボスは動かない（入室直後の追い打ちなし）。
   * 登場ムービーのあるボス（D.BOSS_INTROS。ボスIDで決める）で、まだ見ていなければ、戦いを始める前にムービーを流す：
   *   run.bossFight.intro = 'pending'（ムービー中）→ 画面が G.finishBossIntro を1回だけ呼ぶ → 'done' で戦い開始。
   *   ムービー中は戦いが始まっていない（ボスは中央で待つ・HPと位置はそのまま）。たけは動けない（画面が入力を止め、G.act も進めない）。
   *   見た記録は村の story.introSeen（セーブに残る）。退室・再入室・次の探索では流さない。
   *   読み込み直したときに 'pending' なら、画面がムービーを最初から流し直す（スキップできる）。 */
  function checkBossRoom(S, ev) {
    const run = S.run, A = run.bossFight, p = run.player;
    if (!A || A.engaged || A.intro === 'pending' || !G.inArena(run, p.x, p.y)) return;
    const boss = run.enemies.find((e) => e.boss), id = boss ? boss.type : null, st = S.village.story;
    if (id && D.BOSS_INTROS && D.BOSS_INTROS[id] && A.intro !== 'done' && (!G.introSeen(S, id) || (D.INTRO_EVERY_TIME && D.INTRO_EVERY_TIME[id]))) {
      A.intro = 'pending';
      ev.push({ t: 'bossIntro', boss: id });
      return;
    }
    engageBoss(S, ev, false);
  }
  G.checkBossRoom = checkBossRoom;
  /* 階に着いた直後に戦いが始まるボス（D.BOSS_ARRIVAL。最終章33階の真大魔王バーン。配置の版4だけ）。
   * 階段で着いたとき1回だけ呼ぶ：たけをボス部屋の中（入口から3マス、通路と同じ行）に置き、checkBossRoom と同じ判定で
   * 登場ムービー（まだ見ていなければ bossIntro → G.finishBossIntro で戦い開始）か、すぐに戦い開始。歩いて部屋に入る必要はない。
   * 地図・当たり判定・ボスの位置は変えない（たけの立つ場所だけ。前室の道具は戦いのあとでも拾いに戻れる） */
  G.arriveBossFloor = function (S, ev) {
    const run = S.run, A = run.bossFight, F = G.F(run), p = run.player;
    if (!A || A.engaged || !F.boss || !(D.BOSS_ARRIVAL && D.BOSS_ARRIVAL[F.boss]) || G.layoutOf(run) < 4) return false;
    // 入口から3マス入った所（ボスとの間は4マス。戦いの始まりに、ボスが画面に入る距離）。
    // 下の入口（2026年10月20日からの形）：入口の列で、広間の下の端から3マス上。以前の形（左の入口）：入口の行で、左の端から3マス右
    const below = p.y >= A.y + A.h || !!run.map.arenaOnly;   // 決戦場だけの33階：たけはもう広間の中（同じ位置・上向き）
    const x = below ? Math.max(A.x, Math.min(A.x + A.w - 1, p.x)) : Math.min(A.x + 3, A.x + A.w - 1);
    const y = below ? Math.max(A.y, A.y + A.h - 4) : p.y >= A.y && p.y < A.y + A.h ? p.y : A.y + (A.h >> 1);
    const spot = DG.passable(run.map, x, y) && !G.enemyAt(run, x, y) ? { x, y } : G.arenaCenter(run, [run.enemies.find((e) => e.boss)]);
    p.x = spot.x; p.y = spot.y; p.dir = below ? 'up' : 'right';
    G.updateVision(run);
    checkBossRoom(S, ev);
    return true;
  };
  function engageBoss(S, ev, afterIntro) {
    const run = S.run, A = run.bossFight;
    A.engaged = true;
    const bosses = run.enemies.filter((e) => e.boss);
    // 版3の35階：決戦の前に、サイたちの祈りでHPと満腹度を今の最大まで・状態異常（毒・拘束）も治る。
    // 戦いの開始（engaged）と同じ1回だけ。登場ムービーの途中で読み込み直しても、開始は1回なので重ならない
    if (G.finalV3(run) && bosses.some((b) => b.type === 'truevearn')) {
      G.fullRecover(run);
      run.final.stage = 'battle2'; if (!run.rematch) S.village.story.finalStage = 'battle2';
      G.log(run, '{sai}たちの祈りが届いた！ HPと満腹度が回復し、体の不調も消えた。');
      ev.push({ t: 'prayer' });
    }
    // ムービーのあとは、入室のターンはもう終わっているので、待たせるターンは足さない（次のターンから動く＝今までと同じ間合い）
    for (const b of bosses) { if (!afterIntro) b.hold = Math.max(b.hold || 0, 1); b.awake = true; }
    // 再戦：ボスの強さを、いまのたけ（攻撃力・防御・最大HP）に合わせる（D.REMATCH）
    if (run.rematch) for (const b of bosses) if (!b.rematchScaled) G.rematchScale(run, b);
    const name = run.trial ? bosses.map((b) => D.ENEMIES[b.type].name).join('と') : bosses.length ? D.ENEMIES[bosses[0].type].name : 'ボス';
    G.log(run, name + 'との戦いが始まった！');
    ev.push({ t: 'bossStart', boss: bosses.length ? bosses[0].type : null });
  }
  /* 登場ムービーの終わり（最後まで見た・スキップ・読み込めなかった、のどれでも同じ）。何度呼んでも戦いの開始は1回だけ。
   * ターンは進めない。戻り値：起きたできごと（bossStart。すでに終わっていれば空） */
  G.finishBossIntro = function (S) {
    const run = S.run, A = run && run.bossFight, ev = [];
    if (!A || A.intro !== 'pending') return ev;
    A.intro = 'done';
    const boss = run.enemies.find((e) => e.boss), st = S.village.story;
    if (boss) { st.introSeen = st.introSeen || {}; st.introSeen[D.introSeenKey(boss.type)] = true; }
    if (!A.engaged) engageBoss(S, ev, true);
    return ev;
  };
  /* ダンジョンの曲：ボス戦の間（入室から撃破まで。大魔王バーンから真大魔王バーンへの準備の間も）はボス戦の曲、それ以外は探索の曲 */
  G.dungeonBgm = function (run) {
    const A = run && run.bossFight;
    if (A && A.engaged && !A.won) return 'boss';
    const f = run && run.floor, B = f && (D.DUNGEON_BGM || []).find((b) => f >= b.from && f <= b.to);   // 階ごとの曲（D.DUNGEON_BGM）
    return B ? B.scene : 'dungeon';
  };
  const WAIT_MSG = '部屋に入ってから戦おう';

  const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

  function enemyAct(S, e, ev) {
    const run = S.run, p = run.player, E = D.ENEMIES[e.type];
    // ボス部屋：戦いが始まるまで、ボスは中央で待つ（移動・攻撃・特殊能力・予告をしない）
    if (G.bossWaiting(run, e)) return;
    // モンスターハウスで目を覚ました直後のターンは動かない
    if (e.hold > 0) { e.hold--; return; }
    if (e.guard > 0) e.guard--;   // あくまのきしの防御：自分の行動のたびに1減る（0で終わり）
    // 眠り（眠ると予告中の攻撃も中断される）
    if (e.sleep > 0) {
      if (e.charge || e.stance) { e.charge = null; e.stance = 0; G.log(run, E.name + 'の構えがとけた。'); }
      if (e.sleep > 1000) { // 休眠中のきりかぶおばけ：近づくと起きる
        if (cheb(e, p) <= 2) { e.sleep = 0; G.log(run, E.name + 'が目を覚ました！'); }
        return;
      }
      e.sleep--;
      if (e.sleep === 0) G.log(run, E.name + 'が目を覚ました。');
      return;
    }
    // 遅い敵・鈍足の敵は2ターンに1回
    if (e.slow > 0) { e.slow--; if (run.turn % 2 === 1) return; }
    else if ((E.ai === 'slow' || E.slowMove) && run.turn % 2 === 1 && !e.charge) return;
    // 大技のあとの隙
    if (e.rest > 0) { e.rest--; e.acts++; return; }
    e.acts++;
    // 変身中（D.FORMS）：ボス・分身・メタルキング以外の敵は、大魔王バーンの姿なら襲ってこず（うろうろ）、竜魔神バランの姿なら逃げる
    const FM = run.form && D.FORMS[run.form];
    if (FM && FM.effect && !e.boss && !E.clone && E.ai !== 'king') {
      e.charge = null; e.tx = e.ty = null;
      if (FM.effect === 'fear' ? !stepAway(run, e) : true) randomStep(run, e);
      return;
    }
    const sees = G.isVisible(run, e.x, e.y); // 互いに見えている
    if (sees) { e.tx = p.x; e.ty = p.y; }
    if (e.charge) { resolveCharge(S, e, ev); return; }
    switch (E.ai) {
      case 'boss':
        if (G.BOSS_AI && G.BOSS_AI[e.type]) { if (G.BOSS_AI[e.type](S, e, ev, sees, H)) return; break; }
        if (bossAct(S, e, ev, sees)) return; break;
      case 'clone': // 分身：本物と同じ姿で近づき、弱い攻撃をする
        if (!sees && !e.tx) { e.tx = p.x; e.ty = p.y; }
        break;
      case 'telegraph':
        if (sees && adjacent(run, e, p)) {
          // あくまのきし：ときどき攻撃の代わりに盾を構える（次の行動まで受けるダメージ半分）
          if (E.defend && R.chance(run.rng, E.defend.chance)) {
            e.guard = 1; e.dir = G.dirOf(p.x - e.x, p.y - e.y) || e.dir;
            G.log(run, E.name + 'は盾を構えた！'); ev.push({ t: 'eguard', id: e.id }); return;
          }
          startCharge(S, e, ev, [{ x: p.x, y: p.y }], E.heavy, 1, 'が武器を大きく振りかぶった！'); return;
        }
        break;
      case 'erratic':   // ホイミスライム：傷ついた仲間がいれば回復（heal）
        if (E.heal && supportHeal(S, e, ev)) return;
        break;
      case 'flee': {    // メタルスライム：見えている間は steps 歩、たけから逃げる。攻撃しない。追いこまれたらその場に
        if (sees) {
          let moved = 0;
          const fm = fleeMap(run);
          for (let i = 0; i < (E.steps || 1); i++) { if (!fleeStep(run, e, fm)) break; moved++; }
          e.tx = e.ty = null;   // 見えなくなったら、たけの方ではなく、うろうろする
          if (moved) ev.push({ t: 'eanim', id: e.id, kind: 'escape', dx: Math.sign(e.x - p.x) });
          return;
        }
        moveEnemy(run, e);
        return;
      }
      case 'king': kingAct(S, e, ev, sees); return;
      case 'area':
        if (sees && cheb(e, p) <= 1) { startCharge(S, e, ev, areaTiles(run, e, 1), E.heavy, 1, 'が地面を踏みならそうとしている！'); return; }
        break;
      case 'support':
        if (supportHeal(S, e, ev)) return;
        if (sees && !adjacent(run, e, p) && cheb(e, p) <= 2 && stepAway(run, e)) return;
        break;
      case 'thief':
        if (e.flee) { if (!stepAway(run, e)) randomStep(run, e); return; }
        if (adjacent(run, e, p) && run.runGold > 0) {
          if (!G.hasAcc(run, 'theft')) { steal(S, e, ev); return; }
          if (!e.theftBlocked) { e.theftBlocked = true; G.log(run, E.name + 'がお金をねらったが、がまぐちの守りが口を閉じた！'); }
        }
        break;
      case 'magic': {
        // ベビーサタン（blaze）：every 行動ごとに、たけのまわり3×3を予告して炎の呪文（次の行動で発動）
        if (E.blaze) {
          e.cds = e.cds || {};
          if (e.cds.blaze == null) e.cds.blaze = 2; else if (e.cds.blaze > 0) e.cds.blaze--;
          if (sees && !e.cds.blaze && cheb(e, p) <= E.blaze.range) {
            const tiles = [];
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (DG.passable(run.map, p.x + dx, p.y + dy)) tiles.push({ x: p.x + dx, y: p.y + dy });
            startCharge(S, e, ev, tiles, E.blaze.mult, E.blaze.rest, 'が両手に炎を集めた！ {take}のまわりが燃え上がる！');
            e.cds.blaze = E.blaze.every;
            return;
          }
        }
        if (sees && adjacent(run, e, p) && stepAway(run, e)) return;
        break;
      }
      case 'mimic':   // 化けている間は動かない。たけが隣に来たら正体を現し、この手番で1回だけ攻撃する（変身による追加の先制はない）
        if (e.disguised) { if (!adjacent(run, e, p)) return; revealMimic(run, e, ev); }
        break;
      case 'bomb':    // 爆弾岩：HPが最大の20%以下になると移動しない（隣なら攻撃はする）
        if (e.hp <= e.maxhp * D.STRONG.bombrock.stopAt && !adjacent(run, e, p)) return;
        break;
      case 'breath':  // ドラゴン：一直線上（2〜射程マス）にいれば炎を吐く（待ちあり）。隣なら通常攻撃
        e.cds = e.cds || {}; if (e.cds.breath > 0) e.cds.breath--;
        if (sees && !e.cds.breath && !adjacent(run, e, p) && dragonBreath(S, e, ev)) { e.cds.breath = D.STRONG.dragon.cd; return; }
        break;
      case 'double':  // シルバーデビル：1手番に2回行動。離れていれば2歩、隣なら2回攻撃、1歩目で隣になれば残り1回で攻撃
        for (let k = 0; k < 2 && run.enemies.includes(e) && !run.over; k++) {
          if (adjacent(run, e, p)) enemyAttack(S, e, e.atk, ev, false);
          else { if (G.isVisible(run, e.x, e.y)) { e.tx = p.x; e.ty = p.y; } moveEnemy(run, e); }
        }
        return;
      default: break;
    }
    if (adjacent(run, e, p)) { enemyAttack(S, e, e.atk, ev, false); return; }
    if ((E.ai === 'ranged' || E.ai === 'magic') && sees && canShoot(run, e)) {
      const k = Math.max(0, run.floor - (E.base || 1));
      enemyAttack(S, e, Math.round(E.shoot * (1 + D.ENEMY_SCALE.atk * k)), ev, true);
      return;
    }
    // 距離を取る敵（まほうつかい）：撃てない位置で、たけが keep マス以内なら、近づかずに1歩離れる（離れられなければ、いつもどおり動く）
    if (E.keep && sees && cheb(e, p) <= E.keep && stepAway(run, e)) return;
    if (E.ai === 'erratic' && R.chance(run.rng, 0.35)) { randomStep(run, e); return; }
    moveEnemy(run, e);
    // 速い敵はもう1歩（攻撃はしない）
    if (E.ai === 'fast' && run.enemies.includes(e) && !adjacent(run, e, p)) {
      if (G.isVisible(run, e.x, e.y)) { e.tx = p.x; e.ty = p.y; }
      moveEnemy(run, e);
    }
  }

  function moveEnemy(run, e) {
    /* ボス部屋の中だけを動く。たけが部屋の外（通路）にいる間は、入口に立ちふさがらず部屋の中央へ戻る
     * （入口をふさがない＝いつでも入り直せる。床の大技も部屋の中で使える）。呼ばれた手下は部屋の中をうろつく */
    if (confined(run, e)) {
      const A = run.bossFight, p = run.player, out = !G.inArena(run, p.x, p.y);
      let gx = e.tx != null ? e.tx : p.x, gy = e.ty != null ? e.ty : p.y;
      if (out) { if (e.boss) { gx = A.x + (A.w >> 1); gy = A.y + (A.h >> 1); } else { randomStep(run, e); return; } }
      const tx = Math.max(A.x, Math.min(A.x + A.w - 1, gx)), ty = Math.max(A.y, Math.min(A.y + A.h - 1, gy));
      if (tx === e.x && ty === e.y) return;
      if (!stepToward(run, e, tx, ty)) randomStep(run, e);
      return;
    }
    if (e.tx !== null) {
      if (e.x === e.tx && e.y === e.ty) { e.tx = e.ty = null; randomStep(run, e); return; }
      if (!stepToward(run, e, e.tx, e.ty)) randomStep(run, e);
      return;
    }
    // うろうろ：ランダムな部屋を目指す
    const room = R.pick(run.rng, run.map.rooms);
    const t = DG.randomRoomTile(run.rng, room);
    e.tx = t.x; e.ty = t.y; e.wander = true;
    stepToward(run, e, t.x, t.y);
  }

  // プレイヤーから離れる方向へ1歩
  /* 逃げ回る敵（メタルスライム）の逃げ道の地図。たけからの歩数（8方向・角は通れない）を -1.2 倍して、まわりから
   * 「1歩につき +1」でならす（よくある「逃げの地図」）。下り坂へ進むと、遠くへ逃げつつ、部屋の隅で追いつめられても
   * 壁ぞい・たけの横をすり抜けて広い方へ出られる。壁と未到達のマスは Infinity */
  function fleeMap(run) {
    const m = run.map, W = m.w, H = m.h, p = run.player, d = new Float32Array(W * H).fill(Infinity);
    const q = [p.y * W + p.x]; d[q[0]] = 0;
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of STEP8) { const nx = x + dx, ny = y + dy, j = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || d[j] !== Infinity || !G.canStep(m, x, y, dx, dy)) continue;
        d[j] = d[i] + 1; q.push(j); }
    }
    const f = new Float32Array(W * H);
    for (let i = 0; i < f.length; i++) f[i] = d[i] === Infinity ? Infinity : -1.2 * d[i];
    for (let pass = 0; pass < 24; pass++) {
      let changed = false;
      for (const i of q) { const x = i % W, y = (i / W) | 0;
        for (const [dx, dy] of STEP8) { const nx = x + dx, ny = y + dy, j = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || f[j] === Infinity || !G.canStep(m, x, y, dx, dy)) continue;
          if (f[j] + 1 < f[i]) { f[i] = f[j] + 1; changed = true; } } }
      if (!changed) break;
    }
    return { f, W };
  }
  // 逃げの地図で1歩（下り坂だけ。同じ高さなら、たけから遠い方）。動けなければ false
  function fleeStep(run, e, fm) {
    const p = run.player, { f, W } = fm;
    let best = null, bv = f[e.y * W + e.x], bd = -1;
    for (const [dx, dy] of STEP8) {
      const nx = e.x + dx, ny = e.y + dy;
      if (!G.canStep(run.map, e.x, e.y, dx, dy) || blockedForEnemy(run, nx, ny) || (nx === p.x && ny === p.y)) continue;
      const v = f[ny * W + nx], dd = cheb({ x: nx, y: ny }, p);
      if (v < bv - 1e-6 || (best && Math.abs(v - bv) < 1e-6 && dd > bd)) { bv = v; bd = dd; best = [nx, ny]; }
    }
    if (!best) return false;
    return stepTo(run, e, best[0], best[1]);
  }
  function stepAway(run, e) {
    const p = run.player;
    let best = null, bd = cheb(e, p);
    for (const [dx, dy] of STEP8) {
      const nx = e.x + dx, ny = e.y + dy;
      if (!G.canStep(run.map, e.x, e.y, dx, dy) || blockedForEnemy(run, nx, ny) || (nx === p.x && ny === p.y)) continue;
      const d = Math.max(Math.abs(nx - p.x), Math.abs(ny - p.y));
      if (d > bd) { bd = d; best = [nx, ny]; }
    }
    if (!best) return false;
    return stepTo(run, e, best[0], best[1]);
  }

  // ---- 予告攻撃（見えているときだけ始める。次の行動で発動し、その後に隙ができる） ----
  function areaTiles(run, c, r) {
    const out = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (!dx && !dy) continue;
      const x = c.x + dx, y = c.y + dy;
      if (DG.passable(run.map, x, y)) out.push({ x, y });
    }
    return out;
  }
  function lineTiles(run, e, dx, dy, len) {
    const out = [];
    let x = e.x, y = e.y;
    const conf = e.id != null && confined(run, e);   // ボスから伸びる直線（突進・剣技など）は部屋の中まで
    for (let i = 0; i < len; i++) {
      if (!G.canStep(run.map, x, y, dx, dy)) break;
      if (conf && !G.inArena(run, x + dx, y + dy)) break;
      x += dx; y += dy;
      out.push({ x, y });
    }
    return out;
  }
  // name：技名だけを出す技（真大魔王バーン。画面に技の説明文は出さない。範囲の予告はそのまま）
  /* メタルキング（D.RARE_KING）：動かない。たけと出会う（互いに見える）と動き出す。
   *  近い（near 以内）：最初の grace 回の手番は逃げない。そのあとは手番ごとに escape の確率で、光に包まれてこの階から消える（経験値・道具なし）。
   *   眠り・鈍足・構えのあとの隙などで手番が来ないあいだは逃げられない（enemyAct の手前で止まる）。
   *  離れている：イオナズン。待ち（cd）が0なら「魔力が膨れ上がる…」と予告（e.charge）し、warn 回の手番のあとで発動（resolveIona）。
   *   予告の間に、眠らせる（予告が消える）・見えない所へ隠れる・届かない所へ離れる、で防げる。近づいて逃げられることもある */
  function kingAct(S, e, ev, sees) {
    const run = S.run, p = run.player, K = D.RARE_KING, E = D.ENEMIES[e.type];
    if (sees && !e.met) { e.met = true; e.cd = K.iona.first; }
    if (!e.met) return;
    if (cheb(e, p) <= K.near) {
      e.nearT = (e.nearT || 0) + 1;
      if (e.nearT > K.grace && R.chance(run.rng, K.escape)) {
        run.enemies.splice(run.enemies.indexOf(e), 1);
        G.log(run, E.name + 'は光に包まれて消えた！（この階からいなくなった）');
        ev.push({ t: 'kingWarp', id: e.id, x: e.x, y: e.y, sprite: E.sprite });
        return;
      }
      e.dir = G.dirOf(p.x - e.x, p.y - e.y) || e.dir;
      return;
    }
    e.nearT = 0;
    if (e.cd > 0) { e.cd--; return; }
    if (!sees || cheb(e, p) > K.iona.range) return;
    e.charge = { kind: 'iona', tiles: [], wait: K.iona.warn, rest: 0 };
    e.dir = G.dirOf(p.x - e.x, p.y - e.y) || e.dir;
    G.log(run, '！ ' + E.name + 'の魔力が膨れ上がる……！（見えない所へ隠れるか、眠らせよう）');
    ev.push({ t: 'telegraph', id: e.id, tiles: [], msg: E.name + 'の魔力が膨れ上がる……！', kind: 'iona' });
  }
  // イオナズンの発動：ダメージは1回だけ（演出の爆発がいくつあっても）。届くのは、互いに見えていて range 以内のとき
  function resolveIona(S, e, ev) {
    const run = S.run, p = run.player, K = D.RARE_KING.iona, E = D.ENEMIES[e.type];
    e.cd = K.cd;
    const hits = G.isVisible(run, e.x, e.y) && cheb(e, p) <= K.range;
    let dmg = 0;
    if (hits) { dmg = Math.round(R.int(run.rng, K.dmg[0], K.dmg[1]) * (run.hidden ? K.hiddenMul : 1)); }
    G.log(run, E.name + 'はイオナズンを唱えた！');
    ev.push({ t: 'iona', id: e.id, x: e.x, y: e.y, hit: hits, n: dmg });
    if (!hits) { G.log(run, 'しかし、{take}には届かなかった。'); return; }
    damagePlayer(S, e, dmg, ev, E.name + 'のイオナズン', { big: true, magic: true });
  }
  function startCharge(S, e, ev, tiles, mult, rest, msg, name) {
    const run = S.run, E = D.ENEMIES[e.type];
    e.charge = { tiles, mult, rest };
    e.dir = G.dirOf(run.player.x - e.x, run.player.y - e.y) || e.dir;
    if (name) { G.log(run, '！ ' + E.name + '：' + name); ev.push({ t: 'telegraph', id: e.id, tiles, msg: E.name + '：' + name, name }); return; }
    G.log(run, '！ ' + E.name + msg + '（赤いマスから離れよう）');
    ev.push({ t: 'telegraph', id: e.id, tiles, msg: E.name + msg });
  }
  function resolveCharge(S, e, ev) {
    const run = S.run, p = run.player, E = D.ENEMIES[e.type], c = e.charge;
    if (c.wait > 0) { c.wait--; return; }   // 予告から発動までの残り（メタルキングのイオナズン）
    e.charge = null;
    if (c.kind === 'iona') { resolveIona(S, e, ev); return; }
    e.rest = c.rest || 0;
    // あくまのきし：大技のあとは攻撃を休み、盾で防御（defend.after 行動のあいだ。次に動くまで受けるダメージ半分）
    if (E.defend && !c.kind) { e.rest = E.defend.after; e.guard = E.defend.after + 1; G.log(run, E.name + 'は盾を構え、守りを固めた！'); ev.push({ t: 'eguard', id: e.id }); }
    if (c.kind && G.BOSS_RESOLVE && G.BOSS_RESOLVE[c.kind]) { G.BOSS_RESOLVE[c.kind](S, e, ev, c, H); return; }
    ev.push({ t: 'blast', id: e.id, tiles: c.tiles, fx: c.fx });
    if (c.tiles.some((t) => t.x === p.x && t.y === p.y)) {
      const dmg = calcDamage(run.rng, e.atk * c.mult, G.playerDef(run));
      p.hp -= dmg;
      G.log(run, E.name + 'の大技！{take}は' + dmg + 'のダメージ。');
      ev.push({ t: 'hit', x: p.x, y: p.y, n: dmg, target: 'player', big: true });
      if (p.hp <= 0) die(S, E.name + 'の大技にやられた');
    } else {
      G.log(run, E.name + 'の大技をかわした！' + (e.rest ? '今がチャンスだ。' : ''));
      ev.push({ t: 'miss', x: p.x, y: p.y });
    }
  }

  function bossAct(S, e, ev, sees) {
    const run = S.run, p = run.player, E = D.ENEMIES[e.type], P = E.pattern;
    if (!sees) return false;
    e.cycle = (e.cycle || 0) + 1;
    const enraged = P.enrage && e.hp < e.maxhp * P.enrage;
    const every = enraged ? P.every - 1 : P.every;
    // 仲間を呼ぶ
    if (P.summon && e.cycle % P.summonEvery === 0) {
      const minions = run.enemies.filter((m) => m.summoned).length;
      if (minions < P.summonMax) {
        const spot = areaTiles(run, e, 2).find((t) => !G.enemyAt(run, t.x, t.y) && !(t.x === p.x && t.y === p.y) && cheb(t, p) >= 2 && (!run.bossFight || G.inArena(run, t.x, t.y)));
        if (spot) {
          const m = makeEnemy(run, P.summon, spot.x, spot.y);
          m.summoned = true; m.exp = Math.round(m.exp / 3);
          run.enemies.push(m);
          G.log(run, E.name + 'が' + D.ENEMIES[P.summon].name + 'を呼んだ！');
          ev.push({ t: 'summon', x: spot.x, y: spot.y });
          return true;
        }
      }
    }
    if (e.cycle % every === 0) {
      if (cheb(e, p) <= P.stomp) { startCharge(S, e, ev, areaTiles(run, e, P.stomp), P.stompMult, enraged ? 1 : 2, 'が大きく身構えた！周りを攻撃してくる！'); return true; }
      const ddx = p.x - e.x, ddy = p.y - e.y;
      if ((ddx === 0 || ddy === 0 || Math.abs(ddx) === Math.abs(ddy)) && cheb(e, p) <= P.line) {
        const tiles = lineTiles(run, e, Math.sign(ddx), Math.sign(ddy), P.line);
        if (tiles.some((t) => t.x === p.x && t.y === p.y)) { startCharge(S, e, ev, tiles, P.lineMult, enraged ? 1 : 2, 'がこちらをにらみ、力をためている！一直線に来る！'); return true; }
      }
    }
    return false;
  }

  function supportHeal(S, e, ev) {
    const run = S.run, E = D.ENEMIES[e.type];
    if ((e.cd || 0) > 0) { e.cd--; return false; }
    const hurt = run.enemies.filter((o) => o !== e && o.hp < o.maxhp * 0.7 && cheb(o, e) <= 5 && !o.boss)
      .sort((a, b) => a.hp / a.maxhp - b.hp / b.maxhp)[0];
    if (!hurt) return false;
    const n = Math.round(hurt.maxhp * E.heal);
    hurt.hp = Math.min(hurt.maxhp, hurt.hp + n);
    e.cd = 3;
    if (G.isVisible(run, e.x, e.y) || G.isVisible(run, hurt.x, hurt.y)) {
      G.log(run, E.name + 'が' + D.ENEMIES[hurt.type].name + 'を回復した！');
      ev.push({ t: 'enemyHeal', x: hurt.x, y: hurt.y, n, by: e.id, from: { x: e.x, y: e.y } });   // by・from：回復した敵（画面の技のコマ用。判定には使わない）
    }
    return true;
  }

  function steal(S, e, ev) {
    const run = S.run, E = D.ENEMIES[e.type];
    const n = Math.min(run.runGold, Math.max(10, Math.round(run.runGold * 0.15)));
    run.runGold -= n; e.stolen = (e.stolen || 0) + n;
    e.flee = true;
    G.log(run, E.name + 'に' + n + 'G盗まれた！倒せば取り返せる。');
    ev.push({ t: 'steal', x: run.player.x, y: run.player.y, n, id: e.id, from: { x: e.x, y: e.y } });   // id・from：盗んだ敵と、逃げる前の場所（画面の技のコマ用）
    // 見えない場所へ逃げる
    for (let i = 0; i < 20; i++) {
      const t = DG.randomRoomTile(run.rng, R.pick(run.rng, run.map.rooms));
      if (G.isVisible(run, t.x, t.y) || G.enemyAt(run, t.x, t.y) || G.itemAt(run, t.x, t.y)) continue;
      e.x = t.x; e.y = t.y; e.tx = e.ty = null;
      break;
    }
  }

  /* ドラゴンの炎：たけのいる向き（8方向）へ一直線に進み、壁か、最初に当たったキャラクター（敵・たけ）で止まる。貫かない。
   * 間にほかの敵がいれば、その敵に当たって止まる（後ろのたけには当たらない。敵が倒れても、その炎は先へ進まない）。
   * 吐くのは、たけが一直線上で2〜射程マスにいて、間に壁が無いとき（間に敵がいても吐く＝敵を盾にできる）。戻り値：吐いたか */
  function dragonBreath(S, e, ev) {
    const run = S.run, p = run.player, E = D.ENEMIES[e.type], K = D.STRONG.dragon;
    const ddx = p.x - e.x, ddy = p.y - e.y, dist = Math.max(Math.abs(ddx), Math.abs(ddy));
    if (!(ddx === 0 || ddy === 0 || Math.abs(ddx) === Math.abs(ddy)) || dist < 2 || dist > K.range) return false;
    const dx = Math.sign(ddx), dy = Math.sign(ddy);
    // 壁で途切れていれば吐かない（たけまで炎が届く道すじがある時だけ）
    let x = e.x, y = e.y;
    for (let i = 0; i < dist; i++) { if (!G.canStep(run.map, x, y, dx, dy)) return false; x += dx; y += dy; }
    e.dir = G.dirOf(dx, dy) || e.dir;
    // 炎を進める：最初のキャラクターで止まる
    x = e.x; y = e.y; let target = null, end = null;
    for (let i = 0; i < K.range; i++) {
      if (!G.canStep(run.map, x, y, dx, dy)) break;
      x += dx; y += dy; end = { x, y };
      if (x === p.x && y === p.y) { target = 'player'; break; }
      const o = G.enemyAt(run, x, y); if (o) { target = o; break; }
    }
    ev.push({ t: 'breath', id: e.id, from: { x: e.x, y: e.y }, to: end, hit: !!target });
    const atk = Math.round(e.atk * K.mult);
    if (target === 'player') {
      const dmg = calcDamage(run.rng, atk, G.playerDef(run));
      p.hp -= dmg;
      G.log(run, E.name + 'の炎！ {take}は' + dmg + 'のダメージ。');
      ev.push({ t: 'hit', x: p.x, y: p.y, n: dmg, target: 'player' });
      if (p.hp <= 0) die(S, E.name + 'の炎にやられた');
    } else if (target) {
      const dmg = calcDamage(run.rng, atk, target.def);
      G.log(run, E.name + 'の炎は' + D.ENEMIES[target.type].name + 'に当たって止まった！');
      damageEnemy(S, target, dmg, ev, D.ENEMIES[target.type].name + 'に' + dmg + 'のダメージ。', 'enemy');
    } else G.log(run, E.name + 'の炎は届かなかった。');
    return true;
  }
  function canShoot(run, e) {
    return G.clearLine(run, e, run.player, D.ENEMIES[e.type].range);
  }

  /* a から b へ8方向の直線上にあり、range 以内で、途中に壁・角・敵がないか */
  G.clearLine = function (run, a, b, range) {
    const ddx = b.x - a.x, ddy = b.y - a.y;
    if (!(ddx === 0 || ddy === 0 || Math.abs(ddx) === Math.abs(ddy))) return false;
    const dist = Math.max(Math.abs(ddx), Math.abs(ddy));
    if (dist < 2 || dist > range) return false;
    const dx = Math.sign(ddx), dy = Math.sign(ddy);
    let x = a.x, y = a.y;
    for (let i = 0; i < dist; i++) {
      if (!G.canStep(run.map, x, y, dx, dy)) return false;
      x += dx; y += dy;
      if (i < dist - 1 && G.enemyAt(run, x, y)) return false;
    }
    return true;
  };

  function enemyAttack(S, e, atk, ev, ranged) {
    const run = S.run, p = run.player, E = D.ENEMIES[e.type];
    const dx = p.x - e.x, dy = p.y - e.y;
    e.dir = G.dirOf(dx, dy) || e.dir;
    if (ranged) ev.push({ t: 'dart', from: { x: e.x, y: e.y }, to: { x: p.x, y: p.y } });
    else ev.push({ t: 'lunge', id: e.id, x: e.x, y: e.y });
    if (!R.chance(run.rng, D.ENEMY_HIT_RATE)) {
      G.log(run, E.name + (ranged ? 'の' + (E.shot || '矢') + 'は外れた。' : 'の攻撃をかわした。'));
      ev.push({ t: 'miss', x: p.x, y: p.y });
      return;
    }
    const dmg = calcDamage(run.rng, atk, G.playerDef(run));
    p.hp -= dmg;
    G.log(run, E.name + (ranged ? 'の' + (E.shot || '矢') + '！' : 'の攻撃！') + '{take}は' + dmg + 'のダメージ。');
    ev.push({ t: 'hit', x: p.x, y: p.y, n: dmg, target: 'player' });
    if (p.hp <= 0) { die(S, E.name + 'にやられた'); return; }
    // マドハンド：つかむ（移動できなくなる。攻撃・道具・装備はできる）。3点セットでは無効
    if (E.ai === 'grab' && !p.bound && !p.bindGuard) {
      if (G.sets(run).all3) { G.log(run, '竜の気がマドハンドの手をはねのけた！'); return; }
      p.bound = D.STRONG.madhand.turns + 1; p.boundBy = e.id;   // +1：つかんだ手番の終わりに1減るので、たけの手番で turns 回動けない
      G.log(run, E.name + 'が{take}をつかんだ！（移動できない。攻撃・道具・装備はできる。このマドハンドを倒すと解ける）');
      ev.push({ t: 'warn', msg: 'つかまれた！' });
      return;
    }
    // 毒（治ったあとしばらくはかからない＝連続しない）
    if (E.ai === 'poison' && !p.poison && !p.poisonGuard && R.chance(run.rng, D.POISON.chance)) {
      if (G.hasAcc(run, 'poison')) { G.log(run, '毒よけの指輪が毒を防いだ！'); return; }
      if (G.sets(run).all3) { G.log(run, '竜の気が毒をはねのけた！'); return; }   // 3点セット：新しい状態異常を受けない
      if (G.robeGuard(run)) { G.log(run, '大魔王のローブが毒をはねのけた！'); return; }
      p.poison = D.POISON.turns;
      G.log(run, '{take}は毒におかされた！（やくそう・どくけしそうで治る）');
      ev.push({ t: 'warn', msg: '毒になった！' });
    }
  }

  function stepTo(run, e, nx, ny) {
    if (!G.canStep(run.map, e.x, e.y, nx - e.x, ny - e.y) || blockedForEnemy(run, nx, ny) || (nx === run.player.x && ny === run.player.y)) return false;
    if (confined(run, e) && !G.inArena(run, nx, ny)) return false;   // ボスと呼ばれた敵は部屋の外へ出ない
    e.dir = G.dirOf(nx - e.x, ny - e.y) || e.dir;
    e.x = nx; e.y = ny;
    return true;
  }

  function randomStep(run, e) {
    const dirs = R.shuffle(run.rng, Object.values(DIRS).slice());
    for (const [dx, dy] of dirs) if (stepTo(run, e, e.x + dx, e.y + dy)) return true;
    return false;
  }

  const STEP8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  // BFSで目標までの最短経路の1歩目（8方向・角抜けなし。他の敵はふさがっているとみなす）
  function stepToward(run, e, tx, ty) {
    const m = run.map, W = m.w;
    const goal = ty * W + tx;
    const prev = new Int32Array(m.w * m.h).fill(-1);
    const start = e.y * W + e.x, conf = confined(run, e);
    prev[start] = start;
    const q = [start];
    let found = false;
    for (let i = 0; i < q.length && !found; i++) {
      const c = q[i], x = c % W, y = (c / W) | 0;
      for (const [dx, dy] of STEP8) {
        const nx = x + dx, ny = y + dy, k = ny * W + nx;
        if (!G.canStep(m, x, y, dx, dy) || prev[k] !== -1) continue;
        if (k !== goal && blockedForEnemy(run, nx, ny)) continue;
        if (conf && !G.inArena(run, nx, ny)) continue;
        prev[k] = c;
        if (k === goal) { found = true; break; }
        q.push(k);
      }
    }
    if (!found) { e.tx = e.ty = null; return false; }
    let c = goal;
    while (prev[c] !== start) c = prev[c];
    return stepTo(run, e, c % W, (c / W) | 0);
  }

  // ボスの行動（js/bossai.js）が使う道具箱
  function damagePlayer(S, e, dmg, ev, label, opts) {
    const run = S.run, p = run.player;
    p.hp -= dmg;
    G.log(run, label + '！ {take}は' + dmg + 'のダメージ。');
    ev.push({ t: 'hit', x: p.x, y: p.y, n: dmg, target: 'player', big: !!(opts && opts.big) });
    if (p.hp <= 0) die(S, label + 'にやられた');
  }
  // 床の危険を置く：moves＝発動までにたけが動ける回数
  function addHazard(run, x, y, kind, moves, dmg, name, cap) {
    if (!DG.passable(run.map, x, y)) return;
    if (run.hazards.some((h) => h.x === x && h.y === y)) return;
    run.hazards.push({ x, y, kind, t: moves + 1, dmg, name, cap });
  }
  const H = { startCharge, areaTiles, lineTiles, makeEnemy, stepToward, stepTo, stepAway, randomStep, moveEnemy, adjacent, cheb,
    enemyAttack, calcDamage, damagePlayer, addHazard, die, STEP8 };
  G._H = H;

  // ---------- 探索の終了 ----------
  /* HPが0になったとき。命つなぎの首飾りを装備していれば、倒れる処理（所持品を失う・村へ戻る）より先に一度だけ立ち上がる。
   * 戻り値：本当に倒れたら true。立ち上がったら false（呼び出し側はそのまま処理を続ける）。
   * 立ち上がった同じターンの残りの攻撃では倒れない（HPは1で止まる）。次のターンからは普通にダメージで倒れる（無敵は残らない）。 */
  function die(S, cause) {
    const run = S.run, p = run.player;
    if (p.reviveTurn === run.turn) { p.hp = Math.max(1, p.hp); return false; }
    const neck = G.equipped(run.bag, 'accessory');
    if (neck && G.def(neck).acc === 'revive') {
      // 竜の紋章：最大HPの50%（四捨五入）、3点セット中なら全回復。命つなぎの首飾り：全回復。どちらも品はなくなる
      // （紋章がなくなると、紋章を使うセットは装備から計算し直すので、すぐに外れる）
      const crest = neck.id === 'dragon_crest', full = !crest || G.sets(run).all3;
      run.bag.splice(run.bag.indexOf(neck), 1);
      p.hp = full ? p.maxhp : Math.max(1, Math.round(p.maxhp * D.SETS.crestRevive));
      p.hunger = Math.max(p.hunger, Math.ceil(D.PLAYER.maxHunger * 0.3));
      p.poison = 0; p.bound = 0; p.starveAcc = 0;
      p.reviveTurn = run.turn;
      p.lowWarned = false;
      run.revived = G.def(neck).name;
      G.log(run, G.def(neck).name + 'が光った！ {take}は立ち上がった！（' + G.def(neck).name + 'はなくなった）');
      return false;
    }
    run.player.hp = 0;
    run.over = true;
    // 最後の試練の間：負けても持ち物・お金・レベルは失わない（負けた時点のまま村へ。帰還と同じ扱い）
    if (run.trial) { run.result = { type: 'trialLose', cause, floor: run.floor, gold: run.runGold, trial: true }; G.log(run, '{take}は力尽きた…。'); return true; }
    run.result = { type: 'dead', cause, floor: run.floor, lostGold: run.runGold, lostItems: run.bag.filter((i) => i.id !== 'return_scroll').length };
    G.log(run, '{take}は倒れてしまった…。');
    return true;
  }

  function endRun(S, type, msg) {
    const run = S.run;
    run.over = true;
    const orb = run.bag.some((i) => i.id === 'wish_orb');
    run.result = { type, floor: run.floor, gold: run.runGold, orb, msg };
    G.log(run, msg);
  }

  G.useReturnScroll = function (S) {
    const it = S.run && S.run.bag.find((i) => i.id === 'return_scroll');
    if (!it) return { consumed: false, events: [] };
    return G.act(S, { type: 'use', uid: it.uid });
  };

  /* 探索結果を村へ反映し、run を消す。戻り値は結果の概要 */
  G.finishRun = function (S) {
    const run = S.run, V = S.village;
    if (!run || !run.over) return null;
    const res = Object.assign({}, run.result);
    res.trial = !!run.trial;   // 最後の試練の間から帰った
    /* ボスの報酬を床に残したまま終わった（持ち物がいっぱいで拾えなかった・拾う前に帰った・倒れた）：
     * 撃破は記録済みで二度と出ないので、倉庫へ届ける（倉庫がいっぱいでも届ける。村で一度だけ知らせる）。同じ品を二重には届けない */
    const left = (run.floorItems || []).filter((f) => f.item && f.item.bossReward).map((f) => f.item);
    for (const it of run.bag.concat(left)) delete it.bossReward;
    if (left.length) {
      V.storage = V.storage || [];
      for (const it of left) { V.storage.push(it); G.markBossObtained(V, it.id); }   // 拾わずに帰った報酬は倉庫に届く＝手に入れた
      run.floorItems = run.floorItems.filter((f) => !(f.item && left.includes(f.item)));
      V.rewardNotice = (V.rewardNotice || []).concat(left.map((it) => it.id));
      res.rewardToStorage = left.map((it) => it.id);
    }
    // レベルの引き継ぎ（D.KEEP_LEVEL）：生きて帰還（帰還の巻物・祠・帰還口。イベントの帰還口も）ならレベルと経験値を覚える。倒れたらレベル1に戻す（覚えたものも消す）
    if (res.type === 'dead') V.keptLevel = null;
    else if (D.KEEP_LEVEL) { V.keptLevel = { lvl: run.player.lvl, exp: run.player.exp }; res.keptLevel = run.player.lvl; }
    if (res.type === 'dead') {
      V.bag = [];
      V.defeats++;
    } else {
      // 素材は素材箱へ（倉庫・バッグの枠を使わない）
      res.materials = {};
      for (const it of run.bag) {
        if (G.def(it).type !== 'material') continue;
        V.materials[it.id] = (V.materials[it.id] || 0) + 1;
        res.materials[it.id] = (res.materials[it.id] || 0) + 1;
      }
      V.bag = run.bag.filter((i) => i.id !== 'return_scroll' && i.id !== 'wish_orb' && G.def(i).type !== 'material');
      V.funds += run.runGold;
      V.returns++;
      res.items = V.bag.length;
      // （以前の版の「願いの宝珠」によるクリアは廃止。エンディングは最終章で迎える）
    }
    applyStoryOnReturn(S, run, res);
    V.scrollTaken = false;   // 冒険を終えたので、次の冒険の帰還の巻物を1枚受け取れる
    // 貸出品が重複しないよう念のため1つずつに
    dedupeLoans(V);
    V.lastResult = res;
    S.run = null;
    return res;
  };

  /* 村へ帰ったときの章の進行（帰還でも敗北でも、撃破済みなら章を進める。過去の章はやり直さない）。
   * 支援金は rewardClaimed で1回だけ。進んだあと村で見せる会話は story.pending に残す（読み込み直しても失われない）。 */
  function applyStoryOnReturn(S, run, res) {
    const V = S.village, st = V.story, ch = G.chapterOf(run);
    if (ch === 'legacy' || run.rematch || run.trial) return;   // 再戦・最後の試練の間では章も物語も進めない
    // 版2（35階で連戦）だけ：勝たずに帰ったら、大魔王バーンは倒していない扱いに戻す。版3では30階で倒したらそのまま
    if (run.final && !G.finalV3(run) && run.final.stage !== 'won') { st.finalStage = 'none'; st.defeated.vearn = st.defeated.vearn && st.endingDone; }
    const C = D.CHAPTERS[st.chapter];
    if (!C.final && ch === st.chapter && st.defeated[C.boss] && !st.returnDone[C.boss]) {
      if (!st.rewardClaimed[C.boss]) { st.rewardClaimed[C.boss] = true; V.funds += C.reward.funds; res.rewardFunds = C.reward.funds; }
      st.returnDone[C.boss] = true;
      res.chapterClear = st.chapter;
      st.chapter++;
      st.pending = { type: 'chapterClear', chapter: res.chapterClear, funds: res.rewardFunds || 0 };
    } else if (C.final && ch === D.FINAL_CHAPTER && st.defeated.truevearn && run.final && run.final.stage === 'won') {
      if (!st.rewardClaimed.truevearn) { st.rewardClaimed.truevearn = true; V.funds += C.reward.funds; res.rewardFunds = C.reward.funds; }
      res.finalClear = true;
      res.firstEnding = !st.endingDone;
      st.returnDone.truevearn = true;
      st.finalStage = 'none';
      V.cleared = true; V.clears++;
      if (!st.endingDone) st.pending = { type: 'ending' };
      st.endingDone = true;
    }
  }

  function dedupeLoans(V) {
    for (const id of ['wood_sword', 'loan_rice']) {
      let seen = false;
      V.bag = V.bag.filter((i) => { if (i.id !== id) return true; if (seen) return false; seen = true; return true; });
    }
  }

  // ---------- 村 ----------
  G.storageSize = (V) => D.STORAGE_SIZE[V.storageLv || 1];
  // お店の品ぞろえ：村の段階＋これまでの章の「ボスに備える道具」
  G.shopStock = function (V) {
    const base = D.SHOP_STOCK[Math.min(3, V.stage)].slice();
    const ch = (V.story && V.story.chapter) || 1;
    for (let c = 1; c <= ch; c++) for (const id of (D.CHAPTERS[c].shop || [])) if (!base.includes(id)) base.push(id);
    return base;
  };

  G.buy = function (S, id) {
    const V = S.village, d = D.ITEMS[id];
    if (!G.shopStock(V).includes(id)) return { ok: false, msg: 'その品物は売っていない。' };
    if (V.funds < d.price) return { ok: false, msg: 'お金が足りません。' };
    if (V.bag.length >= D.BAG_SIZE) return { ok: false, msg: 'バッグがいっぱいです。' };
    V.funds -= d.price;
    V.bag.push(G.makeItem(S, id));
    return { ok: true, msg: d.name + 'を買った。' };
  };

  G.sell = function (S, uid) {
    const V = S.village;
    const it = V.bag.find((i) => i.uid === uid);
    if (!it) return { ok: false, msg: '見つかりません。' };
    if (!G.canSell(it)) return { ok: false, msg: G.def(it).name + 'は売れません。' };
    const price = G.sellPrice(it);
    V.bag.splice(V.bag.indexOf(it), 1);
    V.funds += price;
    return { ok: true, msg: G.itemName(it) + 'を' + price + 'Gで売った。', price };
  };

  G.deposit = function (S, uid) {
    const V = S.village;
    const it = V.bag.find((i) => i.uid === uid);
    if (!it) return { ok: false, msg: '見つかりません。' };
    if (!G.canStore(it)) return { ok: false, msg: G.def(it).name + 'は預けられません。' };
    if (V.storage.length >= G.storageSize(V)) return { ok: false, msg: '倉庫がいっぱいです。' };
    it.eq = false;
    V.bag.splice(V.bag.indexOf(it), 1);
    V.storage.push(it);
    return { ok: true, msg: G.itemName(it) + 'を預けた。' };
  };

  G.withdraw = function (S, uid) {
    const V = S.village;
    const it = V.storage.find((i) => i.uid === uid);
    if (!it) return { ok: false, msg: '見つかりません。' };
    if (V.bag.length >= D.BAG_SIZE) return { ok: false, msg: 'バッグがいっぱいです。' };
    V.storage.splice(V.storage.indexOf(it), 1);
    V.bag.push(it);
    return { ok: true, msg: G.itemName(it) + 'を取り出した。' };
  };

  G.discard = function (S, uid) {
    const V = S.village;
    const it = V.bag.find((i) => i.uid === uid);
    if (!it) return { ok: false };
    V.bag.splice(V.bag.indexOf(it), 1);
    return { ok: true, msg: G.itemName(it) + 'を手放した。' };
  };

  // ---- 施設・飾り ----
  G.facility = (id) => D.FACILITIES.find((f) => f.id === id);
  G.hasFacility = (V, id) => !!(V.built && V.built[id]);
  G.donatedCount = (V) => D.MUSEUM_ITEMS.filter((id) => (V.donated || {})[id]).length;   // 展示室の12枠のうち飾ってある数
  G.reqMet = function (V, r) {
    if (r.startsWith('floor')) return V.bestFloor >= +r.slice(5);
    if (r.startsWith('donate')) return G.donatedCount(V) >= +r.slice(6);
    if (r === 'baran') return !!(V.story && V.story.defeated && V.story.defeated.baran);   // 通常のバランを倒した
    return G.hasFacility(V, r);
  };
  /* 購入前に確認できる状態：{ built, unlocked, missing:[未達の条件], affordable, lackMats } */
  G.facilityStatus = function (S, id) {
    const V = S.village, f = G.facility(id);
    const missing = f.req.filter((r) => !G.reqMet(V, r));
    const lackMats = Object.entries(f.mats || {}).filter(([m, n]) => (V.materials[m] || 0) < n).map(([m, n]) => [m, n - (V.materials[m] || 0)]);
    return { built: G.hasFacility(V, id), unlocked: !missing.length, missing, affordable: V.funds >= f.price, lackMats };
  };
  G.buildFacility = function (S, id) {
    const V = S.village, f = G.facility(id);
    if (!f) return { ok: false, msg: '見つかりません。' };
    const st = G.facilityStatus(S, id);
    if (st.built) return { ok: false, msg: 'もう完成しています。' };
    if (!st.unlocked) return { ok: false, msg: 'まだ建てられません：' + st.missing.map((r) => D.REQ_TEXT[r]).join('、') };
    if (!st.affordable) return { ok: false, msg: '資金が足りません。（' + f.price + 'G 必要）' };
    if (st.lackMats.length) return { ok: false, msg: '素材が足りません：' + st.lackMats.map(([m, n]) => D.ITEMS[m].name + '×' + n).join('、') };
    V.funds -= f.price;
    for (const [m, n] of Object.entries(f.mats || {})) V.materials[m] -= n;
    V.built[id] = true;
    G.applyFacilities(V);
    return { ok: true, msg: f.name + 'が完成しました' };
  };
  // 建てた施設から村の各段階を決める（旧セーブの stage とも整合させる）
  G.applyFacilities = function (V) {
    V.built = V.built || {}; V.decor = V.decor || {};
    if (V.stage >= 2) V.built.storage2 = true;
    if (V.stage >= 3) V.built.smith1 = true;
    if (V.storageLv >= 3) V.built.storage3 = true;
    if (V.storageLv >= 4) V.built.storage4 = true;
    if (V.smithLv >= 2) V.built.smith2 = true;
    if (V.smithLv >= 3) V.built.smith3 = true;
    const b = V.built;
    V.stage = Math.max(V.stage || 1, b.smith1 ? 3 : b.storage2 ? 2 : 1);
    V.storageLv = b.storage4 ? 4 : b.storage3 ? 3 : b.storage2 ? 2 : 1;
    V.smithLv = b.smith3 ? 3 : b.smith2 ? 2 : b.smith1 ? 1 : 0;
    V.diner = !!b.diner; V.museum = !!b.museum;
    for (const f of D.FACILITIES) if (f.kind === 'decor') V.decor[f.id] = !!b[f.id];
  };
  // 旧API（村の発展を1段階進める）
  G.upgradeVillage = function (S) {
    const V = S.village;
    const id = !G.hasFacility(V, 'storage2') ? 'storage2' : !G.hasFacility(V, 'smith1') ? 'smith1' : null;
    if (!id) return { ok: false, msg: '村はこれ以上発展できません。' };
    return G.buildFacility(S, id);
  };
  // 次に目指せる買い物（村の画面に表示）
  /* 村の発展の一覧に出す項目：まだ完成していないものだけ。倉庫・鍛冶屋の段階式の拡張は、いちばん手前の未完成の段階だけ */
  G.unbuiltFacilities = function (V) {
    const seen = {};
    return D.FACILITIES.filter((f) => {
      if (G.hasFacility(V, f.id)) return false;
      const m = /^(storage|smith)\d$/.exec(f.id);
      if (!m) return true;
      if (seen[m[1]]) return false;
      seen[m[1]] = true; return true;
    });
  };
  G.nextGoals = function (S) {
    const V = S.village;
    const list = D.FACILITIES.filter((f) => !G.hasFacility(V, f.id)).map((f) => ({ f, st: G.facilityStatus(S, f.id) }));
    const ready = list.filter((x) => x.st.unlocked && !x.st.lackMats.length).sort((a, b) => a.f.price - b.f.price);
    const can = ready.filter((x) => x.st.affordable);
    const next = ready.find((x) => !x.st.affordable);
    return { can: can.map((x) => x.f), next: next ? next.f : null, need: next ? next.f.price - V.funds : 0 };
  };

  // ---- 鍛冶屋 ----
  // 強化の上限：設備の段階（+3/+5/+8）。設備が +8 まで届いていれば上限なし（+9からはオリハルコンを使う。2026年10月29日：勇者の剣を打つ条件は無くなった）
  G.smithMax = (V) => { const m = D.SMITH.maxPlusByLv[V.smithLv || 0]; return m >= D.SMITH.maxPlus ? Infinity : m; };
  G.smithCost = (it) => D.SMITH.cost(it.plus || 0);
  G.smithMats = (it) => D.SMITH.mats(it.plus || 0);
  G.canSmith = function (V, it) {
    const t = G.def(it).type;
    return (V.smithLv || 0) >= 1 && (t === 'weapon' || t === 'shield') && !G.def(it).loan && (it.plus || 0) < G.smithMax(V);
  };
  G.smith = function (S, uid) {
    const V = S.village;
    const it = V.bag.find((i) => i.uid === uid) || V.storage.find((i) => i.uid === uid);
    if (!it) return { ok: false, msg: '見つかりません。' };
    if (!V.smithLv) return { ok: false, msg: '鍛冶屋がまだありません。' };
    if (!G.canSmith(V, it)) return { ok: false, msg: (it.plus || 0) >= G.smithMax(V) && G.smithMax(V) < D.SMITH.maxPlus ? '今の設備ではここまで。鍛冶屋を拡張しよう。' : 'これ以上強化できません。' };
    const cost = G.smithCost(it), mats = G.smithMats(it);
    if (V.funds < cost) return { ok: false, msg: 'お金が足りません。（' + cost + 'G 必要）' };
    for (const [m, n] of Object.entries(mats)) if ((V.materials[m] || 0) < n) return { ok: false, msg: '素材が足りません：' + D.ITEMS[m].name + '×' + n };
    V.funds -= cost;
    for (const [m, n] of Object.entries(mats)) V.materials[m] -= n;
    it.plus = (it.plus || 0) + 1;
    return { ok: true, msg: G.itemName(it) + 'に強化した！' };
  };

  /* ---- オリハルコンと勇者の剣・盾（2026年10月21日） ----
   *  ティウ：30階の救援で持ち帰ったオリハルコンを、町で1回だけ渡す（V.story.oriTiw：'holding' → 'given'）
   *  コイ：オリハルコン（素材箱）を持って初めて話しかけると、上限なく鍛えられることを話す（1回だけ。V.story.koiOri）。強化そのものは鍛冶屋の画面で
   *  モッチャン（こもれびの家）：お宝（展示室）を全部集め、村の飾りを全部作ったあと、勇者の剣を渡す（昔マスターヤナイが村に残した剣。V.story.heroSword）。1回だけ
   *    以前の版でコイに打ってもらった（V.story.heroForge）なら、もう持っているので渡さない
   *  ワーン：マスターヤナイの像があり、まだ受け取っていなければ勇者の盾を渡す（V.story.heroShield）。1回だけ
   *  剣・盾はバッグに入れる（いっぱいなら倉庫。倉庫もいっぱいでも、なくさないよう倉庫へ） */
  const giveVillageItem = (S, id) => { const V = S.village, it = G.makeItem(S, id); if (V.bag.length < D.BAG_SIZE) V.bag.push(it); else V.storage.push(it); return it; };
  G.canTakeTiwOri = (V) => V.story.oriTiw === 'holding';
  G.takeTiwOri = function (S) {
    const V = S.village;
    if (!G.canTakeTiwOri(V)) return { ok: false };
    V.story.oriTiw = 'given';
    V.materials.orichalcum = (V.materials.orichalcum || 0) + D.ORICHALCUM.tiw;
    return { ok: true, n: D.ORICHALCUM.tiw };
  };
  /* ヤナイの記録（2026年11月6日、全8話）：その章のボスを倒して村へ帰った（st.chapter が進んだ）ら開く。最初は ch 0 だけ。
   * 進み具合から毎回決めるので、どの段階の古いセーブでも新しい解放表に合う（開いた数が減ることはない）。全章クリアでは全部 */
  G.clearedChapters = (V) => { const st = V.story; return st.endingDone || V.cleared ? D.FINAL_CHAPTER : Math.max(0, (st.chapter || 1) - 1); };
  G.openRecords = (V) => { const n = G.clearedChapters(V); return D.STORY.records.filter((r) => r.ch <= n); };
  G.recordsOfChapter = (ch) => D.STORY.records.filter((r) => r.ch === ch);
  G.recordRead = (V, id) => !!(V.story.recordsRead && V.story.recordsRead[id]);
  G.markRecordRead = (V, id) => { V.story.recordsRead = V.story.recordsRead || {}; V.story.recordsRead[id] = true; };
  G.unreadRecords = (V) => G.openRecords(V).filter((r) => !G.recordRead(V, r.id)).concat(V.story.letter && !G.recordRead(V, 'letter') ? [D.STORY.letter] : []);
  // ヤナイの手紙：全章クリアのあと、町でティウに話しかけると1回だけ（オリハルコンを預けているときは、そちらが先）
  G.canTakeLetter = (V) => !V.story.letter && !!V.story.endingDone && !G.canTakeTiwOri(V);
  G.takeLetter = (V) => { if (!G.canTakeLetter(V)) return false; V.story.letter = true; return true; };
  G.canKoiOri = (V) => !V.story.koiOri && (V.smithLv || 0) >= 1 && (V.materials.orichalcum || 0) >= 1;
  G.markKoiOri = (V) => { V.story.koiOri = true; };
  // 勇者の剣の条件：展示室のお宝を全部、村の飾りを全部
  G.heroSwordReady = (V) => G.donatedCount(V) >= D.MUSEUM_ITEMS.length && D.FACILITIES.filter((f) => f.kind === 'decor').every((f) => !!(V.built && V.built[f.id]));
  G.canGetHeroSword = (V) => !V.story.heroSword && !V.story.heroForge && G.heroSwordReady(V);
  G.giveHeroSword = function (S) {
    const V = S.village;
    if (!G.canGetHeroSword(V)) return { ok: false };
    V.story.heroSword = true;
    const it = giveVillageItem(S, 'hero_sword_relic');
    return { ok: true, item: it, inStorage: V.storage.includes(it) };
  };
  G.canGetHeroShield = (V) => !V.story.heroShield && !!V.diner && !!(V.decor && V.decor.yanai_statue);
  G.giveHeroShield = function (S) {
    const V = S.village;
    if (!G.canGetHeroShield(V)) return { ok: false };
    V.story.heroShield = true;
    const it = giveVillageItem(S, 'hero_shield_relic');
    return { ok: true, item: it, inStorage: V.storage.includes(it) };
  };

  // ---- 食堂 ----
  G.buyMeal = function (S, id) {
    const V = S.village, m = D.MEALS[id];
    if (!V.diner) return { ok: false, msg: '食堂がまだありません。' };
    if (!m) return { ok: false, msg: '見つかりません。' };
    if (V.meal === id) return { ok: false, msg: 'もう注文しています。' };
    if (V.funds < m.price) return { ok: false, msg: 'お金が足りません。' };
    V.funds -= m.price;
    V.meal = id; // 前の料理は上書き（重ねがけしない・払い戻しなし）
    return { ok: true, msg: m.name + 'を注文した。次の探索だけ効果がある。' };
  };

  // ---- 展示室 ----
  G.canDonate = (V, it) => !!V.museum && D.MUSEUM_ITEMS.includes(it.id) && !(V.donated || {})[it.id];
  G.donate = function (S, uid) {
    const V = S.village;
    const it = V.bag.find((i) => i.uid === uid) || V.storage.find((i) => i.uid === uid);
    if (!it) return { ok: false, msg: '見つかりません。' };
    if (!V.museum) return { ok: false, msg: '展示室がまだありません。' };
    if (!D.MUSEUM_ITEMS.includes(it.id)) return { ok: false, msg: 'これは展示できません。' };
    if (V.donated[it.id]) return { ok: false, msg: '同じお宝はもう飾ってあります。' };
    const before = G.title(V);
    (V.bag.includes(it) ? V.bag : V.storage).splice((V.bag.includes(it) ? V.bag : V.storage).indexOf(it), 1);
    V.donated[it.id] = true;
    const thanks = Math.floor(G.def(it).sell * D.MUSEUM_THANKS);
    V.funds += thanks;
    const after = G.title(V);
    return { ok: true, msg: G.def(it).name + 'を寄贈した。お礼に' + thanks + 'G。', thanks, newTitle: after !== before ? after : null };
  };
  G.title = function (V) {
    if (V.story && V.story.trialCleared) return D.TRIAL.title;   // 最後の試練の間に勝った称号が、いちばん上
    let t = null;
    for (const [n, name] of D.TITLES) if (G.donatedCount(V) >= n) t = name;
    return t;
  };

  /* 貸出品：旅人のおにぎりだけ、持っていないときに1つ借りられる（売却・預入不可なので増やせない）。
   * かしだしの木刀の貸し出しは廃止（2026年10月）。木刀という道具は残すので、すでに持っている木刀はそのまま使える。 */
  G.loanStatus = function (S) {
    const V = S.village;
    return {
      weapon: false,
      food: !V.bag.some((i) => i.id === 'loan_rice'),
    };
  };
  G.takeLoan = function (S, kind) {
    const V = S.village;
    if (kind !== 'food') return { ok: false, msg: '木刀の貸し出しは終わりました。' };
    const id = 'loan_rice';
    if (!G.loanStatus(S)[kind]) return { ok: false, msg: 'もう借りています。' };
    if (V.bag.length >= D.BAG_SIZE) return { ok: false, msg: 'バッグがいっぱいです。' };
    const it = G.makeItem(S, id);
    V.bag.push(it);
    if (kind === 'weapon' && !G.equipped(V.bag, 'weapon')) it.eq = true;
    return { ok: true, msg: D.ITEMS[id].name + 'を借りた。' };
  };

  // ---------- ティウの冒険案内（村の会話。ターン・満腹度は進まない） ----------
  /* 道具が床に出る階（実際の出現の表 D.floorFor から作る）。最終章の作り（版3）で、ボスを倒したあとの階として 1〜35階を調べる。
   * 戻り値：[[最初の階, 最後の階], ...]（続いている階はまとめる）。出る「可能性がある」だけで、その階で必ず拾えるわけではない */
  G.itemFloors = function (id) {
    const out = [];
    for (let f = 1; f <= D.LAST_FLOOR; f++) {
      const F = D.floorFor(D.FINAL_CHAPTER, f, D.LAYOUT, { vearn: true, truevearn: true });
      if (!F.items.some(([i, w]) => i === id && w > 0)) continue;
      const last = out[out.length - 1];
      if (last && last[1] === f - 1) last[1] = f; else out.push([f, f]);
    }
    return out;
  };
  /* 案内に使う、道具の入手方法と用途（実データだけ。推測で数字を足さない）。
   * 章のボスの報酬は、そのボスを倒したあとだけ教える（まだ出会っていないボスの名前を先に明かさない。公開の時期は未決定のため控えめに） */
  G.itemGuide = function (S, id) {
    const V = S.village, st = V.story || {}, d = D.ITEMS[id];
    const floors = G.itemFloors(id);
    const reach = st.endingDone ? D.LAST_FLOOR : D.bossFloorOf(st.chapter || 1);
    const bosses = [];
    for (const [c, C] of Object.entries(D.CHAPTERS)) if (C.reward.items.includes(id)) bosses.push({ ch: +c, boss: C.boss, known: !!(st.defeated && st.defeated[C.boss]) });
    // 版3：最終章の報酬（大魔王のローブ）は30階の大魔王バーン
    const uses = [];
    if (d.type === 'material') {
      for (let plus = 0; plus < D.SMITH.maxPlus; plus++) { const m = D.SMITH.mats(plus); if (m[id]) uses.push({ kind: 'smith', to: plus + 1, n: m[id] }); }
      for (const f of D.FACILITIES) if (f.mats && f.mats[id]) uses.push({ kind: 'facility', name: f.name, n: f.mats[id] });
    }
    return {
      id, name: d.name, type: d.type, floors, reach,
      enemyDrop: floors.length > 0 && D.ENEMY_DROP_RATE > 0,   // ふつうの敵は、その階の道具の表からまれに落とす
      bosses,
      shop: G.shopStock(V).includes(id),
      uses,
      sell: d.noSell ? 0 : d.sell,
      museum: (D.MUSEUM_ITEMS || []).includes(id),
    };
  };
  // 案内に出すお宝・素材（床で拾えるもの＋章の報酬。報酬だけのものは、そのボスを倒したあとだけ出す）
  G.guideItems = function (S, type) {
    return Object.keys(D.ITEMS).filter((id) => D.ITEMS[id].type === type).map((id) => G.itemGuide(S, id))
      .filter((g) => g.floors.length || g.bosses.some((b) => b.known));
  };

  // ---------- こもれびの家への寄付（商人の呼鈴） ----------
  // 街のイベントのコンプリート（D.BELL.unlock）。判定が決まるまでは寄付できない
  G.bellDonationOpen = (S) => !!(D.BELL.unlock && D.BELL.unlock(S));
  G.donateForBell = function (S) {
    const V = S.village;
    if (S.run) return { ok: false, msg: '探索中です。' };
    if (!G.bellDonationOpen(S)) return { ok: false, msg: 'まだ寄付は受け付けていない。' };
    if (V.funds < D.BELL.donation) return { ok: false, msg: '資金が足りません（あと' + (D.BELL.donation - V.funds) + 'G）。' };
    if (V.bag.length >= D.BAG_SIZE) return { ok: false, msg: 'バッグがいっぱいです。' };
    V.funds -= D.BELL.donation;
    V.bag.push(G.makeItem(S, 'merchant_bell'));
    return { ok: true, msg: '商人の呼鈴をもらった。' };
  };

  TS.Game = G;
})(globalThis.TS = globalThis.TS || {});
