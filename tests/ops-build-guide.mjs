// ============================================================================
// 🧱 組む: 🧭 ピースのガイド と 🔄 ほかの運営の駒の反映 (2026-11-12) の実行テスト
//   node tests/ops-build-guide.mjs
// ----------------------------------------------------------------------------
// 純ロジック blockBuildDomain.pieceGuide / pinChanges と、index.html から切り出した _obGuideHtml / _obSyncPins / _obSyncNow / _obSyncHtml を
// 通信と DOM だけスタブにして実際に走らせる。守るのは:
//   ① ガイド: 同じ人のほかの編成が「使えなくなる (被るキャラ)」「残る」「置いた」「使用済み」に分かれる / 置くとどうなるか (撃破・余り・あと) /
//      残り凸の合計 (この編成を使う vs いちばん高い組み合わせ・同じキャラは 1 回)
//   ② 差分: 置いた / 外した (外した人) / 移した / 中身が変わった。✓ で実行済みになっただけの駒は数えない
//   ③ 反映: 手が空いていれば自動で・ピースを選んでいる間と自動 OFF は知らせるだけ / 読んでいる間にこの端末が駒を書き換えたら古い読み取りを捨てる /
//      見えていなければ通信しない / 「反映する」は押した時点の DB を読み直す
// ★ テンプレートリテラルの中の未定義参照は実行しないと出ない — 画面を組み立てる関数なので実行テストが要る
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import '../js/domain/raidBlocks.js';
import '../js/domain/planChain.js';
import '../js/domain/reservations.js';
import '../js/domain/blockBuild.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const bb = globalThis.blockBuildDomain, rbd = globalThis.raidBlocksDomain, rv = globalThis.reservationsDomain;
const blocks = rbd.blocksOfSeason(null);   // A 朝 5〜9 / B 午前 / C 午後 / D 夕方 / E 夜 / F 深夜

let passed = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const between = (a, b) => {
    const i = html.indexOf(a), j = html.indexOf(b, i + a.length);
    if (i < 0 || j < 0) { console.error(`NG: 「${a}」〜「${b}」を index.html から切り出せませんでした (目印が変わった?)`); process.exit(2); }
    return html.slice(i, j);
};

// ---- 盤面の見本 ----
const W = ['fire', 'wind', 'iron', 'electric', 'water'];
const slotsOf = (idxs) => rbd.slotsOfBlocks(blocks, idxs);
const lo = (slot, dmgB, team) => ({ slot, dmgB, team });
const mkBoard = (remB = [18.2, 0, 26, 31.5, 9.4]) => ({
    season: { id: 1, current_level: 2, hard_date: '2026-12-05' },
    bosses: W.map((w, i) => ({ boss_number: i + 1, name: `ボス${i + 1}`, weakness: w, tier: 'lord', remaining_hp_raw: remB[i] * 1e9 })),
    players: [
        { id: 1, name: 'こむぎ', attackCount: 0, attacks: [], availableSlots: slotsOf([2, 3, 4]), loadoutsByAttr: {
            fire: [lo(1, 24.1, ['クラウン', 'リター', 'レッドフード', 'アリス', 'ナガ'])],
            iron: [lo(1, 29.3, ['クラウン', 'ティア', 'ナガ', 'ラピ', 'マクスウェル'])],
            electric: [lo(1, 27.0, ['ブラン', 'ノワール', 'ドロシー', 'シンデレラ', 'プリバティ'])],
            water: [lo(1, 22.5, ['リター', 'グレイブ', '紅蓮', 'モダニア', 'リバーレリオ'])],
            wind: [lo(1, 20.6, ['アニス', 'モラン', 'エイダ', 'ヘルム', 'マスト'])] } },
        { id: 2, name: 'おはぎ', attackCount: 1, attacks: [{ characters: ['ルージュ', 'マスト', 'ラピ', 'マクスウェル', 'ヘルム'], reported_at: '2026-12-05T00:10:00Z' }], availableSlots: slotsOf([2]), loadoutsByAttr: {
            iron: [lo(1, 30.0, ['ルージュ', 'マスト', 'ラピ', 'マクスウェル', 'ヘルム'])],
            fire: [lo(1, 21.4, ['リター', 'ブラン', 'ノワール', 'レッドフード', 'モダニア'])],
            water: [lo(1, 8.0, [])] } },
    ],
});
const ctxOf = (board, { placed = new Map(), pins = [], pinMap = new Map(), idx = 2, first = 2, withBoard = false } = {}) => {
    const planOf = (i, level, cur) => bb.pinsPlan(bb.blockPins(pins), blocks[i], level, cur.bosses, cur.players);
    const ov = bb.overview({ board, blocks, first, planOf, hpOf: () => 50 });
    const tray = bb.trayPieces({ board: ov[idx].startBoard, blocks, idx, bossOrder: W, placed, pins: pinMap, first });
    // withBoard = 本物の _obCtx と同じく 実際の盤面 (board) と 3 凸済みで出さなかった人 (trayDone) も渡す (🗓 きょうの 1 行・2026-12-08)
    return withBoard ? { blocks, first, ov, idx, tray, board, trayDone: bb.trayDone({ board: ov[idx].startBoard, blocks, idx }) } : { blocks, first, ov, idx, tray };
};
const piece = (ctx, key) => ctx.tray.find(p => p.key === key);

// ============================== ① 🧭 ピースのガイド (純ロジック) ==============================
test('pieceGuide: この編成を使うと、被るキャラのある編成は「使えなくなる」・無い編成は「残る」(被ったキャラの名前つき)', () => {
    const ctx = ctxOf(mkBoard());
    const g = bb.pieceGuide({ piece: piece(ctx, '1:fire:1'), ...ctx });
    const by = Object.fromEntries(g.mates.map(m => [m.attr, m]));
    assert.equal(by.iron.state, 'clash'); assert.deepEqual(by.iron.hit, ['クラウン', 'ナガ']);
    assert.equal(by.water.state, 'clash'); assert.deepEqual(by.water.hit, ['リター']);
    assert.equal(by.electric.state, 'free'); assert.deepEqual(by.electric.hit, []);
    assert.equal(by.wind.state, 'free');
    assert.equal(g.mates.length, 4, '自分自身を相手に入れている / ほかの人の編成が混ざった');
});
test('pieceGuide: 置き先 — 撃破と余り / あと ◯B / 撃破済みは理由 (bossState) / もう置いてあるピースは null', () => {
    const ctx = ctxOf(mkBoard());
    const fire = bb.pieceGuide({ piece: piece(ctx, '1:fire:1'), ...ctx }).drop;
    assert.equal(fire.ok, true); assert.equal(fire.bossNumber, 1); assert.equal(fire.kill, true);
    assert.ok(Math.abs(fire.overB - 5.9) < 1e-6 && fire.afterB === 0 && Math.abs(fire.remB - 18.2) < 1e-6);
    const elec = bb.pieceGuide({ piece: piece(ctx, '1:electric:1'), ...ctx }).drop;
    assert.equal(elec.kill, false); assert.ok(Math.abs(elec.afterB - 4.5) < 1e-6 && elec.overB === 0);
    const wind = bb.pieceGuide({ piece: piece(ctx, '1:wind:1'), ...ctx }).drop;
    assert.equal(wind.ok, false); assert.equal(wind.st.why, 'killed', '撃破済みのボスに「置ける」と言った');
    const placed = ctxOf(mkBoard(), { placed: new Map([['1:fire:1', 2]]) });
    assert.equal(bb.pieceGuide({ piece: piece(placed, '1:fire:1'), ...placed }).drop, null);
    // Lv4 (ボス 5・HP 無限)
    const b4 = mkBoard(); b4.season.current_level = 4;
    const c4 = ctxOf(b4);
    const inf = bb.pieceGuide({ piece: piece(c4, '1:water:1'), ...c4 }).drop;
    assert.equal(inf.ok, true); assert.equal(inf.infinite, true); assert.equal(inf.remB, null);
});
test('pieceGuide: 残り凸の合計 — この編成を使う場合と、いちばん高い組み合わせ (同じキャラは 1 回・残り凸の数まで)', () => {
    const ctx = ctxOf(mkBoard());
    const t = bb.pieceGuide({ piece: piece(ctx, '1:fire:1'), ...ctx }).total;
    assert.equal(t.n, 3);
    // いちばん高い = 鉄甲 29.3 + 電撃 27.0 + 水冷 22.5 = 78.8 (水冷は灼熱とだけ被る) / 灼熱を使う = 24.1 + 27.0 + 20.6 = 71.7
    assert.ok(Math.abs(t.best.sumB - 78.8) < 1e-6, `best ${t.best.sumB}`);
    assert.deepEqual(t.best.picks.map(x => x.attr).sort(), ['electric', 'iron', 'water']);
    assert.ok(Math.abs(t.withThis.sumB - 71.7) < 1e-6, `withThis ${t.withThis.sumB}`);
    assert.ok(t.withThis.picks.some(x => x.attr === 'fire'), 'この編成が入っていない');
    assert.ok(Math.abs(t.diffB + 7.1) < 1e-6);
    const best = bb.pieceGuide({ piece: piece(ctx, '1:iron:1'), ...ctx }).total;
    assert.ok(Math.abs(best.diffB) < 1e-6, 'いちばん高い組み合わせに入っている編成で差が出た');
    // 残り 1 凸なら 1 つだけ
    const b1 = mkBoard(); b1.players[0].attackCount = 2;
    const c1 = ctxOf(b1);
    const t1 = bb.pieceGuide({ piece: piece(c1, '1:fire:1'), ...c1 }).total;
    assert.equal(t1.n, 1); assert.ok(Math.abs(t1.best.sumB - 29.3) < 1e-6 && Math.abs(t1.withThis.sumB - 24.1) < 1e-6);
});
test('pieceGuide: きょう使ったキャラの編成は used・置いた編成は placed・置いた編成と被る編成は dup — 使えないピースは合計を出さない', () => {
    const ctx = ctxOf(mkBoard());
    const g = bb.pieceGuide({ piece: piece(ctx, '2:fire:1'), ...ctx });
    assert.equal(g.mates.find(m => m.attr === 'iron').state, 'used', 'きょう使ったキャラの編成を「残る」と言った');
    assert.equal(g.mates.find(m => m.attr === 'water').state, 'free', 'キャラの登録が無い編成は被りを判定しない');
    assert.equal(g.total.n, 2);
    assert.ok(Math.abs(g.total.best.sumB - 29.4) < 1e-6, '使用済みの編成を合計に入れた');
    assert.equal(bb.pieceGuide({ piece: piece(ctx, '2:iron:1'), ...ctx }).total, null);
    const placed = ctxOf(mkBoard(), { placed: new Map([['1:iron:1', 3]]) });
    const gp = bb.pieceGuide({ piece: piece(placed, '1:electric:1'), ...placed });
    assert.equal(gp.mates.find(m => m.attr === 'iron').state, 'placed'); assert.equal(gp.mates.find(m => m.attr === 'iron').placedIdx, 3);
    assert.equal(gp.mates.find(m => m.attr === 'fire').state, 'dup', '置いた編成と被ってもう使えない編成を「残る」と言った');
    assert.equal(bb.pieceGuide({ ...placed, piece: null }), null);
});
test('pieceGuide (Codex D): 残り = canDrop と同じ数え方 — このブロックにもう置いた凸を引く (1 凸置いたあとは 2 凸ぶんの合計)', () => {
    const p0 = pin(1, { block_from: blocks[2].from, block_to: blocks[2].to, boss_number: 4, expected_damage_b: 27, characters_snapshot: ['ブラン', 'ノワール', 'ドロシー', 'シンデレラ', 'プリバティ'] });
    const ctx = ctxOf(mkBoard(), { pins: [p0], placed: new Map([['1:electric:1', 2]]) });
    assert.equal(piece(ctx, '1:fire:1').remaining, 3, '前提: trayPieces の remaining はこのブロックの駒を引かない');
    const g = bb.pieceGuide({ piece: piece(ctx, '1:fire:1'), ...ctx });
    assert.equal(g.left, 2); assert.equal(g.total.n, 2, 'このブロックに置いた 1 凸を引いていない');
    assert.ok(Math.abs(g.total.best.sumB - 51.8) < 1e-6, `best ${g.total.best.sumB}`);   // 鉄甲 29.3 + 水冷 22.5 (置いた電撃は入れない)
    assert.ok(Math.abs(g.total.withThis.sumB - 44.7) < 1e-6, `withThis ${g.total.withThis.sumB}`);   // 灼熱 24.1 + 風圧 20.6
    // このブロックで 3 凸置き切ったら、置けない (合計も出さない)
    const b3 = mkBoard(); b3.players[0].attackCount = 2;
    const c3 = ctxOf(b3, { pins: [p0], placed: new Map([['1:electric:1', 2]]) });
    const g3 = bb.pieceGuide({ piece: piece(c3, '1:fire:1'), ...c3 });
    assert.equal(g3.left, 0); assert.equal(g3.total, null);
});

