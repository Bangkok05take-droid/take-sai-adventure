/* 画像素材の設定（ゲーム処理とは別）。画像を差し替えるときは、ここのパスを書きかえるか同じ名前で上書きする。
 * null や読み込めなかった画像は、コードで描いたドット絵を使う（ゲームは止まらない）。
 *
 * 人物（assets/chars/）：デザイン見本 assets/reference/ から tools/extract-art.py で作った透過PNG。
 *   キャンバスは全員 横52×縦64（1ドット＝1ピクセル）。足の裏は下から2ドット目（y=62）、左右は足元の中央が x=26。
 *   front=正面 back=背面 side=横向き（見本は左向き。右向きは左右反転して使う）。
 *   歩行の別コマは見本に無いので、1ドットの上下動で歩きを表している（不足素材：README 参照）。
 * 道具（assets/items/）：tools/extract-items.py で作った透過PNG。list=一覧用48×48、floor=床に置いた状態32×32。
 *   キーは「アイコン名:色分け」（js/data.js の icon と tint）。ここに無い道具はコードで描いたアイコン。
 * portraits / bosses：会話の顔絵・ボスの絵の差し替え先（正方形。ボスは1コマ正方形を横に2コマ）。 */
(function (TS) {
  'use strict';
  const C = 'assets/chars/', I = 'assets/items/';
  const views = (n, side) => ({ front: C + n + '_front.png', back: C + n + '_back.png', side: side ? C + n + '_side.png' : null });
  /* 縁・角の補修 v4（ZIP edge_fit_v4。assets/dungeon/<地域>_v2/e4/）：帯の位相ごとの部品。h＝下の帯の x%4、v＝左の帯（edge_left）の y%4・右の帯（edge_right）の y%2
   *  outer_floor_nw/ne（出っ張った角 32×32）・upper_left/right（左右の帯の上端 16×24）・end_vertical_left/right（左右の帯の下の終わり 16×24）・
   *  end_bottom_left/right（下の帯の終わり 24×24）・corner_bottom_left/right（部屋の左下・右下 24×24）。sw/se は下に床がある所用で、このゲームでは正面の壁が受け持つので使わない */
  const edgeFitV4 = (d, ends = true) => { const o = {}, f = (n) => { o['e4_' + n] = ['assets/dungeon/' + d + '/e4/' + n + '.png']; }, H = [0, 1, 2, 3];
    for (const h of H) { for (const v of H) { f(`outer_floor_ne_h${h}_v${v}`); f(`corner_bottom_left_h${h}_v${v}`); } for (const v of [0, 1]) { f(`outer_floor_nw_h${h}_v${v}`); f(`corner_bottom_right_h${h}_v${v}`); }
      if (ends) { f(`end_bottom_left_h${h}`); f(`end_bottom_right_h${h}`); f(`end_vertical_left_v${h}`); } f(`upper_left_v${h}`); }
    for (const v of [0, 1]) { f(`upper_right_v${v}`); if (ends) f(`end_vertical_right_v${v}`); }   // ends：v4 の帯の終わり（使っていない。v5 で置き換え）
    return o; };
  /* 帯の終わりの補修 v5（ZIP ends_fit_v5。assets/dungeon/<地域>_v2/e5/）：end_bottom_left/right_h0〜3（下の帯の終わり）と、
   * end_vertical_left_v0〜3／right_v0〜1（左右の帯の下の終わり）。縦は下に続く正面の壁の絵ごとに別の絵（__wall_arch など）。walls：壁の部品名 → 絵の名前 */
  const endsFitV5 = (d, walls) => { const o = { e5walls: walls }, f = (n) => { o['e5_' + n] = ['assets/dungeon/' + d + '/e5/' + n + '.png']; };
    for (const h of [0, 1, 2, 3]) { f(`end_bottom_left_h${h}`); f(`end_bottom_right_h${h}`); }
    for (const w of Object.values(walls)) { for (const v of [0, 1, 2, 3]) f(`end_vertical_left_v${v}__${w}`); for (const v of [0, 1]) f(`end_vertical_right_v${v}__${w}`); }
    return o; };
  /* 3マスの高さの壁の描き方（v2。js/tiles.js の artOverlayV2）の地域の部品。assets/dungeon/<d>/ に決まった名前で置く（tools/make-region-v2.py が写す）
   *  floor_0：床（4×4マス＝128×128。地域で1種類）
   *  壁（高さ96px＝3マス、幅は32の倍数。下端を床との境目に）：cfg.walls の キー.png（キーは部品名、値は素材の名前。帯の終わり v5 の絵の名前にも使う）
   *  rimE（部屋の左の壁の帯 16px＝edge_left）・rimW（右の壁の帯 16px＝edge_right）・rimN（下の壁の帯 24px＝edge_bottom）
   *  jInNE・jInNW：部屋の左下・右下の角（24×24。edge_fit の角が無いとき）
   *  e4/：edge_fit の位相ごとの角・上端（あれば。edgeFitV4）、e5/：帯の終わり（あれば。endsFitV5）
   *  cfg.seq・cfg.fill：壁の並び（左の端から seq をくり返し、入らない残りは fill の中から入る最大のもの）。cfg.extra：そのほかの部品名 */
  function regionV2(d, cfg) {
    const f = (n) => ['assets/dungeon/' + d + '/' + n + '.png'], o = { floor: f('floor_0'), seq: cfg.seq, fill: cfg.fill };
    for (const k of [...Object.keys(cfg.walls), 'rimW', 'rimE', 'rimN', 'jInNE', 'jInNW', ...(cfg.extra || [])]) o[k] = f(k);
    if (cfg.e4 !== false) Object.assign(o, edgeFitV4(d, cfg.e4ends !== false));
    if (cfg.e5 !== false) Object.assign(o, endsFitV5(d, cfg.walls));
    /* 薄い壁の専用部品（cfg.thin。<d>/thin/）：low_wall（上下とも床の壁。h=x%4。中・左端・右端・1マス）、pillar_v（左右とも床の壁。v=y%4。中・上端・下端・1マス）、
     * short_wall_1・2（幅1・2マス、高さ3マスの短い正面の壁） */
    if (cfg.thin) {
      const t = (n) => ['assets/dungeon/' + d + '/thin/' + n + '.png'];
      for (const h of [0, 1, 2, 3]) { for (const r of ['low_wall', 'low_wall_left', 'low_wall_right', 'low_wall_single']) o[`thin_${r}_h${h}`] = t(`${r}_h${h}`);
        for (const r of ['pillar_v', 'pillar_v_top', 'pillar_v_bottom', 'pillar_v_single']) o[`thin_${r}_v${h}`] = t(`${r}_v${h}`); }
      o.thin_short_1 = t('short_wall_1'); o.thin_short_2 = t('short_wall_2');
    }
    return o;
  }
  const late = (d) => { const f = (n) => ['assets/dungeon/' + d + '/' + n + '.png'];
    return { floor: f('floor_0'), top: f('top_0'), wall: f('wall_0'), narrow: f('narrow_0'), rimW: f('rimW'), rimE: f('rimE'), rimN: f('rimN'), joint: f('joint') }; };
  TS.ASSETS = {
    chars: {
      take: views('take', true), sai: views('sai', true), yanai: views('yanai', true),
      koi: views('koi'), mot: views('mot'), waan: views('waan'), tiw: views('tiw'),
      merchant: views('merchant', true),   // 謎の旅商人（見本 merchant.png。ほかの人物と背丈をそろえて約50ドット）
    },
    charBox: { w: 52, h: 64, foot: 62 },
    /* たけの歩行・攻撃のコマ（tools/make-walk.py で、見本の静止画の脚・剣・体を動かして作る）。
     * 向き：front（下）・back（上）・side（左）・right（右。剣を体の向こうに持ち、手前に盾＝持ち手は入れ替えない）。
     * コマ：（無印）待機、_w1／_w2 左足・右足、_a1 構え、_a2 振り抜き。_nw は武器なし（剣を消した絵。正面と左だけ。右と背面は剣が見えない） */
    takeFrames: (() => {
      const out = {};
      for (const v of ['front', 'back', 'side', 'right']) for (const f of ['', '_w1', '_w2', '_a1', '_a2']) out[v + f] = C + 'take_' + v + f + '.png';
      for (const v of ['front', 'side']) for (const f of ['', '_w1', '_w2', '_a1', '_a2']) out[v + '_nw' + f] = C + 'take_' + v + '_nw' + f + '.png';
      // 3点セットの飛行のポーズ（2026年11月4日、ChatGPT制作 take_flying_sprites。元は assets/reference/take-flying-v1/。色は tools/fix-take-flying-colors.py で立ち絵にそろえた）。
      //  右向きは fly_side を反転。3点セットは剣を装備しているので、武器なしの飛行の絵は使わない
      for (const v of ['front', 'back', 'side']) out['fly_' + v] = C + 'take_fly_' + v + '.png';
      return out;
    })(),
    items: {
      dir: I,
      map: {
        'sword:wood': 'sword_wood', 'sword:copper': 'sword_copper', 'sword:iron': 'sword_iron', 'sword:steel': 'sword_steel',
        'sword:jade': 'sword_jade', 'sword:crystal': 'sword_crystal', 'sword:gold': 'sword_gold', 'sword:frost': 'sword_frost',
        'sword:dragon': 'sword_dragon', 'sword:hero': 'sword_hero', 'sword:': 'sword',
        'shield:wood': 'shield_wood', 'shield:iron': 'shield_iron', 'shield:steel': 'shield_steel', 'shield:jade': 'shield_jade',
        'shield:crystal': 'shield_crystal', 'shield:gold': 'shield_gold', 'shield:dragon': 'shield_dragon', 'shield:moon': 'shield_moon',
        'shield:hero': 'shield_hero', 'shield:': 'shield',
        'staff:': 'staff', 'staff:king': 'staff_king',
        'scroll:return': 'scroll_return', 'scroll:thunder': 'scroll_thunder', 'scroll:sight': 'scroll_sight', 'scroll:sense': 'scroll_sense',
        'powder:': 'powder', 'sleepgrass:': 'sleepgrass', 'bento:': 'bento',
        'herb:': 'herb', 'herb:big': 'herb_big', 'herb:cure': 'herb_cure',
        'coin:': 'coin', 'orb:': 'orb', 'pendant:': 'pendant_amber',
        'shard:crystal': 'shard_crystal', 'shard:amber': 'shard_amber', 'shard:bronze': 'shard_bronze', 'shard:gold': 'shard_gold',
      },
      /* 追加の道具の絵（assets/items-v2/。2026年10月、18種）。キーは js/data.js の道具の内部ID、値はファイル名。
       * 一覧用は assets/items-v2/○○.png（48×48）、床用は assets/items-v2/floor/○○.png（32×32。tools/make-items-v2-floor.py で作る）。
       * ここに書いた道具は、上の map（アイコン名:色分け）よりこちらの絵を優先する。読み込めなければ今までの絵のまま。 */
      byIdDir: 'assets/items-v2/',
      byId: {
        elixir: 'elixir', banana: 'moo_ping', loan_rice: 'riceball', smoke_ball: 'smoke_ball', clear_incense: 'clear_incense',
        water_charm: 'water_charm', truth_mirror: 'truth_mirror', bolt_charm: 'bolt_charm',
        jade_elephant: 'jade_elephant', golden_lotus: 'golden_lotus', bronze_bell: 'bronze_bell', sunken_crown: 'sunken_crown',
        giant_crystal: 'giant_crystal', prism_flower: 'prism_flower', golden_elephant: 'golden_elephant', dream_crown: 'dream_crown',
        // ボスの報酬（見本 assets/reference/boss-treasures.png から tools/extract-boss-treasures.py で作る）
        croc_tear: 'croc_tear', iceflame_crystal: 'iceflame_crystal',
        // ボスの報酬の装備7種（2026年10月、ZIP take-sai-boss-equipment-v2-complete。元の素材は assets/reference/boss-equipment-v2/）。
        // 一覧・装備・報酬の画面は assets/items-boss/（icons-128、128×128）、床は assets/items-boss/floor/（icons-64）。描き直しはしていない
        croc_axe: 'assets/items-boss/crocodine-axe', iceflame_shield: 'assets/items-boss/icefire-shield',
        phantom_shield: 'assets/items-boss/phantom-shield', phantom_mask: 'assets/items-boss/phantom-mask',
        shinma_sword: 'assets/items-boss/shinma-goryuken', demon_robe: 'assets/items-boss/great-demon-robe',
        // アクセサリーの竜の紋章（2026年10月 v3）：金のペンダントに青い竜の紋章（ZIP take-sai-dragon-pendant-v3 の 128・64）。
        // 以前の青い紋章だけの絵は、お宝の竜の紋章の廃止（2026年10月）で使わなくなり、ファイルも消した（10月28日）
        dragon_crest: 'assets/items-boss/dragon-pendant',
        // ドラゴニックオーラの盾：受け取った絵を128／64に縮めたもの
        dragonic_shield: 'assets/items-boss/dragonic-aura-shield',
        // 覇者の剣・覇者の盾（2026年10月、ChatGPT制作のドット絵。原画は assets/reference/hasha-v1/、tools/make-hasha-icons.py で縮めただけ）
        hero_sword: 'assets/items-boss/hasha-sword', hero_shield: 'assets/items-boss/hasha-shield',
        // アクセサリー（assets/accessories/。値に「/」があるときはフォルダ付きのパス。床用は同じフォルダの floor/）
        poison_ring: 'assets/accessories/poison_ring', purse_charm: 'assets/accessories/money_guard',
        full_bangle: 'assets/accessories/hunger_bracelet', life_necklace: 'assets/accessories/revival_necklace',
      },
    },
    /* 床に落ちているお金（G。拾うと探索中のお金が増える通貨）。お宝「アユタヤの古金貨」（items の coin）とは別の絵。
     * 32px用と48px用。床では描く大きさに近いほうを最近傍で拡大縮小する（読み込めなければコードで描いた絵） */
    gold: { 32: 'assets/gold/gold_pickup_32.png', 48: 'assets/gold/gold_pickup_48.png' },
    /* 床に落ちているお宝（種類 treasure）の宝箱。見本 assets/reference/boss-treasures.png から tools/extract-boss-treasures.py で作る。
     * 床では1マスいっぱいに描く。持ち物・展示室では、お宝ごとの絵（items）を使う */
    chest: { 32: 'assets/chest/chest_32.png', 48: 'assets/chest/chest_48.png' },
    /* ボスの登場ムービー（2026年10月、ZIP take-sai-crocodine-movie-v1）。どのボスで流すかは data.js の D.BOSS_INTROS（ボスID → 名前）。
     * 起動時には読み込まない（ボスの階に着いたときに準備し、部屋に入ったら流す）。720×1280・約10秒・H.264＋AAC（再エンコードなし）。
     * poster：読み込み中に出す最初の1コマ */
    /* 2026年10月：クロコダイン・フレイザード・バランの登場ムービーを「名前テロップ入り完成版」に差し替え（再エンコードなし）。
     * 後半5秒に肩書きと名前のテロップが焼き込み済みなので、ゲーム側では動画の上に名前を重ねない。
     * 古い動画がキャッシュで流れないよう、ファイル名を変えた（*-intro-titled.mp4／*-titled-poster.jpg）。poster は動画の最初の1コマ */
    movies: { crocodine: { video: 'assets/movies/crocodine-intro-titled.mp4', poster: 'assets/movies/crocodine-titled-poster.jpg' },
      flazzard: { video: 'assets/movies/flazzard-intro-titled.mp4', poster: 'assets/movies/flazzard-titled-poster.jpg' },
      // 死神キルバーン（2026年10月、名前テロップ入り完成版。720×1280・10秒・H.264＋AAC。再エンコードなし）
      killvearn: { video: 'assets/movies/killvearn-intro-titled.mp4', poster: 'assets/movies/killvearn-titled-poster.jpg' },
      // ミストバーン（2026年10月、名前テロップ入り完成版。720×1280・10秒・H.264＋AAC。再エンコードなし）
      mistvearn: { video: 'assets/movies/mistvearn-intro-titled.mp4', poster: 'assets/movies/mistvearn-titled-poster.jpg' },
      // 大魔王バーン（2026年10月、名前テロップ入り完成版。720×1280・10秒・H.264＋AAC。再エンコードなし）
      vearn: { video: 'assets/movies/vearn-intro-titled.mp4', poster: 'assets/movies/vearn-titled-poster.jpg' },
      // 真大魔王バーンの覚醒（2026年10月、正式採用版。受け取った 9667.mp4 をそのまま置いた。720×1280・10秒・H.264＋AAC。再エンコードなし。
      // 名前テロップは無い）。白い異空間で老バーンとミストバーンが融合する。33階に着いた直後に流す。poster は動画の最初の1コマ
      trueVearnAwaken: { video: 'assets/movies/truevearn-awaken.mp4', poster: 'assets/movies/truevearn-awaken-poster.jpg' },
      baran: { video: 'assets/movies/baran-intro-titled.mp4', poster: 'assets/movies/baran-titled-poster.jpg' },
      // 通常のバランの撃破後ムービー（2026年10月、完成動画。ミストバーンが黒紫の霧でバランを連れ去る。720×1280・10秒・H.264＋AAC。再エンコードなし）
      baranTaken: { video: 'assets/movies/baran-taken.mp4', poster: 'assets/movies/baran-taken-poster.jpg' },
      // 大魔王バーン（版3の30階）の撃破後ムービー（2026年10月、完成動画。ミストバーンが黒紫の煙でバーンを包み、時の裂け目へ連れ去る。720×1280・10秒・H.264＋AAC。再エンコードなし）
      vearnTaken: { video: 'assets/movies/vearn-taken.mp4', poster: 'assets/movies/vearn-taken-poster.jpg' },
      // 竜魔神バランの登場（ZIP baran-images-v2 の動画をそのまま。再生を早く始められるよう情報の位置だけ前へ）。隠しダンジョン35階で、部屋に入ってバランと対面するたびに流す（D.INTRO_EVERY_TIME）
      dragonGodIntro: { video: 'assets/movies/dragon-god-baran-intro.mp4', poster: 'assets/movies/dragon-god-baran-poster.jpg' } },
    /* 村の素材（assets/village/、2026年10月「サイの店〜ヤナイ像の広場」）。寸法と足元の位置は assets/village/manifest.json。
     * 建物・小物（店・像・木・花壇・屋台・ベンチ）は、見本の細かさが村のマスより細かいので 2/3 の大きさで描く（1マス32ドット）。
     *   2/3 にすると店の幅が今までの店（4マス＋余白）とほぼ同じになる。スマホ（1ドット＝3ピクセル）ではちょうど2ピクセルずつになる。
     * 子供（64×64、足元 32,60）と猫（32×32、足元 16,28）は人物と同じ等倍（子供は大人の約7割、猫はさらに小さい）。
     * 子供の正面・右・背面は歩行のコマではなく、向きの静止画。左向きは右向きを反転する。読み込めなければ今までのコードの絵 */
    village: {
      dir: 'assets/village/', propScale: 2 / 3,
      /* 街の床（2026年10月）：128×128＝32ドットの床4×4マス分の連続した模様。1マスに縮めず、地図のドット座標（128で割った余り）で
       * そのまま写すので、模様は世界に固定（カメラが動いてもずれない）。contrast：明暗を少し弱める割合（人物・建物を引き立てる） */
      ground: { dir: 'assets/village/ground/', size: 128, textures: { sandstone: 0.72, brick: 0.72, grass: 0.8, earth: 0.8, water: 0.9 } },
      /* 村の木・川・こもれびの家（2026年10月、assets/reference/community-nature-v1/ の完成素材を tools/extract-community.py で縮めた絵）。
       * water（上の ground）：川の水面。256×256 を世界の座標で交互に反転して並べる（size の 128 ではなく絵の大きさで写す）。
       * house：「村の発展」のテントに代わる「こもれびの家」（117×96）。階段の下の端が足元。名前は TS.Village.COMMUNITY_NAME。
       * tree：ヤシに代わる白い花の広葉樹（64×56）。幹の根元が足元 */
      community: { dir: 'assets/village/community/', names: ['house', 'tree'] },
      props: { sai_shop: [112, 222], yanai_statue: [48, 158], tree: [64, 126], flowerbed: [48, 62], market_stall: [64, 126], bench: [48, 62],
        // 施設の外観 v2（2026年10月）：サイの店と同じ 224×224・同じ倍率（2/3）なので、人物に対する扉の大きさがそろう
        blacksmith: [112, 222], eatery: [112, 222], warehouse: [112, 222], exhibition: [112, 222],
        // 港 v1（2026年10月）：桟橋・小舟・岸壁・荷物・係留杭。建物と同じ倍率（桟橋の板の幅＝店の扉の幅）
        pier: [48, 222], boat: [128, 94], quay: [128, 62], supplies: [48, 62], bollard: [16, 62] },
      /* 港の絵の使い方（manifest の content_rect＝不透明な部分 [x, y, 幅, 高さ]）
       * pierCut：桟橋は川（3マス）に合わせて、くり返しの区間（綱の所 83〜178 行）を抜いて短くする
       * quayRect：岸壁は左右の透明な余白を除いた部分を横に並べる。quayTop：上面の石の高さ（その下が前面の石積み）
       * boatBob：舟だけゆっくり上下（描く位置だけ。操作の範囲は動かさない） */
      /* アユタヤの遺跡（2026年10月）：見本 assets/reference/ayutthaya-ruins-v1.png から tools/extract-ruins.py で作った、村の大きさそのままの絵。
       * gateOpen：門の開口の中心（絵の左から）。この位置を石段（x9〜10）の真ん中に置く */
      /* 村の飾り（2026年10月）：街灯・白いゾウの像・噴水・赤い橋。見本 assets/reference/village-decor-v1.png から tools/extract-decor.py で作った、
       * 村の大きさそのままの絵。lampHead：街灯の灯りの中心（足元からの高さ）。fountainSpout：噴水の吹き出し口（絵の上からの高さ）。
       * bridgeDeck：橋の床板の上端（絵の上から）。ここを岸壁の上面に重ねる。橋の長さは extract-decor.py で中ほどを抜いて、岸壁から向こう岸の草地まで。
       * bridgeRail：左右の欄干の幅（人物との前後を決めるため、この幅で横に切って重ねる） */
      decor: { dir: 'assets/village/decor/', names: ['lamp', 'elephant', 'fountain', 'bridge', 'fountain_spray'], lampHead: 47, fountainSpout: 10, bridgeDeck: 25, bridgeRail: 18,
        /* 噴水の水流（2026年10月、ZIP take-sai-fountain-endgame-v1。元の素材と描画の見本は assets/reference/fountain-endgame-v1/）。
         * fountain_spray.png：ChatGPT制作の透過の水流（1328×1173 を縦横比のまま幅256へ縮めただけ。描き直しなし）。
         * nozzle：噴水の絵（78×77）の中の吹き出し口＝頂の飾りの先。水流の下端中央をここに合わせる。
         * basin：外側の水盤の楕円 [中心x, 中心y, 横半径, 縦半径]（波紋の範囲）。basinSeed：外側の水面の1点（水面だけを選ぶ）。
         * width：水流の幅＝外側の水盤の幅（絵の幅）×0.46。alpha：不透明度 0.82（見本のまま） */
        fountainFx: { nozzle: [39, 2], basin: [39, 41, 29, 13], basinSeed: [12, 40], width: 0.46, alpha: 0.82 } },
      ruins: { dir: 'assets/village/ruins/', names: ['tower', 'gate', 'banyan_wall', 'broken_wall'], gateOpen: 82 },
      harbor: { pierCut: [83, 178], quayRect: [2, 11, 252, 51], quayTop: 25, boatBob: { amp: 1, period: 4000 } },
      /* 施設の絵の入口の中心（絵の左からのドット）。絵の足元（anchor）ではなく、この位置を「入る位置」のマスの真上に置く。
       * 食堂の入口は左寄り。鍛冶屋は開いた作業場の正面。炉の口・煙突・鍋の位置は火の光・煙・湯気に使う */
      doors: { sai_shop: 64, blacksmith: 104, eatery: 44, warehouse: 112, exhibition: 112 },
      fx: { blacksmith: { light: [108, 150, 22], smoke: [176, 22] }, eatery: { steam: [128, 150], light: [128, 160, 14] } },
      kids: { play: 'child_play', book: 'child_book', cat: 'child_cat' }, kidAnchor: [32, 60],
      cats: { ginger: 'cat_ginger', calico: 'cat_calico', black: 'cat_black' }, catAnchor: [16, 28],
      /* ティウの相棒のオオカミ（2026年10月、ChatGPT制作の完成画像。元は assets/reference/tiw-wolf-v1/wolf-original.png）。
       * tools/make-wolf.py で縮めただけ（44×38、高さはティウの約8割）。左を向いた絵。anchor：足元の中央 [x, 足の裏の高さ] */
      wolf: { name: 'wolf', anchor: [22, 37] },
    },
    portraits: { take: null, sai: null, yanai: null, villager: null },
    /* ボス（assets/bosses/）：見本 assets/reference/bosses.png から tools/extract-bosses.py で作った透過PNG。
     * キャンバス 96×96（1ドット＝1ピクセル。たけと同じ細かさ）、足の裏は y=92、足元の中央は x=48。正面の1枚だけ（横向き・背面・歩行コマは無い）。
     * キーは js/data.js の敵の sprite 名。分身（kill_clone・mist_clone）も同じ絵を使う。 */
    bosses: { croc: 'assets/bosses/croc.png', flame: 'assets/bosses/flame.png', kill: 'assets/bosses/kill.png', baran: 'assets/bosses/baran.png',
      mist: 'assets/bosses/mist.png', vearn: 'assets/bosses/vearn.png', truevearn: 'assets/bosses/truevearn.png',
      // 竜魔神バラン（ZIP baran-images-v2。tools/make-dragon-god-baran.py）：3倍の細かさで持つ（bossArtScale。画面では 96×96 の枠として描く）
      dragonbaran: 'assets/bosses/dragonbaran.png' },
    bossBox: { w: 96, h: 96, foot: 92 },
    bossArtScale: { dragonbaran: 3 },
    /* 部屋の絵（assets/rooms/。tools/make-throne-room.py で、assets/reference/throne-room-v1/ の ChatGPT 制作の素材から作る。描き直しはしない）
     *  throneBg：地下30階・大魔王バーンの玉座の間の背景（1024×1536。玉座・柱・旗・炎も描かれている。マスとの対応は js/data.js の D.THRONE_ROOM）
     *  crack：時空の亀裂（透過PNG。背景には焼きこまず、状態に応じて別に描く）
     * 読み込めなければ、今までのタイルの絵と仮の亀裂の絵で描く */
    // goldCircle：ボス撃破後の帰還口（金の魔法陣。ZIP gold_return_circle_v1 の 128px 版。元の 64・96px は assets/reference/gold_return_circle_v1/）
    // baranBg・baranThrone：通常バラン戦の部屋（941×1672）と玉座（ZIP baran_room_assets_v1。作り方は tools/make-baran-room.py、マスとの対応は D.BARAN_ROOM）
    // ヤナイの記録の挿絵（記録一。原本 PNG は assets/reference/yanai-episode01-v1/assets/。配信用に WebP にしただけで構図・色は同じ）。
    // 最初にまとめて読まず、記録を開いたときに読む（次の絵も先に読んでおく）
    records: { entrance: 'assets/records/yanai-01-entrance.webp', battle: 'assets/records/yanai-01-battle.webp',
      sealing: 'assets/records/yanai-01-sealing.webp', morning: 'assets/records/yanai-01-morning.webp' },
    rooms: { throneBg: 'assets/rooms/throne-room.webp', crack: 'assets/rooms/time-crack.png', goldCircle: 'assets/rooms/gold-circle.png',
      baranBg: 'assets/rooms/baran-room.webp', baranThrone: 'assets/rooms/baran-throne.png',
      // 竜魔神バランの部屋（隠しダンジョン35階。2026年11月17日、承認済みの1枚絵 1024×1536。assets/reference/dragonbaran-room-v1/。描き直し・切り取りはしない）
      dragonbaranBg: 'assets/rooms/dragonbaran-room.webp',
      // 村の奥の遺跡と「最後の試練の間」の扉（2026年11月28日、ZIP ayutthaya_trial_gate_assets_v2。1536×1024の1枚絵。描き直し・切り取りはしない。js/village.js の VL.GATE）
      trialGate: 'assets/village/trial-gate.webp',
      // 扉が光っていない版（2026年11月28日）：真大魔王バーンと竜魔神バランを両方倒すまで（扉が開くまで）はこちら
      trialGateOff: 'assets/village/trial-gate-closed.webp',
      // 最後の試練の間の中（2026年11月28日、1024×1536の1枚絵。描き直し・切り取りはしない。マスとの対応は D.TRIAL_ROOM）
      trialRoomBg: 'assets/rooms/trial-room.webp' },
    /* 技の演出の絵（assets/fx/）。描き直しはしない。
     *  kaiserPhoenix：大魔王バーンのカイザーフェニックス（下向きに飛ぶ火の鳥。tools/make-kaiser-phoenix.py で余白を切り、縮小）。
     *    攻撃の向きに合わせてゲームで回す。読み込めなければ今までの炎の帯の演出 */
    fx: { kaiserPhoenix: 'assets/fx/kaiser-phoenix.png',
      /* 竜魔神バランの技の演出（ZIP baran-images-v2 の3枚のシートを tools/make-dragon-god-baran.py が区画ごとに切り出す。余白は切ってある）。
       *  ドルオーラ：溜めの渦・竜の頭（右向き。2コマ。口先の高さ mouthY）・着弾の爆発。ギガブレイク：剣に落ちる雷（下の端が落ちる所）・突進の雷の筋（右向き）・斬撃の弧・衝撃。
       *  竜闘気：体を包む炎（2コマ）・始まりの輪・終わりにはじける光。大きさはマスの単位で js/fx.js が決める（当たり判定とは無関係） */
      ...Object.fromEntries(['doruora_charge', 'doruora_head_0', 'doruora_head_1', 'doruora_burst', 'giga_bolt', 'giga_streak', 'giga_slash', 'giga_impact',
        'aura_0', 'aura_1', 'aura_ring', 'aura_burst'].map((n) => ['db_' + n, 'assets/fx/dragonbaran/' + n + '.png'])) },
    dragonFxMeta: { mouthY: [0.607, 0.637] },
    /* 真大魔王バーンの技の演出のコマ（ZIP truevearn_effects_v1。tools/make-truevearn-fx.py が assets/reference/truevearn-effects-v1/ からそのまま写す）。
     * 各4コマ・256×256 透過・中心が基準（切り抜かない）。全部そろっていればコマで描き、そろわなければ js/fx.js のコードで描く仮の演出 */
    fxFrames: {
      // イオナズン（メタルキング）：6コマ（上段の左→右、下段の左→右）。tools/make-metal-king.py で 256×256 に
      iona: [0, 1, 2, 3, 4, 5].map((i) => 'assets/fx/iona/iona_' + i + '.png'),
      calamityEnd: [0, 1, 2, 3].map((i) => 'assets/fx/truevearn/calamity_end_' + i + '.png'),
      calamityWall: [0, 1, 2, 3].map((i) => 'assets/fx/truevearn/calamity_wall_' + i + '.png'),
      tenchiMato: [0, 1, 2, 3].map((i) => 'assets/fx/truevearn/tenchi_mato_' + i + '.png'),
      /* フレイザードの床の技（ZIP frey_floor_fx_v1。そのまま写しただけ）：各6コマ・64×64・接地点 (32,48)＝マスの中央。D.HAZARD_FX_V2 のときだけ使う（試写中） */
      /* 真魔剛竜剣＋ドラゴニックオーラの盾の2マス攻撃の斬撃（ZIP slash_aura_v2。そのまま写しただけ）：64×64・中心(32,32)・右向き（ゲームで向きに合わせて回す）。
       *  launch：たけの前で振り抜いた刃（3コマ）、wave：2マス目へ飛ぶ刃（3コマ）、hit：当たったマスの衝撃（4コマ） */
      slashLaunch: [0, 1, 2].map((i) => 'assets/fx/slash/launch_' + i + '.png'),
      slashWave: [0, 1, 2].map((i) => 'assets/fx/slash/wave_' + i + '.png'),
      slashHit: [0, 1, 2, 3].map((i) => 'assets/fx/slash/hit_' + i + '.png'),
      freyIce: [0, 1, 2, 3, 4, 5].map((i) => 'assets/fx/frey/ice_' + i + '.png'),
      freyFire: [0, 1, 2, 3, 4, 5].map((i) => 'assets/fx/frey/fire_' + i + '.png'),
    },
    /* 通常ダンジョンの地域の背景（ZIP dungeon_7themes_art_v1 の原画を tools/make-dungeon-art.py で切り出し・縮小）。
     * 床 floor：64×64＝2×2マス。壁 wall：64×64＝2マス幅・2マス高（下が壁の正面、上が壁の上の段）。
     * 追加（brick-extra-v1）：壁の上面 top 64×64＝2×2マス、縁 rimW・rimE 10×64（左右の縁・2マス分）、rimN 64×10（下の壁の縁）、目地の角 joint 10×10。
     * 使うかどうかは D.DUNGEON_ART（地域ごと。2026年10月21日 brick、22日 roots・ruins・ruins_deep を本番に反映。ほかの地域は今までのコードの絵） */
    dungeon: {
      /* 以前の2マスの高さの壁の絵（brick・roots・ruins・ruins_deep）は、全部 v2（下）に替わったので消した（2026年10月28日。読み込みを軽くするため）。
       * 元の原画は assets/reference/ に残っている（tools/make-dungeon-art.py などで作り直せる） */
      /* 封印の最深部（gold）・大魔王の城（demon）：ZIP dungeon_part3（tools/make-late-dungeons.py）。床・基本の壁・細い縁（3px）だけ。角は縁の端の小さな四角（joint） */
      gold: late('gold'), demon: late('demon'),
      /* レンガの回廊 v2（ZIP brick_match_v2。承認図から切り出し。tools/make-brick-v2.py）：D.DUNGEON_ART.brick = 'v2' のとき使う。
       *  床 4×4マス、正面の壁は3マスの高さ（アーチ4マス幅・旗2マス幅・細い1マス幅。旗・灯り・浅い柱は壁の絵の中）、縁、左下・右下の角 */
      /* 3マスの高さの壁の描き方（v2）の地域。部品の置き方は regionV2 の説明のとおりで、地域ごとに違うのは壁の絵の並びと、ある部品だけ */
      // レンガの回廊（ZIP brick_match_v2＋brick_repair_v3＋edge_fit_v4＋ends_fit_v5）。壁は アーチ4・旗2 のくり返し
      brick_v2: regionV2('brick_v2', { walls: { arch: 'wall_arch', banner: 'wall_banner', narrow3: 'wall_narrow' }, seq: ['arch', 'banner'], fill: ['banner', 'narrow3'],
        // 補修素材 v3（brick_repair_v3）の角：縁の太さと合わないので使わない（D.DUNGEON_V2_CORNERS）
        extra: ['outer_nw', 'outer_ne', 'outer_sw', 'outer_se', 'end_left', 'end_right', 'end_bl', 'end_br'] }),
      // 木の根の遺跡（ZIP roots_match_v1＋edge_fit_v4＋ends_fit_v5）。壁は 根4・祠3・根（右）4 のくり返し。upper_left/right は edge_fit_v4 が無いときの上端の角
      roots_v2: regionV2('roots_v2', { walls: { wallRoots: 'wall_roots', shrine: 'wall_shrine', wallRootsR: 'wall_roots_right', narrow3: 'wall_narrow' },
        seq: ['wallRoots', 'shrine', 'wallRootsR'], fill: ['shrine', 'narrow3'], extra: ['upper_left', 'upper_right'] }),
      // 地下の遺跡（ZIP ruins_match_v1。tools/region-v2/ruins.json）。壁は 浮き彫り4・彫刻3・破損3 のくり返し、残り3は彫刻、2・1は細い壁。11〜14階も同じ部品（D.DUNGEON_V2_SET）
      ruins_v2: regionV2('ruins_v2', { walls: { wallRelief: 'wall_relief', wallCarving: 'wall_carving', wallBroken: 'wall_broken', narrow3: 'wall_narrow' },
        seq: ['wallRelief', 'wallCarving', 'wallBroken'], fill: ['wallCarving', 'narrow3'], e4ends: false }),
      // 水没した古代都市（ZIP sunken_match_v1。tools/region-v2/sunken.json）。壁は 水の守護像4・波3・侵食3 のくり返し、残り3は波、2・1は細い壁。水は壁の足元の絵だけ
      sunken_v2: regionV2('sunken_v2', { walls: { wallDeity: 'wall_water_deity', wallWave: 'wall_wave', wallEroded: 'wall_eroded', narrow3: 'wall_narrow' },
        seq: ['wallDeity', 'wallWave', 'wallEroded'], fill: ['wallWave', 'narrow3'], e4ends: false, thin: false }),   // thin：ZIP sunken_thin_v1（2026年10月27日：採用を保留。プランBで薄い壁ができないため）
      // 地底の古代神殿（内部名 crystal。ZIP temple_match_v1。tools/region-v2/crystal.json）。壁は 太陽4・旗3・日輪3 のくり返し、残り3は旗、2・1は細い壁
      crystal_v2: regionV2('crystal_v2', { walls: { wallSun: 'wall_sun', wallBanner: 'wall_banner', wallSolar: 'wall_solar', narrow3: 'wall_narrow' },
        seq: ['wallSun', 'wallBanner', 'wallSolar'], fill: ['wallBanner', 'narrow3'], e4ends: false }),
      // 封印の最深部（内部名 gold。ZIP sealed_match_v1。tools/region-v2/gold.json）。壁は 鎖3・封印紋3・ルーン3 のくり返し、残り3は封印紋、2・1は細い壁。紫の光は壁の絵の中だけ
      gold_v2: regionV2('gold_v2', { walls: { wallChains: 'wall_chains', wallSeal: 'wall_seal', wallRunes: 'wall_runes', narrow3: 'wall_narrow' },
        seq: ['wallChains', 'wallSeal', 'wallRunes'], fill: ['wallSeal', 'narrow3'], e4ends: false }),
      // 大魔王の城（内部名 demon。通常・隠しダンジョンの31〜34階。ZIP castle_match_v1。tools/region-v2/demon.json）。壁は 紋章3・旗3・灯り3 のくり返し、残り3は旗、2・1は細い壁。
      //  carpet_*：赤いカーペット（32×32の9分割。床に重ねる。js/tiles.js の carpetRect が敷く部屋と場所を決める）
      demon_v2: regionV2('demon_v2', { walls: { wallCrest: 'wall_crest', wallBanner: 'wall_banner', wallLamps: 'wall_lamps', narrow3: 'wall_narrow' },
        seq: ['wallCrest', 'wallBanner', 'wallLamps'], fill: ['wallBanner', 'narrow3'], e4ends: false,
        extra: ['top', 'middle', 'bottom'].flatMap((r) => ['left', 'center', 'right'].map((c) => 'carpet_' + r + '_' + c)) }),
    },
    /* ボスの専用ポーズ（96×96・足の裏 y=92。待機の絵と同じ置き方）。truevearn.stance：天地魔闘の構え（tools/make-truevearn-fx.py が待機の絵と高さ・足元をそろえて作る） */
    // dragonbaran：竜魔神バラン（3倍の細かさ）。doruora：ドルオーラの構え、sword：ギガブレイクの溜め（剣を頭上に）、dash：突進・斬撃（128×128 の枠・足の裏 y=124。右向き）
    bossPoses: { truevearn: { stance: 'assets/bosses/truevearn-stance.png',
        side: 'assets/bosses/truevearn-side.png', back: 'assets/bosses/truevearn-back.png' },   // 変身中の向き（2026年11月28日）：横向き（左向き。右へは反転）・後ろ向き
      // dashDown・dashUp：上下への突進（正面・背面）、sweep：ギガブレイクのなぎ払い（左向き。右へは反転）。ZIP baran_giga_break_extra_poses（どれも 128×128 の枠）
      dragonbaran: { doruora: 'assets/bosses/dragonbaran-doruora.png', sword: 'assets/bosses/dragonbaran-sword.png', dash: 'assets/bosses/dragonbaran-dash.png',
        dashDown: 'assets/bosses/dragonbaran-dash-down.png', dashUp: 'assets/bosses/dragonbaran-dash-up.png', sweep: 'assets/bosses/dragonbaran-sweep.png',
        // 変身中の向き（2026年11月28日）：side＝横向き（左向き。右へは反転）、back＝後ろ向き
        side: 'assets/bosses/dragonbaran-side.png', back: 'assets/bosses/dragonbaran-back.png' } },
    /* 通常の敵（assets/enemies/）：見本の一覧画像から tools/extract-enemies.py で作る透過PNG。まだ素材が無いので空。
     * 1コマは 64×64（足の裏 y=60、足元の中央 x=32）、待機2コマなら横に並べた 128×64。キーは js/data.js の敵の sprite 名。
     * 書いた敵だけ画像に替わり、書かない敵は今までのコードで描いた絵のまま。必要な素材の一覧は docs/ENEMY_ART.md */
    enemies: {
      /* 隠しダンジョンの強敵6種（2026年10月、ChatGPT制作。assets/reference/strong-enemies-v1/ を tools/make-strong-enemies.py で
       * 余白を切って縮小。描き直しはしない）。細かい絵なので枠の3倍（192×192・足の裏 y=180・中央 x=96）で持つ（enemyArtScale）。
       * 1枚の静止画（歩きのコマは無い）。ミミックは正体を現した姿（化けている間は床の宝箱の絵） */
      dragon: 'assets/enemies/dragon.png', silverdevil: 'assets/enemies/silverdevil.png', gigantes: 'assets/enemies/gigantes.png',
      bombrock: 'assets/enemies/bombrock.png', mimic: 'assets/enemies/mimic.png', madhand: 'assets/enemies/madhand.png',
      // レア敵メタルキング（2026年11月17日、ChatGPT制作。assets/reference/metal-king-v1/ を tools/make-metal-king.py で。描き直しはしない）。約2×2マスの大きさで描く（占有は1マス）
      mking: 'assets/enemies/mking.png',
    },
    /* 通常の敵15種の絵（2026年10月、ZIP monster_sprites_v1。ChatGPT制作の生成画像を分割した素材。描き直しはしない）。
     * 1枚のシート 384×96 に 96×96 のコマが4つ：待機A・待機B・技の準備・技の発動（キーは js/data.js の敵の sprite 名。内部IDはそのまま）。
     * 元の README・manifest・個別のコマは assets/reference/monster-sprites-v1/（生成原寸の source.png は置いていない）。
     *  foot：足元の位置（どのコマも x=48・y=84）。bodyRef：大型3体の待機の本体の高さ（64px）。
     *  takeBody：たけの本体の高さ（ドット。take_front.png の不透明な範囲 y=15〜61）。大型3体の本体をこの高さに、
     *    小型12体（本体40px）はその 40/64＝0.625 倍になる（全コマ同じ倍率。武器を振り上げても体の大きさは変わらない）。
     *  kind：技のコマの種類（attack・steal 盗み・heal 回復・escape 逃走）。face：技のコマが向いている向き（R 右・L 左・null 正面）。
     *    たけが反対側にいるときは左右を反転して描く（絵は変えない）。
     *  ドラキー（bat）は最初の ZIP が途中で切れていたので、再送の ZIP（dracky_fix_v1）の絵を使う */
    enemySheets: {
      dir: 'assets/enemies/normal/', frame: 96, foot: [48, 84], bodyRef: 64, takeBody: 47,
      map: {
        frog: { file: 'slime', kind: 'attack', face: 'L', body: 40 },
        turtle: { file: 'army_crab', kind: 'attack', face: 'R', body: 40 },
        // muzzle：発動のコマで飛び道具を出す位置（コマの中のドット。右向きの絵で。反転したときは同じように反転）。ZIP projectile_frames_fix_v1 の発動のコマは矢・火の玉を描いていない
        monkey: { file: 'liliput', kind: 'attack', face: 'R', body: 40, muzzle: [62, 60] },   // 弓
        root: { file: 'stump', kind: 'attack', face: 'R', body: 40 },
        jelly: { file: 'healslime', kind: 'heal', face: null, body: 40 },
        statue: { file: 'living_statue', kind: 'attack', face: 'L', body: 64 },
        bat: { file: 'dracky', kind: 'attack', face: 'R', body: 40 },   // ドラキー：最初の ZIP では切れていたので、再送（ZIP dracky_fix_v1）の絵
        shaman: { file: 'mage', kind: 'attack', face: 'R', body: 40, muzzle: [67, 56] },   // 杖を持つ手の先（杖の先の火の玉の中心。絵の火の玉に重ねて飛ばす）
        lizard: { file: 'bubble_slime', kind: 'attack', face: 'R', body: 40 },
        thief: { file: 'dancing_jewel', kind: 'steal', face: null, body: 40 },
        golem: { file: 'golem', kind: 'attack', face: 'L', body: 64 },
        wisp: { file: 'metal_slime', kind: 'escape', face: 'R', body: 40 },
        guard: { file: 'restless_armour', kind: 'attack', face: 'L', body: 40 },
        // guard：防御のポーズ（ZIP demon_knight_guard_v1。96×96・足元48,84・本体60px＝腰を落とした姿。同じ倍率のまま。盾は右向き＝guardFace）
        darkknight: { file: 'demon_knight', kind: 'attack', face: 'L', body: 64, guard: 'demon_knight_guard', guardFace: 'R', guardBody: 60 },
        imp: { file: 'baby_satan', kind: 'attack', face: 'R', body: 40, muzzle: [64, 66] },   // 伸ばした手の先
      },
    },
    enemyBox: { w: 64, h: 64, foot: 60 },
    enemyArtScale: { dragon: 3, silverdevil: 3, gigantes: 3, bombrock: 3, mimic: 3, madhand: 3, mking: 3 },   // 枠（64×64）の何倍の細かさで持っているか
  };
})(globalThis.TS = globalThis.TS || {});