// ============================== ② 🔄 差分 (純ロジック) ==============================
const pin = (id, o = {}) => ({ id, status: 'pinned', time_mode: 'block', block_from: blocks[0].from, block_to: blocks[0].to, player_id: 1, boss_number: 1, loadout_slot: 1,
    expected_damage_b: 24.1, characters_snapshot: ['クラウン'], pinned_by: 'ふるり', ...o });
test('pinChanges: 置いた / 外した (外した人) / 移した / 中身が変わった — 変わっていなければ空', () => {
    const a = [pin(1), pin(2, { boss_number: 3, player_id: 2 }), pin(3, { boss_number: 4 })];
    assert.deepEqual(bb.pinChanges(a, a.map(r => ({ ...r })), blocks), []);
    const b = [pin(1, { expected_damage_b: 25 }), { ...pin(2, { boss_number: 3, player_id: 2 }), status: 'released', released_by: 'さくら' },
        pin(3, { boss_number: 4, block_from: blocks[1].from, block_to: blocks[1].to }), pin(9, { player_id: 5, boss_number: 2, pinned_by: 'さくら' })];
    const ch = bb.pinChanges(a, b, blocks);
    const by = Object.fromEntries(ch.map(c => [c.id, c]));
    assert.equal(ch.length, 4);
    assert.equal(by[1].kind, 'changed');
    assert.equal(by[2].kind, 'removed'); assert.equal(by[2].by, 'さくら', '外した人を言っていない'); assert.equal(by[2].blockIdx, 0);
    assert.equal(by[3].kind, 'moved'); assert.equal(by[3].fromBlockIdx, 0); assert.equal(by[3].blockIdx, 1);
    assert.equal(by[9].kind, 'placed'); assert.equal(by[9].by, 'さくら'); assert.equal(by[9].playerId, 5);
    // 行ごと消えた駒は、外した人が分からない
    assert.equal(bb.pinChanges([pin(1)], [], blocks)[0].by, null);
    // ブロックの駒でない行 (時刻の予約・承認待ち) は数えない
    assert.deepEqual(bb.pinChanges([], [{ ...pin(4), time_mode: 'slot' }, { ...pin(5), status: 'requested' }], blocks), []);
    // 承認済みのブロックの約束は isFixed を渡したときだけ駒
    const fixed = { ...pin(6), status: 'approved' };
    assert.equal(bb.pinChanges([], [fixed], blocks, rv.isFixed)[0].fixed, true);
    assert.deepEqual(bb.pinChanges([], [fixed], blocks), []);
});

// ============================== ①' 🧭 ガイドの描画 (index.html から切り出して実行) ==============================
const GUIDE_SRC = between('        function _obGuideKey(ctx) {', '        // 決定できるブロック: 🧮 で組んだ');
const DEAD_SRC = between('        function _obDeadText(st, blocks, pt, attr) {', '        // 「このブロックのみ」「このブロックで最後」の人の段');
const PT_ATTRS = [{ key: 'fire', name: '灼熱' }, { key: 'wind', name: '風圧' }, { key: 'iron', name: '鉄甲' }, { key: 'electric', name: '電撃' }, { key: 'water', name: '水冷' }];
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mkGuide = (_ob, el = { innerHTML: '' }) => new Function('window', '_ob', 'PT_ATTRS', 'SLOT_JP', '_bbFill', '_charIconHtml', 'escapeHtml', '_obHours', 'document',
    `${DEAD_SRC}\n${GUIDE_SRC}\nreturn { _obGuideKey, _obGuideHtml, _obBarHtml, _obDropTxt };`)(
    { blockBuildDomain: bb }, _ob, PT_ATTRS, { 1: '①', 2: '②', 3: '③' }, () => ['var(--x)', 'var(--y)'], (c, n) => `<i data-c="${esc(c)}" data-n="${n}"></i>`, esc,
    (b) => b.attackRange || b.range, { getElementById: (id) => (id === 'obGuide' ? el : null) });
test('ガイドの描画: 名前・属性・キャラのアイコン 5 つ・ダメージ / 置くとどうなるか / 出られるブロックのタイル / ほかの編成 (✕ 使えなくなる・○ 残る) / 合計の差', () => {
    const ctx = ctxOf(mkBoard());
    const G = mkGuide({ sel: '1:fire:1', view: null });
    const h = G._obGuideHtml(ctx, G._obGuideKey(ctx));
    assert.ok(h.includes('<span>こむぎ</span>') && h.includes('灼熱PT') && h.includes('24.1B'), '見出しが無い');
    assert.equal((h.match(/<div class="obg-h">[\s\S]*?<\/div>/)[0].match(/data-c=/g) || []).length, 5, '握った編成のキャラが 5 つ出ていない');
    assert.ok(h.includes('B1 ボス1: あと 18.2B → 置くと 撃破 ✓ 余り 5.9B'), `置くとどうなるかが無い: ${h.match(/obg-drop[^<]*<?[^<]*/)}`);
    const tiles = h.match(/<div class="obg-blks"[^>]*>([\s\S]*?)<\/div>/)[1];
    assert.deepEqual([...tiles.matchAll(/<span class="([^"]*)"/g)].map(m => m[1]), ['past', 'past', 'on now', 'on', 'on', ''], '出られるブロックのタイル (過ぎた・いま・出られる) が違う');
    assert.ok(h.includes('ほかに D 夕方・E 夜 でも置けます'), 'ほかに出られるブロックを言っていない');
    assert.equal((h.match(/class="obg-mk x">✕ 使えなくなる/g) || []).length, 2); assert.equal((h.match(/class="obg-mk o">○ 残る/g) || []).length, 2);
    assert.ok(h.includes('クラウン・ナガ が同じ') && h.includes('<span class="obg-face hit"><i data-c="クラウン"'), '被るキャラを名前と印で出していない');
    assert.ok(h.includes('この編成を使う: <b>71.7B</b>') && h.includes('いちばん高い組み合わせ: <b>78.8B</b>') && h.includes('差 -7.1B'), '合計の差が無い');
    assert.ok(mkGuide({ sel: '1:iron:1', view: null })._obGuideHtml(ctx, '1:iron:1').includes('差なし'), 'いちばん高い組み合わせの編成で「差なし」と言っていない');
});
test('ガイドの描画: 相手は押して選んだピース・選べないピースは押して見ているピース (同じブロックのときだけ)・どちらも無ければ案内 / このブロックのみ / 置けない理由・使用済み・置いてある (2026-11-16 ふるり「押すと詳細がでる」)', () => {
    const ctx = ctxOf(mkBoard());
    const ob = { sel: '1:fire:1', view: null };
    const G = mkGuide(ob);
    assert.equal(G._obGuideKey(ctx), '1:fire:1', '選んだピースが相手でない');
    ob.view = { key: '2:fire:1', idx: ctx.idx };
    assert.equal(G._obGuideKey(ctx), '2:fire:1', '押して見ているピース (選べないピース) が相手にならない');
    const hv = G._obGuideHtml(ctx, G._obGuideKey(ctx));
    assert.ok(hv.includes('<span>おはぎ</span>') && hv.includes('出られるブロック — このブロックのみ') && hv.includes('ほかのブロックには置けません'), '押して見ている人のガイドになっていない');
    assert.ok(hv.includes('class="obg-mk ">キャラ使用済み') && hv.includes('キャラの登録なし'), '使用済みの編成・キャラの無い編成の出し方が違う');
    ob.view = { key: '2:fire:1', idx: ctx.idx + 1 };
    assert.equal(G._obGuideKey(ctx), '1:fire:1', '別のブロックで押したピースを出した');
    ob.view = { key: '消えたピース', idx: ctx.idx };
    assert.equal(G._obGuideKey(ctx), '1:fire:1', 'もう無いピースを指したまま');
    ob.view = null; ob.sel = null;
    const he = G._obGuideHtml(ctx, G._obGuideKey(ctx));
    assert.ok(he.includes('obg-empty') && he.includes('ピースを押すと') && !he.includes('ポインタ'), '何も選んでいないときの案内が無い (or ポインタを乗せる、と案内している)');
    assert.ok(G._obGuideHtml(ctx, '1:wind:1').includes('⚠ 置けない: 風圧PT の相手 B2 ボス2 は Lv2 を もう撃破済み'), '置けない理由が盤・ピースと同じ文でない');
    assert.ok(G._obGuideHtml(ctx, '2:iron:1').includes('⚠ 使えない: この編成のキャラは、きょうもう使っています'));
    const placed = ctxOf(mkBoard(), { placed: new Map([['1:iron:1', 3]]) });
    const hp = G._obGuideHtml(placed, '1:iron:1');
    assert.ok(hp.includes('D 夕方 に置いてあります') && hp.includes('この編成を置いたので、ほかの編成は') && !hp.includes('obg-sum'), '置いてあるピースの出し方が違う');
    assert.ok(G._obGuideHtml(placed, '1:fire:1').includes('⚠ 使えない: 置いた別の編成とキャラが被ります'));
    // 過ぎたブロックは「ほかに置ける」に数えない (タイルには薄く出る)
    const bp = mkBoard(); bp.players[0].availableSlots = slotsOf([0, 2, 3]);
    const hPast = G._obGuideHtml(ctxOf(bp), '1:fire:1');
    assert.ok(hPast.includes('ほかに D 夕方 でも置けます') && !hPast.includes('A 朝・D 夕方'), '過ぎたブロックを「ほかに置ける」と言った');
    assert.ok(/<span class="on past" title="A 朝/.test(hPast), '過ぎたブロックに出られた印がタイルに無い');
    // このブロックで置ける凸を使い切った人 (Codex D: 置いた凸を引く)
    const b3 = mkBoard(); b3.players[0].attackCount = 2;
    const pinE = pin(1, { block_from: blocks[2].from, block_to: blocks[2].to, boss_number: 4, expected_damage_b: 27, characters_snapshot: ['ブラン'] });
    const h3 = G._obGuideHtml(ctxOf(b3, { pins: [pinE], placed: new Map([['1:electric:1', 2]]) }), '1:wind:1');
    assert.ok(h3.includes('⚠ このブロックで置ける凸がありません') && h3.includes('このブロックであと置ける凸 0'), '置ける凸を使い切ったと言っていない');
});
test('ガイドの描画: 🗓 押した人の「きょう」(2026-12-08 ふるり「選んだ人が何凸残っていて、どの模擬の構成を使ったかをシンプルに」) — 残り凸・凸済み (ブロック・✓ / 📥・模擬と違う 5 キャラ・ブロックの順)・置いた駒・このブロックで置ける', () => {
    const b = mkBoard();
    b.players[0].attackCount = 2;   // こむぎ: ✓ (灼熱の模擬と同じ 5 人・A 朝) + 📥 (風圧・違う 5 人・B 午前 10:30)
    b.players[0].attacks = [
        { boss_number: 2, characters: ['x1', 'x2', 'x3', 'x4', 'x5'], source: null, damage_raw: 19.5e9, reported_at: '2026-12-05T01:30:00Z' },
        { boss_number: 1, characters: ['ナガ', 'アリス', 'レッドフード', 'リター', 'クラウン'], source: 'ops_tap', damage_raw: 24.1e9, plan_key: '5-8|L2|B1|1|S1' },
    ];
    const ctx = ctxOf(b, { placed: new Map([['1:water:1', 3], ['1:iron:1', 4]]), pinMap: new Map([['1:iron:1', { blockIdx: 4, id: 7 }]]), withBoard: true });
    const G = mkGuide({ sel: '1:electric:1', view: null });
    const h = G._obGuideHtml(ctx, '1:electric:1');
    const td = (h.match(/<div class="obg-today">[\s\S]*?<\/div><\/div>/) || [''])[0];
    assert.ok(td.includes('<div class="k">残り 1 凸</div>'), `残り凸が無い / このブロックで置ける数が同じなのに添えた: ${td}`);
    // 頭は「凸済み: ブロック」(ふるり 12/8: 「使った:」だとピースの一覧に読めた)・違う顔ぶれは「模擬と違う 5 キャラ」
    const a = td.indexOf('<div class="u">凸済み: A 朝 <b>灼熱PT 編成①</b> 24.1B <span class="via">✓</span></div>'), bi = td.indexOf('<div class="u">凸済み: B 午前 <b>風圧PT</b> 19.5B <span class="via">📥</span> <span class="diff">(模擬と違う 5 キャラ)</span></div>');
    assert.ok(a >= 0 && bi > a, `凸済みの編成 (同じ顔ぶれ = 編成① / 模擬と違う 5 キャラ・✓ と 📥・ブロックの順) が違う: ${td}`);
    assert.ok(!/使った:|5 人\)/.test(h), `前の言い方 (使った: / 模擬と違う 5 人) が残っている: ${td}`);
    assert.ok(td.includes('置いた: <b>水冷PT 編成①</b> — D 夕方 (🧮) / <b>鉄甲PT 編成①</b> — E 夜 (📌)'), `置いた駒 (ブロックの順・🧮 と 📌) が違う: ${td}`);
    assert.ok(h.indexOf('class="obg-today"') > h.indexOf('class="obg-h"') && h.indexOf('class="obg-today"') < h.indexOf('obg-s-drop'), '「きょう」が見出しのすぐ下にない');
    assert.ok(!/<span class="obg-left">/.test(h), '見出しに「このブロックであと置ける凸」が残っている (「きょう」に入れた)');
    // このブロックで置ける数が残りと違う (このブロックに駒を置いた) → 添える / まだ凸していない人
    const pinE = pin(1, { block_from: blocks[2].from, block_to: blocks[2].to, boss_number: 4, expected_damage_b: 27, characters_snapshot: ['ブラン'] });
    const c2 = ctxOf(mkBoard(), { pins: [pinE], placed: new Map([['1:electric:1', 2]]), withBoard: true });
    const h2 = G._obGuideHtml(c2, '1:fire:1');
    assert.ok(h2.includes('残り 3 凸<em>このブロックで置ける 2</em>') && h2.includes('<div class="u">凸済み: なし</div>') && h2.includes('置いた: <b>電撃PT 編成①</b> — C 午後 (🧮)'), `置ける数の添え / まだ凸していない / 置いた駒: ${h2.match(/<div class="obg-today">[\s\S]*?<\/div><\/div>/)}`);
    // 名前・属性名はエスケープ (盤面の名前は運営が付ける文字)
    const bx = mkBoard(); bx.players[0].name = '<b>x'; const hx = G._obGuideHtml(ctxOf(bx, { withBoard: true }), '1:fire:1');
    assert.ok(!hx.includes('<b>x') && hx.includes('&lt;b&gt;x'), '名前をエスケープしていない');
    assert.ok(hx.includes('<div class="u">置いた: なし</div>'), '駒が無い人に「置いた: なし」と言わない');
});
const DONE_SRC = between('        function _obDoneHtml(ctx) {', '        // 置き場だけを描き直す');
test('✓ 3 凸済みの 1 行 (2026-12-08 ふるり「凸が終わった人を候補に出さない」): 置き場に出さなかった人の数 / 押すと名前 (予定で 3 凸の人に印・エスケープ) / 開け閉めは描き直しで保つ / 居なければ出さない', () => {
    const run = (ctx, open) => new Function('_ob', 'escapeHtml', `${DONE_SRC}\nreturn _obDoneHtml;`)({ doneOpen: open }, esc)(ctx);
    const h = run({ trayDone: [{ memberId: 1, name: 'こむぎ', planned: false }, { memberId: 2, name: '<i>おはぎ', planned: true }] }, false);
    assert.ok(h.includes('<summary>✓ 3 凸済みの 2 人は出していません</summary>') && h.includes('data-ob-done') && !/ open>/.test(h), `1 行が違う / 既定で開いている: ${h}`);
    assert.ok(h.includes('こむぎ・&lt;i&gt;おはぎ <small>(手前のブロックの予定で 3 凸)</small>'), `名前 / 予定の印 / エスケープ: ${h}`);
    assert.ok(/ open>/.test(run({ trayDone: [{ memberId: 1, name: 'a', planned: false }] }, true)), '開いたまま描き直せない');
    assert.equal(run({ trayDone: [] }, false), ''); assert.equal(run({}, false), '');
    // 本物の盤面の見本で: 3 凸済みの人は札が無く、1 行に名前が出る
    const b = mkBoard(); b.players[1].attackCount = 3; b.players[1].attacks = [1, 2, 3].map(() => ({ boss_number: 3, characters: ['q'] }));
    const ctx = ctxOf(b, { withBoard: true });
    assert.ok(!ctx.tray.some(p => p.memberId === 2) && ctx.trayDone.map(d => d.name).join() === 'おはぎ', '3 凸済みの人の札が残った / 1 行に名前が無い');
});

test('🧭 の帯 (_obBarHtml・2026-12-08 ふるり「詳細は下で固定に」): 名前・編成・絵・ダメージ・残り凸・置くとどうなるか (🧭 と同じ文) /「B◯ に置く」は置けるピースを選んでいるときだけ / 置いたピースに外すボタンは置かない (外すのは駒の ✕) / くわしく = 🧭 の中身 / 何も選んでいなければ案内', () => {
    const ctx = ctxOf(mkBoard(), { withBoard: true });
    const ob = { sel: '1:fire:1', view: null, more: false, busy: false };
    const G = mkGuide(ob);
    const drop = (x) => (x.match(/<div class="ob-bar-drop">([\s\S]*?)<\/div>/) || [])[1];
    let h = G._obBarHtml(ctx, G._obGuideKey(ctx));
    assert.ok(h.startsWith('<div class="ob-bar" id="obBar">') && h.includes('<b class="nm">こむぎ</b>') && h.includes('B1 灼熱PT') && h.includes('<span class="obg-dmg">24.1B</span>'), `帯の見出しが違う: ${h.slice(0, 400)}`);
    assert.equal((h.match(/<div class="ob-bar-id">[\s\S]*?<\/div>/)[0].match(/data-c=/g) || []).length, 5, 'キャラの絵が 5 つ出ていない');
    assert.match(h, /<div class="ob-bar-left">残り \d 凸/, '残り凸 (🗓 きょう と同じ数え方) が無い');
    // 置くとどうなるか は 🧭 と同じ文 (_obDropTxt が唯一)
    assert.equal(drop(h), '<span class="obg-drop ok">B1 ボス1: あと 18.2B → 置くと 撃破 ✓ 余り 5.9B</span>');
    assert.ok(G._obGuideHtml(ctx, '1:fire:1').includes(drop(h)), '帯と 🧭 で置き先の文が違う');
    // 「B◯ に置く」: 置けるピースを選んでいるときだけ・処理中は押せない
    assert.match(h, /<button type="button" class="ob-put" data-ob-put="1">B1 に置く<\/button>/, '「B1 に置く」が無い');
    ob.busy = true; assert.match(G._obBarHtml(ctx, '1:fire:1'), /data-ob-put="1" disabled>/, '処理中も置ける'); ob.busy = false;
    // くわしく: 閉じている間は中身を隠す (hidden)・開くと 🧭 の中身
    assert.ok(/<div class="ob-guide ob-pop" id="obGuidePop" hidden>/.test(h) && /data-ob-more aria-expanded="false" aria-controls="obGuidePop">くわしく/.test(h) && /data-ob-close aria-label="詳細を閉じる"/.test(h), 'くわしく / 閉じる のボタン');
    ob.more = true; h = G._obBarHtml(ctx, '1:fire:1');
    assert.ok(/<div class="ob-guide ob-pop" id="obGuidePop"><div class="obg-h">/.test(h) && /aria-expanded="true"/.test(h) && h.includes('この編成を使うと、ほかの編成は') && h.includes('出られるブロック'), 'くわしく を開いても 🧭 の中身が出ない');
    ob.more = false;
    // 盤面が無い (実行テストの ctx) でも落ちない: 残りは「このブロックであと置ける凸」
    assert.match(G._obBarHtml(ctxOf(mkBoard()), '1:fire:1'), /<div class="ob-bar-left">このブロックであと置ける凸 \d<\/div>/);
    // 選べないピース (押して見ているだけ): 置くボタンは出さず、理由を言う
    ob.sel = null; ob.view = { key: '1:wind:1', idx: ctx.idx };
    h = G._obBarHtml(ctx, G._obGuideKey(ctx));
    assert.ok(!h.includes('data-ob-put') && drop(h).includes('⚠ 置けない: 風圧PT の相手 B2 ボス2 は Lv2 を もう撃破済み'), '置けないピースに「置く」が出る / 理由が無い');
    assert.ok(drop(G._obBarHtml(ctxOf(mkBoard()), '2:iron:1')).includes('⚠ 使えない: この編成のキャラは、きょうもう使っています'));
    // 選んでいたピースが置けなくなった (選んだあとで相手のボスが倒れた など) → 置くボタンを出さない
    ob.view = null; ob.sel = '1:wind:1';
    assert.ok(!G._obBarHtml(ctx, G._obGuideKey(ctx)).includes('data-ob-put'), '置けなくなったピースに「置く」が出る');
    // 置いてあるピース: 置くボタンも外すボタンも無い (外すのは盤の駒の ✕ の 1 つ)
    const placed = ctxOf(mkBoard(), { placed: new Map([['1:iron:1', 3]]), withBoard: true });
    ob.sel = null; ob.view = { key: '1:iron:1', idx: placed.idx };
    h = G._obBarHtml(placed, G._obGuideKey(placed));
    assert.ok(drop(h).includes('D 夕方 に置いてあります') && !h.includes('data-ob-put') && !/data-ob-unpin|data-ob-drop/.test(h), '置いてあるピースの帯に 置く / 外す のボタンがある');
    // 何も選んでいない: 案内だけ (くわしく の箱も無い)
    ob.view = null;
    const he = G._obBarHtml(ctx, G._obGuideKey(ctx));
    assert.ok(he.startsWith('<div class="ob-bar empty" id="obBar">') && he.includes('ピースを押すと') && !he.includes('obGuidePop') && !he.includes('ポインタ'), '何も選んでいないときの帯');
    // 名前は HTML にしない
    const bx = mkBoard(); bx.players[0].name = '<b>x';
    assert.ok(G._obBarHtml(ctxOf(bx, { withBoard: true }), '1:fire:1').includes('<b class="nm">&lt;b&gt;x</b>'), '名前をエスケープしていない');
});

// ============================== ③ 🔄 反映 (index.html から切り出して実行) ==============================
const SYNC_SRC = between("        const _OB_SYNC_AUTO_KEY = 'shirisuko_ob_sync_auto_v1';", '        // ✅ 決定 (シンプル化 S4): 最新の決定の行を読む');
const FP_SRC = between('        const _obFpRows = (rows) =>', '        const _obPinsFp = ');
function mkSync({ pins, sel = null, visible = true, auto = true, opsMode = true, plans = new Map() } = {}) {
    const log = [];
    const store = new Map(auto ? [] : [['shirisuko_ob_sync_auto_v1', '0']]);
    const _ob = { pins, pinsErr: null, pinsSeason: 1, epoch: 1, busy: false, sel, plans, blocks, syncPending: null, syncNote: null, flash: null, syncing: false };
    const el = { innerHTML: '' };
    const gate = { next: null, hold: null };   // next = 次に返す行 / hold = 止めておく約束
    const W2 = { reservationsDomain: rv, blockBuildDomain: bb, raidBlocksDomain: rbd,
        supabaseLoadReservations: async () => { log.push('load'); if (gate.hold) await gate.hold; if (gate.next instanceof Error) throw gate.next; return gate.next; } };
    const board = mkBoard();
    const api = new Function('window', '_ob', 'localStorage', 'opsStore', 'document', 'renderOpsBuild', 'showNotification', 'PT_ATTRS', 'SLOT_JP', 'escapeHtml', '_obTimeOf', '_opsModeOf', 'setTimeout', 'clearTimeout',
        `const _obSame = (epoch, sid) => _ob.epoch === epoch && _ob.pinsSeason === sid;\n${FP_SRC}\n${SYNC_SRC.replace(/!_opsMode/g, '!_opsModeOf()')}\nreturn { _obSyncPins, _obSyncNow, _obSyncApply, _obSyncHtml, _obSyncAutoHtml, _obSetSyncAuto, _obSyncDismiss, _obSyncAuto, _obRawSig };`)(
        W2, _ob, { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
        { get: () => board }, { getElementById: (id) => (id === 'opsBuild' ? { offsetParent: visible ? {} : null } : (id === 'obSync' ? el : null)) },
        () => log.push('render'), (m) => log.push('note:' + m), PT_ATTRS, { 1: '①', 2: '②', 3: '③' }, esc, () => '12/5 08:45', () => opsMode, () => 0, () => {});
    return { _ob, log, el, gate, api, store };
}
const base = () => [pin(1), pin(2, { boss_number: 3, player_id: 2 })];
const other = () => [pin(1), { ...pin(2, { boss_number: 3, player_id: 2 }), status: 'released', released_by: 'さくら' }, pin(9, { player_id: 2, boss_number: 3, expected_damage_b: 30, pinned_by: 'さくら' })];

test('反映: 変わっていなければ何もしない (駒の一覧を差し替えない・描き直さない)', async () => {
    const s = mkSync({ pins: base() }); const before = s._ob.pins;
    s.gate.next = base();
    await s.api._obSyncPins();
    assert.equal(s._ob.pins, before); assert.deepEqual(s.log, ['load']);
});
test('反映: 手が空いていれば自動で反映 — 駒を差し替え・だれが何をしたかの知らせ・置かれた駒を光らせる・描き直す', async () => {
    const s = mkSync({ pins: base() });
    s.gate.next = other();
    await s.api._obSyncPins();
    assert.equal(s._ob.pins, s.gate.next, '駒を差し替えていない');
    assert.deepEqual(s.log, ['load', 'render']);
    assert.equal(s._ob.syncNote.changes.length, 2); assert.deepEqual([...s._ob.flash], [9], '置かれた駒だけを光らせる (外れた駒は無い)');
    const h = s.api._obSyncHtml();
    assert.ok(h.includes('ob-sync done') && h.includes('✓ ほかの運営の変更 2 件を反映しました'), '反映の知らせが無い');
    assert.ok(h.includes('<li>さくら が A 朝 · B3 に おはぎ 鉄甲 30.0B を置いた</li>') && h.includes('<li>さくら が A 朝 · B3 の おはぎ 鉄甲 24.1B を外した</li>'), `だれが・何を が違う: ${h}`);
    s.api._obSyncDismiss();
    // 2026-12-08: 知らせが無ければ盤の上には何も出さない (スイッチは ℹ そのほか の中 = _obSyncAutoHtml)
    assert.equal(s.el.innerHTML, '', '閉じたあとに知らせが残った');
    assert.ok(/<label class="ob-sync-auto hit40"[^>]*><input type="checkbox" onchange="_obSetSyncAuto\(this\.checked\)" checked>ほかの運営の駒を自動で反映する<\/label>/.test(s.api._obSyncAutoHtml()), '自動で反映のスイッチ (ℹ そのほか の中に出す) が無い');
    assert.ok(mkSync({ pins: base(), auto: false }).api._obSyncAutoHtml().includes('onchange="_obSetSyncAuto(this.checked)">'), '自動 OFF なのにスイッチが入っている');
});
test('反映: ピースを選んでいる間は知らせるだけ (駒は差し替えない・盤は描き直さない) → 手が空いたら次の見回りで自動 / 相手が元に戻したら知らせを消す', async () => {
    const s = mkSync({ pins: base(), sel: '1:fire:1', plans: new Map([[0, { fromDecided: null }]]) }); const before = s._ob.pins;
    s.gate.next = other();
    await s.api._obSyncPins();
    assert.equal(s._ob.pins, before, '選んでいる最中に駒を差し替えた'); assert.deepEqual(s.log, ['load'], '選んでいる最中に盤を描き直した');
    assert.ok(s.el.innerHTML.includes('ob-sync pend') && s.el.innerHTML.includes('🔄 ほかの運営の変更が 2 件あります') && s.el.innerHTML.includes('onclick="_obSyncNow()"'), '知らせのバーが無い');
    assert.ok(s.el.innerHTML.includes('この端末で 🧮 した結果のうち'), '🧮 した結果が組み直しになり得ると言っていない');
    s.gate.next = base();
    await s.api._obSyncPins();
    assert.equal(s._ob.syncPending, null); assert.equal(s.el.innerHTML, '', '元に戻ったのに知らせが残った');
    s.gate.next = other(); s._ob.sel = null;
    await s.api._obSyncPins();
    assert.equal(s._ob.pins, s.gate.next); assert.equal(s._ob.syncPending, null);
});
test('反映: 自動 OFF は知らせるだけ — 「反映する」は押した時点の DB を読み直して合わせる・握っていたピースは外す / ON に戻すと待っていた分を反映', async () => {
    const s = mkSync({ pins: base(), auto: false });
    s.gate.next = other();
    await s.api._obSyncPins();
    assert.ok(s._ob.syncPending && s._ob.pins !== s.gate.next, '自動 OFF なのに反映した');
    const later = [...other(), pin(10, { player_id: 1, boss_number: 4, pinned_by: 'さくら' })];
    s.gate.next = later; s._ob.sel = '1:fire:1';
    await s.api._obSyncNow();
    assert.equal(s._ob.pins, later, '知らせたときの古い行で合わせた'); assert.equal(s._ob.sel, null); assert.equal(s._ob.syncNote.changes.length, 3);
    assert.equal(s.log.filter(x => x === 'render').length, 1);
    const t = mkSync({ pins: base(), auto: false });
    t.gate.next = other();
    await t.api._obSyncPins();
    const fresh = [...other(), pin(11, { player_id: 1, boss_number: 5, pinned_by: 'さくら' })];
    t.gate.next = fresh;   // 知らせたあとに DB がまた変わった
    t.api._obSetSyncAuto(true);
    await new Promise(r => setTimeout(r, 0));
    assert.equal(t.store.has('shirisuko_ob_sync_auto_v1'), false); assert.equal(t._ob.pins, fresh, 'ON に戻したとき、知らせたときの古い行を当てた (押した時点の DB を読み直していない)');
    t.api._obSetSyncAuto(false);
    assert.equal(t.store.get('shirisuko_ob_sync_auto_v1'), '0'); assert.equal(t.api._obSyncAuto(), false);
});
test('反映 (Codex A): 知らせたあとにこの端末が駒を置いたら、知らせは捨てる — 自動を ON に戻しても自分の駒は消えない', async () => {
    const s = mkSync({ pins: base(), auto: false });
    s.gate.next = other();
    await s.api._obSyncPins();
    assert.ok(s._ob.syncPending, '知らせていない');
    const mine = [...other(), pin(60, { player_id: 1, boss_number: 2, pinned_by: 'ふるり' })];   // 自分で置いた (置く処理が読み直した行 = 相手の変更も入っている)
    s._ob.pins = mine; s.gate.next = mine.map(r => ({ ...r }));
    assert.equal(s.api._obSyncHtml(), '', 'この端末が駒を書き換えたのに、古い知らせが残った');
    assert.equal(s._ob.syncPending, null);
    s.api._obSetSyncAuto(true);
    await new Promise(r => setTimeout(r, 0));
    assert.ok(s._ob.pins.some(r => r.id === 60), '自分で置いた駒が消えた');
});
test('反映 (Codex B): 「反映する」の通信待ちの間に別のピースを選んだら、何も変えない (選択を取り消さない・駒を差し替えない)', async () => {
    const s = mkSync({ pins: base(), sel: '1:fire:1' }); const before = s._ob.pins;
    s.gate.next = other();
    await s.api._obSyncPins();
    let open; s.gate.hold = new Promise(r => { open = r; });
    const p = s.api._obSyncNow();
    await Promise.resolve();
    s._ob.sel = '2:iron:1'; s._ob.selSeq = (s._ob.selSeq || 0) + 1;   // 待っている間に選んだ / ドラッグを始めた (_obSelect・dragstart が回数を進める)
    open(); await p;
    assert.equal(s._ob.sel, '2:iron:1', '待っている間の選択を取り消した'); assert.equal(s._ob.pins, before, '選んでいる最中に駒を差し替えた');
    assert.ok(!s.log.includes('render'), '選んでいる最中に盤を描き直した'); assert.equal(s._ob.syncing, false);
});
test('反映 (Codex 2 回目): 待っている間に同じピースを選び直しても (A → 解除 → A) 取り消さない — 値でなく押した回数で見る / 押していなければ反映して握ったピースを外す', async () => {
    const s = mkSync({ pins: base(), sel: '1:fire:1' }); const before = s._ob.pins;
    s.gate.next = other();
    let open; s.gate.hold = new Promise(r => { open = r; });
    const p = s.api._obSyncNow();
    await Promise.resolve();
    s._ob.selSeq = (s._ob.selSeq || 0) + 2;   // 解除 → 選び直し (sel の値は同じ)
    open(); await p;
    assert.equal(s._ob.sel, '1:fire:1', '選び直したピースを外した'); assert.equal(s._ob.pins, before);
    const t = mkSync({ pins: base(), sel: '1:fire:1' });
    t.gate.next = other();
    await t.api._obSyncNow();
    assert.equal(t._ob.sel, null); assert.equal(t._ob.pins, t.gate.next, '押していないのに反映しなかった');
    const sel = between('        function _obSelect(key) {', '            const snap = opsStore.get(); const ctx = snap ? _obCtx(snap) : null;');
    assert.ok(/_ob\.selSeq = \(_ob\.selSeq \|\| 0\) \+ 1;/.test(sel), 'ピースを押した回数を進めていない');
    assert.ok(/host\.addEventListener\('dragstart', \(e\) => \{ if \(_ob\.busy\) \{ e\.preventDefault\(\); return; \} const pc = e\.target\.closest\('\[data-ob-piece\]'\); if \(!pc\) return; _ob\.selSeq = \(_ob\.selSeq \|\| 0\) \+ 1; _ob\.sel = pc\.dataset\.obPiece;/.test(html), 'ドラッグの始まりで回数を進めていない');
});
test('反映: 読んでいる間にこの端末が駒を書き換えた / 処理中になった / シーズンが変わった → 古い読み取りを捨てる (自分で置いた駒が消えない)', async () => {
    for (const mutate of [(o) => { o.pins = [...o.pins, pin(50)]; }, (o) => { o.busy = true; }, (o) => { o.epoch++; }]) {
        const s = mkSync({ pins: base() });
        let open; s.gate.hold = new Promise(r => { open = r; }); s.gate.next = other();
        const p = s.api._obSyncPins();
        await Promise.resolve();
        mutate(s._ob);
        const mine = s._ob.pins;
        open(); await p;
        assert.equal(s._ob.pins, mine, '古い読み取りで駒を上書きした'); assert.equal(s._ob.syncPending, null); assert.equal(s._ob.syncNote, null);
        assert.ok(!s.log.includes('render'));
    }
});
test('反映: 見えていない・運営モードでない・処理中・駒を読めていない・読み取りの最中 は通信しない / 読めなかったら何も変えない', async () => {
    for (const o of [{ visible: false }, { opsMode: false }]) { const s = mkSync({ pins: base(), ...o }); s.gate.next = other(); await s.api._obSyncPins(); assert.deepEqual(s.log, [], JSON.stringify(o)); }
    for (const set of [(o) => { o.busy = true; }, (o) => { o.pins = null; }, (o) => { o.pinsErr = '読めない'; }, (o) => { o.syncing = true; }, (o) => { o.pinsSeason = 2; }]) {
        const s = mkSync({ pins: base() }); set(s._ob); s.gate.next = other(); await s.api._obSyncPins(); assert.deepEqual(s.log, []);
    }
    const s = mkSync({ pins: base() }); const before = s._ob.pins;
    s.gate.next = new Error('通信');
    await s.api._obSyncPins();
    assert.equal(s._ob.pins, before); assert.equal(s._ob.syncing, false, '失敗のあと読み取り中のまま固まった');
    s.gate.next = null;
    await s.api._obSyncNow();
    assert.equal(s._ob.pins, before); assert.ok(s.log.some(x => x.startsWith('note:⚠️')), '「反映する」が読めなかったことを言わない');
});
test('反映: ✓ で実行済みになっただけ (駒の出入りなし) は言わずに合わせる — 選んでいる間は待つ', async () => {
    const done = () => [pin(1), { ...pin(2, { boss_number: 3, player_id: 2 }), status: 'released', release_reason: 'fulfilled' }];
    const s = mkSync({ pins: base() });
    s.gate.next = done();
    await s.api._obSyncPins();
    assert.equal(s._ob.pins, s.gate.next); assert.equal(s._ob.syncNote, null, '✓ を「外した」と知らせた'); assert.deepEqual(s.log, ['load', 'render']);
    const t = mkSync({ pins: base(), sel: '1:fire:1' }); const before = t._ob.pins;
    t.gate.next = done();
    await t.api._obSyncPins();
    assert.equal(t._ob.pins, before); assert.equal(t._ob.syncPending, null); assert.deepEqual(t.log, ['load']);
});

// ============================== ①'' ピースを押した (_obPress を index.html から切り出して実行) ==============================
test('★ 実行: ピースを押す — 選べたら選んだピースが相手 / 選べないピースも詳細を出す・もう一度押すと閉じる / 駒を外している最中・もう無いピースは出さない', () => {
    const src = between('        function _obPress(key) {', '        function _obSelect(key) {');
    const mk = ({ sel = null, view = null, idx = 2, tray = ['a', 'b', 'c'], onSelect = () => {} } = {}) => {
        const ob = { sel, view, busy: false }; const log = { renders: 0, viewAtSelect: 'unset' };
        const press = new Function('_ob', '_obSelect', 'opsStore', '_obCtx', 'renderOpsBuild', src + '\nreturn _obPress;')(
            ob, (key) => { log.viewAtSelect = ob.view; onSelect(ob, key, log); }, { get: () => ({}) }, () => ({ idx, tray: tray.map(key => ({ key })) }), () => { log.renders++; log.viewAtRender = ob.view; });
        return { ob, log, press };
    };
    // 選べた: ガイドの相手は選んだピース (見ているだけのピースは、_obSelect が描き直す前に下ろしてある)
    let t = mk({ view: { key: 'c', idx: 2 }, onSelect: (ob, key, log) => { ob.sel = key; log.renders++; log.viewAtRender = ob.view; } });
    t.press('a');
    assert.equal(t.ob.sel, 'a'); assert.equal(t.ob.view, null, '選んだのに、前に見ていたピースがガイドに残る');
    assert.equal(t.log.viewAtSelect, null, '_obSelect の描き直しより前に下ろしていない (古い相手が 1 回出る)'); assert.equal(t.log.renders, 1, '選んだだけで 2 回描いた');
    // 選ぶのをやめた (同じピースをもう一度): 何も出さない
    t = mk({ sel: 'a', onSelect: (ob) => { ob.sel = null; } });
    t.press('a'); assert.equal(t.ob.view, null, '選ぶのをやめたのに詳細が残る');
    // 選べなかった (置けない・使用済み・別のブロックに置いてある = _obSelect は理由を言うだけ): 詳細は出す
    t = mk({ sel: 'b' });
    t.press('c');
    assert.deepEqual(t.ob.view, { key: 'c', idx: 2 }, '選べないピースを押しても詳細が出ない'); assert.equal(t.ob.sel, 'b', '選んでいたピースを外した'); assert.equal(t.log.renders, 1);
    assert.deepEqual(t.log.viewAtRender, { key: 'c', idx: 2 }, '相手を決める前に描いた');
    // もう一度押すと閉じる
    t.press('c'); assert.equal(t.ob.view, null, 'もう一度押しても閉じない'); assert.equal(t.log.renders, 2, '閉じたのに描き直していない');
    // 別の選べないピースを押すと、そちらに替わる
    t.press('c'); t.press('a'); assert.deepEqual(t.ob.view, { key: 'a', idx: 2 });
    // 別のブロックで見ていたピースと同じ鍵: 閉じるのでなく、このブロックのぶんとして出す
    t = mk({ view: { key: 'c', idx: 1 } }); t.press('c'); assert.deepEqual(t.ob.view, { key: 'c', idx: 2 }, '別のブロックの印で閉じた');
    // 駒を外している最中 (置いたピースを押した = 外す): 出さない・描かない (外す処理が終わったら描き直る)
    t = mk({ onSelect: (ob) => { ob.busy = true; } }); t.press('a'); assert.equal(t.ob.view, null); assert.equal(t.log.renders, 0, '外している最中に描いた');
    // もう無いピース・盤面が無い: 何もしない
    t = mk({ tray: ['a'] }); t.press('zzz'); assert.equal(t.ob.view, null); assert.equal(t.log.renders, 0);
});

// ============================== 配線 ==============================
test('配線: 盤の下にガイド・先頭に知らせの置き場 / 置ける行に「置くと」/ 見回りが 10 秒ごとに確かめる / シーズンが変わったら捨てる / ポインタを乗せても替えない', () => {
    const r = between('        function renderOpsBuild() {', '        function _obGuideKey(ctx) {');
    assert.ok(r.includes('<div class="ob-main"><div class="ob-board">${rows}</div><div class="ob-guide" id="obGuide">${_obGuideHtml(ctx, _obGuideKey(ctx))}</div></div>'), 'ガイドが盤の下 (左の列) に無い — ピース置き場の中に置くと、乗せるたびにピースが動く');
    assert.ok(r.includes('<div id="obSync">${_obSyncHtml()}</div>'), '知らせの置き場が無い');
    assert.ok(/const viewKey = \(_ob\.view && _ob\.view\.idx === idx\) \? _ob\.view\.key : null;/.test(r) && r.includes("${p.key === viewKey ? ' view' : ''}"), '押して見ているピースの印が無い');
    assert.ok(/const ifB = \(can === true && !r\.infinite\) \? r\.remB - sel\.dmgB : null;/.test(r) && r.includes('<span class="hp obr-if">${escapeHtml(sel.name)} を置くと → '), '置ける行に「置くと」が無い (2026-12-08: HP の所に出す = 行を増やさない)');
    assert.ok(/_ob\.syncPending = null; _ob\.syncNote = null; _ob\.flash = null; _ob\.view = null;/.test(r), 'シーズンが変わっても前の知らせを持ち越す');
    const poll = between('        function _startCoordPolling() {', '        function _stopCoordPolling() {');
    assert.ok(/if \(_opsMode && document\.getElementById\('tab-ops'\)\?\.classList\.contains\('active'\) && typeof _obSyncPins === 'function'\) _obSyncPins\(\)\.catch\(/.test(poll), '見回りが確かめていない');
    assert.ok(!/_coordPollTick === \d[^\n]*_obSyncPins/.test(poll), '10 秒ごとでなく 30 秒ごとになっている');
    const del = between('        function _obDelegate(host) {', '        function _obSelect(key) {');
    // ★ ポインタを乗せても 🧭 ガイドを替えない (2026-11-16 ふるり「ポイントすると出る情報のところにスクロールがあると、スクロール自体ができない」)。乗せて替える仕組みを戻さない
    assert.ok(!/_ob\.hover|_obGuidePaint|ctxLast/.test(html), 'ポインタを乗せて替える仕組み (乗せたピースの変数・ガイドだけの描き直し) が残っている');
    assert.ok(!/addEventListener\('mouseout'/.test(del) && (del.match(/addEventListener\('mouseover'/g) || []).length === 1 && /host\.addEventListener\('mouseover', _obDragOff\);/.test(del), 'ポインタを乗せる受け口がある (ドラッグの片付け以外)');
    assert.ok(/const pc = e\.target\.closest\('\[data-ob-piece\]'\);\s*\n\s*if \(pc\) \{ _obPress\(pc\.dataset\.obPiece\); return; \}/.test(del), 'ピースを押した入口が _obPress でない (選べないピースの詳細が出ない)');
    const sync = SYNC_SRC;
    assert.ok(/if \(!Array\.isArray\(rows\) \|\| !_obSame\(epoch, sid\) \|\| _ob\.busy \|\| _ob\.pins !== before\) return;/.test(sync), '読み取りの追い越しを見ていない');
    assert.ok(/bb\.pinChanges\(_obFpRows\(before\), _obFpRows\(rows\), blocks,/.test(sync), '✓ で実行済みの駒を実行前に戻さずに比べている');
});
test('★ 配線: 🧭 の詳細は画面の下の帯 (貼り付く)・中身は帯の上に重ねて開く / 縦に広い PC は盤の下 — どれもページの長さを中身で変えない (2026-11-16 ふるり「ページが上下する」→ 2026-12-08「スクロールと一緒に動くとわかりにくいので下で固定に」)', () => {
    // 高さが中身で変わる所をページの流れの中に置くと: 押す → ページが伸びる → 押した札が動く。帯は高さを決めて貼り付け、長い中身は「帯に重ねて」か「高さの決まった枠の中」に出す
    const css = between('        .ob-guide { border:', '        .obg-h {');
    const media = [...css.matchAll(/@media ([^{]+) \{\n([\s\S]*?)\n        \}/g)].map(m => ({ q: m[1].trim(), body: m[2] }));
    const ruleOf = (b, sel) => (b.body.match(new RegExp('(?:^|\\n)\\s*' + sel.replace(/[.>#]/g, '\\$&') + ' \\{([^}]*)\\}')) || [])[1] || '';
    // 素の指定: 高さ・貼り付けを決めない。盤の下の枠 (#obGuide) はふだん出さない (帯の「くわしく」が既定)
    const base = (css.match(/^\s*\.ob-guide \{([^}]*)\}/) || [])[1] || '';
    assert.ok(base && !/height|position/.test(base), '素の指定で高さ・貼り付けを決めている');
    assert.match(css, /\n\s*#opsBuild #obGuide \{ display: none; \}/, '盤の下の枠をいつも出している (狭い画面で盤の下に長い中身が入る = 押すたびにページが伸びる)');
    assert.equal(media.length, 2, 'ガイドの @media は 2 つ (2 列の幅 / 縦に広い PC)');
    // 2 列の幅: 中身は 3 列・区画は中で動かす・名前の行は帯が出すので出さない。ここでは高さも場所も決めない (帯の上 / 盤の下 の箱が決める)
    const wide = media.find(b => b.q === '(min-width: 901px)');
    assert.ok(wide, '2 列の幅の指定が無い');
    const gw = ruleOf(wide, '.ob-guide');
    assert.match(gw, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.3fr\) minmax\(0, 1fr\);/, '3 列に並べていない');
    assert.ok(!/position:|(?:^|[;\s])height:/.test(gw), '2 列の幅で、ガイドそのものに高さ・場所を決めている');
    assert.match(ruleOf(wide, '.ob-guide > .obg-h'), /display: none;/, '名前の行を帯と 2 つ出している');
    for (const s of ['.obg-s-drop', '.obg-s-blk', '.obg-s-mates', '.obg-sum']) assert.ok(ruleOf(wide, '.ob-guide > ' + s), s + ' の置き場が無い');
    assert.match(ruleOf(wide, '.ob-guide > .obg-s-mates'), /overflow-y: auto;/, 'ほかの編成が多い人の行が切れる');
    // 枠の中で動かす区画は、端の部品の縁取り (outline 2px + 1px = 3px) が切れないだけの余白を内側に持ち、同じだけ外へ広げる (並びをずらさない)
    for (const sel of ['.obg-s-blk', '.obg-s-mates', '.obg-sum']) {
        const r = ruleOf(wide, '.ob-guide > ' + sel); if (!/overflow/.test(r)) continue;
        const pad = Number((r.match(/padding-inline: (\d+)px;/) || [])[1] || 0), mar = Number((r.match(/margin-inline: -(\d+)px;/) || [])[1] || 0);
        assert.ok(pad >= 3, sel + ': 端の縁取りが切れる (余白 ' + pad + 'px)'); assert.equal(mar, pad, sel + ': 余白のぶん並びがずれる');
    }
    const tileNow = (html.match(/\.obg-blks span\.now \{ outline: (\d+)px solid var\(--bad\); outline-offset: (\d+)px; \}/) || []).slice(1).map(Number);
    assert.ok(tileNow.length === 2 && tileNow[0] + tileNow[1] <= 4, 'いまのブロックの縁取りが、区画の余白 (4px) より外に出る');
    // 縦に広い PC: 盤の下の枠にいつも出す。高さは左の列の残り (flex) で、中身では変えない (overflow: hidden・区画の中で動かす)。同じ中身を 2 つ出さない (帯の くわしく は隠す)
    const tall = media.find(b => /min-width: 901px/.test(b.q) && /min-height: \d+px/.test(b.q));
    assert.ok(tall && Number(tall.q.match(/min-height: (\d+)px/)[1]) >= 900, '縦に広い PC の指定が無い / 低い画面でも盤の下に出す');
    const gt = ruleOf(tall, '#opsBuild #obGuide');
    assert.match(gt, /display: grid;/); assert.match(gt, /flex: 1 1 0;/, '盤の下の枠が左の列の残りを埋めない'); assert.match(gt, /overflow: hidden;/, '盤の下の枠が中身で伸びる');
    assert.ok(!/(?:^|[;\s])height:|max-height|position/.test(gt), '盤の下の枠に高さ・場所を直に決めている');
    assert.match(ruleOf(tall, '#opsBuild .ob-more, #opsBuild #obGuidePop'), /display: none;/, '縦に広い PC で、同じ中身を 帯の上 と 盤の下 の 2 か所に出せる');
    // 帯: 画面の下に貼り付く (一覧の外)・高さは 1 行 (中身で変えない)。くわしく は帯に重ねて出す (absolute) = ページの長さも押した札の位置も変わらない
    const barRule = (html.match(/\n\s*#opsBuild \.ob-bar \{([^}]*)\}/) || [])[1] || '';
    assert.match(barRule, /position: sticky; bottom: 0;/, '帯が画面の下に貼り付かない'); assert.match(barRule, /min-height: 60px;/); assert.match(barRule, /z-index: 95;/, '帯が下メニュー (90) の下に潜る');
    const popRule = (html.match(/\n\s*#opsBuild \.ob-pop \{([^}]*)\}/) || [])[1] || '';
    assert.match(popRule, /position: absolute;/, 'くわしく がページの流れの中にある (開くとページが伸びる)'); assert.match(popRule, /bottom: calc\(100% \+ 8px\);/); assert.match(popRule, /max-height: min\(60vh, 440px\); overflow-y: auto;/, '長い中身を枠の中で動かせない');
    // ドラッグしている間は帯を透かしてポインタを通す (貼り付いた帯が盤の下の行に重なっていても落とせる: Codex 監査 b7cba66 の決まりのまま)。大きさ・場所は変えない
    const dragRule = (html.match(/\n\s*\.ob-dragging \.ob-bar \{([^}]*)\}/) || [])[1] || '';
    assert.match(dragRule, /pointer-events: none;/, 'ドラッグの間も帯がポインタを取る (下の行に落とせない)');
    assert.ok(!/height|display|position/.test(dragRule), 'ドラッグの間に帯の大きさ・場所を変えている (ページが動く)');
    {
        const del = between('        function _obDelegate(host) {', '        function _obSelect(key) {');
        const lines = del.split('\n').filter(l => /ob-dragging|_obDragOff/.test(l)).join('\n');
        const handlers = {}; const cls = new Set();
        const host = { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) }, addEventListener: (t, f) => { (handlers[t] = handlers[t] || []).push(f); } };
        const ob = { view: { key: 'x', idx: 0 }, busy: false }; let renders = 0;
        new Function('host', '_ob', 'renderOpsBuild', lines)(host, ob, () => { renders++; });
        const fire = (t, e) => (handlers[t] || []).forEach(f => f(e));
        const piece = { closest: (s) => (s === '[data-ob-piece]' ? {} : null) }, other = { closest: () => null };
        fire('dragstart', { defaultPrevented: false, target: other }); assert.equal(cls.size, 0, 'ピースでないものを掴んで透かした'); assert.ok(ob.view, 'ピースでないものを掴んで、見ているピースを下ろした');
        fire('dragstart', { defaultPrevented: false, target: piece }); assert.equal(ob.view, null, '掴んだのに、見ているだけのピースがガイドに残る'); fire('dragend', {});
        fire('dragstart', { defaultPrevented: true, target: piece }); assert.equal(cls.size, 0, '処理中で止めたドラッグで透かした (戻す合図が来ない)');
        for (const end of ['dragend', 'drop', 'mouseover']) {
            fire('dragstart', { defaultPrevented: false, target: piece }); assert.ok(cls.has('ob-dragging'), 'ピースを掴んでも透かさない');
            fire(end, {}); assert.equal(cls.size, 0, end + ' で戻さない (ガイドが透けたまま押せなくなる)');
        }
        // 落とさずに終わったドラッグは描き直す (掴んだ時点で相手は替えてあるが、掴んでいる間は描き直せない → 前のピースの詳細と点線が残る: Codex 監査 0f08f4a)。
        //   掴んだ瞬間・落とした瞬間・ポインタを動かしただけ では描き直さない (掴んだ要素が消える / _obPlace が描く)。処理中も触らない
        renders = 0;
        fire('dragstart', { defaultPrevented: false, target: piece }); assert.equal(renders, 0, '掴んだ瞬間に描き直した (掴んだピースが消えてドラッグが切れる)');
        fire('drop', {}); fire('mouseover', {}); assert.equal(renders, 0, '落とした・動かしただけで描き直した');
        fire('dragend', {}); assert.equal(renders, 1, 'ドラッグをやめたあとに描き直していない (前のピースの詳細が残る)');
        ob.busy = true; fire('dragend', {}); assert.equal(renders, 1, '処理中に描き直した'); ob.busy = false;
        // 掴んだときに選ぶ処理 (もとの dragstart) より後ろに置く — 処理中に止めたかどうかを見るため
        assert.ok(del.indexOf("try { e.dataTransfer.setData('text/plain'") < del.indexOf("host.classList.add('ob-dragging')"), '透かす処理が、掴む処理より前にある');
    }
    // 区画の名前 (3 列の置き場) が中身に付いている
    for (const c of ['class="obg-sec obg-s-drop"', 'class="obg-sec obg-s-blk"', 'class="obg-sec obg-s-mates"', 'class="obg-sec obg-sum"']) assert.ok(GUIDE_SRC.includes(c), c + ' が中身に無い');
});

test('やり直す (_obReset): 知らせの「押した時刻」(_ob.acted) は、駒が実際に変わったときだけ控える — 仮置きが外れた / 自動で組んだ結果を捨てた (Codex 監査 b4e83d0)', async () => {
    const src = between('        async function _obReset() {', '        // ピースの塗りと上の文字');
    const mk = ({ confirm = true, results = [true], plan = true, same = true, busyAfterConfirm = false, afterThrows = false } = {}) => {
        const ob = { busy: false, idx: 2, sel: 'x', epoch: 1, acted: 0, plans: new Map(plan ? [[2, {}]] : []), skip: new Map([[2, new Set(['k'])]]), stale: new Set() };
        const log = [], queue2 = [...results];
        const ctx = { idx: 2, blocks: [{ short: 'A 朝' }, { short: 'B 午前' }, { short: 'C 午後' }], pins: results.map((_, i) => ({ id: i + 1, status: 'pinned' })) };
        const fn = new Function('_ob', 'opsStore', '_obCtx', 'renderOpsBuild', 'showNotification', 'window', 'padConfirm', '_resvTransition', '_obSame', '_obAfterChange', '_opsReloadBoardCards', src + '\nreturn _obReset;')(
            ob, { get: () => ({ season: { id: 7 } }) }, () => ctx, () => log.push('render'), (m) => log.push('note:' + m), { blockBuildDomain: { pinBlockIdx: () => 2 } },
            async () => { log.push('confirm'); if (busyAfterConfirm) ob.busy = true; return confirm; },
            async (id, to, o) => { log.push('tr:' + id + ':' + to + ':' + o.expectFrom); const v = queue2.shift(); if (v instanceof Error) throw v; return v; },
            () => same, (i) => { log.push('after:' + i); ob.plans.delete(i); if (afterThrows) throw new Error('after'); }, async () => { log.push('reload:' + (ob.acted ? 'acted' : 'none') + ':' + (ob.busy ? 'busy' : 'free')); });
        return { ob, log, fn };
    };
    // 外れた + 自動の結果を捨てた → 控える。描き直し (取り直し) より前に控え、処理中の印は下ろしてある
    let t = mk({ results: [true, true] }); await t.fn();
    assert.ok(t.ob.acted > 0, '仮置きが外れたのに、押した時刻を控えていない');
    assert.deepEqual(t.log, ['confirm', 'tr:1:released:pinned', 'tr:2:released:pinned', 'after:2', 'note:C 午後 をやり直しました', 'reload:acted:free'], '流れが違う: ' + t.log.join(' / '));
    assert.ok(!t.ob.skip.has(2), '外した自動の駒の控えを捨てていない');
    // ★ 通信に失敗して 1 つも外れず、捨てる自動の結果も無い → 控えない (このあとの見回りの変化を「押した直後」に数えない)
    t = mk({ results: [false, false], plan: false }); await t.fn();
    assert.equal(t.ob.acted, 0, '仮置きが 1 つも外れていない (通信の失敗) のに、押した時刻を控えた');
    assert.ok(t.log.includes('reload:none:free'), '失敗しても盤面を取り直していない / 処理中のまま: ' + t.log.join(' / '));
    // 外れなくても、自動で組んだ結果を捨てたら駒は変わる → 控える
    t = mk({ results: [false], plan: true }); await t.fn(); assert.ok(t.ob.acted > 0, '自動で組んだ結果を捨てたのに、押した時刻を控えていない');
    // 1 つでも外れたら控える
    t = mk({ results: [false, true], plan: false }); await t.fn(); assert.ok(t.ob.acted > 0, '1 つ外れたのに、押した時刻を控えていない');
    // 待っている間にシーズン・盤が替わった (自動の結果は捨てない): 外れていれば控える・外れていなければ控えない
    t = mk({ results: [false], plan: true, same: false }); await t.fn();
    assert.equal(t.ob.acted, 0, '何も変えていない (外れず・盤が替わって自動の結果も捨てない) のに控えた'); assert.ok(t.ob.plans.has(2) && !t.log.includes('after:2'), '替わった盤の自動の結果を捨てた');
    t = mk({ results: [true], plan: true, same: false }); await t.fn(); assert.ok(t.ob.acted > 0, '外れたのに控えていない (盤が替わった)');
    // 仮置きも自動の結果も無い → 何も変わらない → 控えない
    t = mk({ results: [], plan: false }); await t.fn(); assert.equal(t.ob.acted, 0, '変える駒が無いのに控えた');
    // ★ 途中で例外: 1 つ外れたあとに次の通信が落ちた → そこまでに変わったぶんは控える (finally)・処理中の印を下ろして盤面を取り直す (Codex 監査 a4aaa38)
    t = mk({ results: [true, new Error('net')], plan: false }); await assert.rejects(t.fn(), /net/);
    assert.ok(t.ob.acted > 0, '1 つ外れたあとに例外 → 変わったのに、押した時刻を控えていない');
    assert.deepEqual(t.log.slice(-1), ['reload:acted:free'], '例外のあと、控える → 処理中を下ろす → 盤面を取り直す の順でない: ' + t.log.join(' / '));
    // 1 つも外れないうちに例外 → 何も変わっていない → 控えない (盤面は取り直す)
    t = mk({ results: [new Error('net')], plan: true }); await assert.rejects(t.fn(), /net/);
    assert.equal(t.ob.acted, 0, '何も変わらないうちに例外になったのに控えた'); assert.deepEqual(t.log.slice(-1), ['reload:none:free']);
    // 自動の結果を捨てる途中で例外 → 捨て始めたので控える
    t = mk({ results: [], plan: true, afterThrows: true }); await assert.rejects(t.fn(), /after/);
    assert.ok(t.ob.acted > 0, '自動の結果を捨てる途中の例外で、押した時刻を控えていない'); assert.deepEqual(t.log.slice(-1), ['reload:acted:free']);
    // 確かめを断った / 答えを待つ間にほかの操作が始まった → 通信もしない・控えない
    t = mk({ confirm: false }); await t.fn(); assert.equal(t.ob.acted, 0, '確かめを断ったのに控えた'); assert.deepEqual(t.log, ['confirm'], '断ったのに進んだ: ' + t.log.join(' / '));
    t = mk({ busyAfterConfirm: true }); await t.fn(); assert.equal(t.ob.acted, 0, '処理中の門で止まったのに控えた'); assert.deepEqual(t.log, ['confirm'], '処理中なのに進んだ: ' + t.log.join(' / '));
});

for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (e) { failed++; console.log(`  ❌ ${name}\n     ${String(e && e.message || e).split('\n').slice(0, 6).join('\n     ')}`); }
}
console.log(`\n${failed ? 'NG' : 'OK'}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
