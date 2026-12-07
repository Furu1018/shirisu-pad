// ============================================================================
// ⚔️ ✓ 凸の記録の確かめ (2026-12-07 ふるり「凸報告するブロックを押した時に凸予定の編成とダメージをだして、
//   それに対して変更があるかどうかを確認するワンクッションが欲しい」・Q1〜Q3 は全部おすすめ) の実行テスト
//   node tests/attack-tap.mjs
// ----------------------------------------------------------------------------
// index.html から シートのかたまり (_tpsIsOpen 〜 _tpsCommit) を切り出し、記録 (_opsTapMark)・盤面・DOM・キャラ選びをスタブにして実際に走らせる。
// 守るのは:
//   ① 札を押すと 予定の 5 人とダメージ が出る (まだ記録しない) / ✓ が付いた凸・役割が無い人は開かない
//   ② 「予定どおり」= 予定の 5 人・ダメージ無し・HP は予定のダメージぶん減らす (sub)
//   ③ 予定のダメージで HP が 0 になる → 撃破したかを聞くまで押せない / 撃破した = kill / 撃破していない = 動かさない
//   ④ 🎯 でこのブロックに入ってから HP を合わせていたら「減らさない」が既定 + 注意 / 減らすに戻せる
//   ⑤ 変更あり: 候補 (この人のほかの模擬・前回のレイド) で 5 人を入れ替える / 実際のダメージ (B でも桁でも) で HP を減らす / 違うところの一言
//   ⑥ 5 人そろわない・同じキャラ 2 回・数字でないダメージは押せない
//   ⑦ 入れ替えたキャラで後の凸が組めなくなる / きょう使ったキャラ を言う
//   ⑧ 記録に失敗したら閉じずに理由 / 記録中は閉じない / 閉じた・開き直したあとのキャラ選びの答えは捨てる
//   ⑨ いまの盤と違うレベルの凸は HP を動かさない / ダメージを打つたびに本文を描き直さない
// ★ テンプレートリテラルの中の未定義参照は実行しないと出ない — 画面を組み立てる関数なので実行テストが要る
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import '../js/domain/raidBlocks.js';     // globalThis.raidBlocksDomain
import '../js/domain/decidePlan.js';     // globalThis.decidePlanDomain (planKey / keyOf)
import '../js/domain/opsStage.js';       // globalThis.opsStageDomain (raidDayKey)
import '../js/domain/selfMock.js';       // globalThis.selfMockDomain (parseDamage)
import '../js/domain/attackTap.js';      // globalThis.attackTapDomain

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const a0 = html.indexOf('        const _tpsIsOpen = () =>');
const a1 = html.indexOf('        // ✓ を記録する (確かめのシート _tpsCommit から)');
const s0 = html.indexOf('        const _tps = { gen: 0,');
const s1 = html.indexOf('\n', html.indexOf('};', s0));
if (a0 < 0 || a1 < a0 || s0 < 0 || s1 < s0) { console.error('NG: ✓ の確かめのシートのかたまりを切り出せません (目印が変わった?)'); process.exit(2); }
const SRC = html.slice(s0, s1) + '\n' + html.slice(a0, a1);

const dp = globalThis.decidePlanDomain, rbd = globalThis.raidBlocksDomain;
const PT_ATTRS = [{ key: 'fire', name: '灼熱', icon: './i/f.png' }, { key: 'water', name: '水冷', icon: './i/w.png' }, { key: 'wind', name: '風圧', icon: './i/wd.png' }];
const T = (s) => s.split('');
const SEASON = { id: 47, hard_date: '2026-12-07', current_level: 1, metadata: { rebuild_minutes: 20 } };
const BLOCKS = rbd.blocksOfSeason(SEASON);
const BKEY = dp.keyOf(BLOCKS[1]);   // B 午前 (凸は 9:20 から)
const KEY = (memberId, boss, slot = 1, block = BKEY, level = 1) => dp.planKey({ block, level, bossNumber: boss, memberId, loadoutSlot: slot });
const ENTRY = (o = {}) => ({ planKey: KEY(7, 1), memberId: 7, memberName: 'ミリン', bossNumber: 1, bossName: 'ストーム', weakness: 'wind', level: 1, loadoutSlot: 1, team: T('ABCDE'), dmgB: 30, done: false, ...o });

function makeEnv(o = {}) {
    const els = new Map();
    let modalOpen = false, bodyHtml = '', bodyWrites = 0;
    const bodyEl = { id: 'tpsBody', set innerHTML(v) { bodyHtml = String(v); bodyWrites++; }, get innerHTML() { return bodyHtml; } };
    const el = (id) => {
        if (id === 'tpsBody') return bodyEl;
        if (id === 'opsTapModal') return { id, classList: { add: (c) => { if (c === 'open') modalOpen = true; }, remove: (c) => { if (c === 'open') modalOpen = false; }, contains: (c) => c === 'open' && modalOpen } };
        // 本文の中の箱は本文に「その id が描かれているとき」だけ在る (描き直しで消えた箱に書かない)
        if (!bodyHtml.includes(`id="${id}"`)) return null;
        if (!els.has(id)) els.set(id, { id, innerHTML: '', outerHTML: '', focus() { env.focused.push(id); } });
        return els.get(id);
    };
    const env = {
        entries: o.entries || [ENTRY(), ENTRY({ planKey: KEY(7, 3, 1, dp.keyOf(BLOCKS[3])), bossNumber: 3, weakness: 'fire', team: T('XYZVW') })],
        snap: {
            season: SEASON,
            bosses: o.bosses || [{ boss_number: 1, remaining_hp_raw: 50e9, total_hp_raw: 100e9, updated_at: '2026-12-06T23:00:00.000Z' }, { boss_number: 3, remaining_hp_raw: 80e9, total_hp_raw: 100e9 }],
            players: [{ id: 7, attacks: o.attacks || [], loadoutsByAttr: { wind: [{ slot: 1, team: T('ABCDE'), dmgB: 30 }, { slot: 2, team: T('ABCDF'), dmgB: 28 }] } }],
        },
        mark: [], toasts: [], focused: [], picker: null, reloads: 0,
        markResult: { ok: true, err: '' }, markGate: null, role: true,
        get open() { return modalOpen; }, get body() { return bodyHtml; }, get bodyWrites() { return bodyWrites; },
        box: (id) => (els.get(id) ? els.get(id).innerHTML : ''),
    };
    const g = {
        _opsMode: true, PT_ATTRS, SLOT_JP: { 1: '①', 2: '②', 3: '③' }, DC_ATTR_COLORS: { fire: '#111', water: '#222', wind: '#333' },
        escapeHtml: (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        renderTeamSnippet: (team) => `<i class="team">${team.join(',')}</i>`,
        resolveNikkeChar: (n) => ({ canonical: String(n), iconPath: null }),
        fuzzyResolveCharacter: (n) => n,
        showNotification: (m) => env.toasts.push(String(m)),
        openIconPicker: (cur, cb, title, opts) => { env.picker = { cur, cb, title, opts }; },
        _smkFine: () => true,
        _loadTeamSubs: async () => { },
        _teamHistCache: [{ player_id: 7, season_id: 46, attribute: 'wind', characters: T('PQRST') }, { player_id: 8, season_id: 46, attribute: 'wind', characters: T('KLMNO') }],
        _atkTap: { gen: 0, busy: new Set(), lastSnap: null },
        opsStore: { get: () => env.snap },
        _opsTapView: (snap) => ({ seasonId: snap.season.id, tt: [{ idx: 1, short: 'B 午前', entries: env.entries.filter(e => e.planKey.startsWith(BKEY)) }, { idx: 3, short: 'D 夕方', entries: env.entries.filter(e => !e.planKey.startsWith(BKEY)) }] }),
        _opsTapRoleOk: () => env.role,
        _opsReloadBoardCards: () => { env.reloads++; },
        _opsTapMark: async (planKey, btn, choice) => { env.mark.push({ planKey, choice }); if (env.markGate) await env.markGate(); return env.markResult; },
        document: { getElementById: el },
        window: {
            attackTapDomain: globalThis.attackTapDomain, raidBlocksDomain: rbd, decidePlanDomain: dp, opsStageDomain: globalThis.opsStageDomain, selfMockDomain: globalThis.selfMockDomain,
            supabaseLoadGrowthSeasons: async () => [{ id: 47, is_active: true, is_test: false, month_key: '2026-12' }, { id: 46, is_active: false, is_test: false, month_key: '2026-11b' }],
        },
    };
    const names = Object.keys(g);
    const api = new Function(...names, SRC + '\nreturn { _tps, _opsTapOpen, closeOpsTap, _tpsEdit, _tpsBack, _tpsPick, _tpsUsePreset, _tpsSetDmg, _tpsKill, _tpsHpToggle, _tpsCommit, _tpsEnsurePresets };')(...names.map(k => g[k]));
    return Object.assign(env, { api, g });
}
const btnDisabled = (htmlStr, id) => { const m = htmlStr.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`)); assert.ok(m, `${id} が無い`); return / disabled/.test(m[0]); };
const flush = () => new Promise(r => setTimeout(r, 0));

let passed = 0, failed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (e) { failed++; console.log(`  ❌ ${name}\n     ${e && e.message}`); }
}
console.log('⚔️ ✓ 凸の記録の確かめ (attack-tap):');

await test('① 札を押すと予定の 5 人とダメージ (まだ記録しない) / ✓ 済みの凸・役割の無い人は開かない', async () => {
    const t = makeEnv();
    t.api._opsTapOpen(KEY(7, 1));
    assert.ok(t.open, 'シートが開かない');
    assert.equal(t.mark.length, 0, '開いただけで記録した');
    assert.ok(/予定の編成/.test(t.body) && /<b>30\.0<\/b>/.test(t.body) && /ミリン さん/.test(t.body), '予定の編成・ダメージ・名前が出ない');
    for (const c of 'ABCDE') assert.ok(t.body.includes(`<span>${c}</span>`), `予定の ${c} が出ない`);
    assert.ok(/id="opsTapOk"/.test(t.box('tpsAct')) && /id="opsTapChg"/.test(t.box('tpsAct')), '予定どおり / 変更あり のボタンが無い');
    assert.ok(/B1 残り 50\.0B → 20\.0B/.test(t.box('tpsHp')), 'HP の見込み (50 → 20) が出ない');
    const d = makeEnv({ entries: [ENTRY({ done: true })] });
    d.api._opsTapOpen(KEY(7, 1));
    assert.ok(!d.open && d.toasts.some(m => /もう ✓ が付いています/.test(m)), '✓ 済みの凸でシートが開いた');
    const r = makeEnv(); r.role = false;
    r.api._opsTapOpen(KEY(7, 1));
    assert.ok(!r.open, '役割の無い人に開いた');
});

await test('② 予定どおり: 予定の 5 人・ダメージ無し・HP は予定のダメージぶん減らす (sub)・閉じる', async () => {
    const t = makeEnv();
    t.api._opsTapOpen(KEY(7, 1));
    await t.api._tpsCommit('plan');
    assert.equal(t.mark.length, 1);
    const c = t.mark[0].choice;
    assert.deepEqual([c.kind, c.characters, c.damageRaw, c.hpMode, c.hpRaw, c.note, c.planTeam, c.planDmgB, c.level, c.bossNumber, c.slot],
        ['plan', T('ABCDE'), null, 'sub', 30e9, '', T('ABCDE'), 30, 1, 1, 1]);   // planDmgB = シートで見せた予定のダメージ (決定し直しで変わっていたら記録しない)
    assert.equal(t.mark[0].planKey, KEY(7, 1));
    assert.ok(!t.open, '記録できたのに閉じない');
});

await test('③ 予定のダメージで HP が 0 → 撃破したかを聞くまで押せない / 撃破した = kill / 撃破していない = 動かさない', async () => {
    const t = makeEnv({ bosses: [{ boss_number: 1, remaining_hp_raw: 25e9, total_hp_raw: 100e9, updated_at: '2026-12-06T23:00:00.000Z' }] });
    t.api._opsTapOpen(KEY(7, 1));
    assert.ok(btnDisabled(t.box('tpsAct'), 'opsTapOk'), '撃破したかを聞く前に押せる');
    assert.ok(/撃破しましたか/.test(t.box('tpsHp')) && /id="opsTapKill"/.test(t.box('tpsHp')) && /id="opsTapNoKill"/.test(t.box('tpsHp')));
    await t.api._tpsCommit('plan');
    assert.equal(t.mark.length, 0, '聞く前に記録した');
    t.api._tpsKill(false);
    assert.ok(!btnDisabled(t.box('tpsAct'), 'opsTapOk'));
    await t.api._tpsCommit('plan');
    assert.deepEqual([t.mark[0].choice.hpMode, t.mark[0].choice.hpRaw], [null, null], '撃破していないのに HP を動かす');
    const k = makeEnv({ bosses: [{ boss_number: 1, remaining_hp_raw: 25e9, total_hp_raw: 100e9, updated_at: '2026-12-06T23:00:00.000Z' }] });
    k.api._opsTapOpen(KEY(7, 1));
    k.api._tpsKill(true);
    await k.api._tpsCommit('plan');
    assert.equal(k.mark[0].choice.hpMode, 'kill', '撃破したのに 0 にしない');
    // 減らすだけの凸でも「この凸で撃破した」を選べる
    const s = makeEnv();
    s.api._opsTapOpen(KEY(7, 1));
    assert.ok(/この凸で撃破した/.test(s.box('tpsHp')));
    s.api._tpsKill(true);
    await s.api._tpsCommit('plan');
    assert.equal(s.mark[0].choice.hpMode, 'kill');
    // 「撃破した」を選んだあとにダメージを小さく直したら、撃破のまま (HP 0) にしない — 聞き直す (Codex 監査 2026-12-07)
    const d = makeEnv({ bosses: [{ boss_number: 1, remaining_hp_raw: 25e9, total_hp_raw: 100e9, updated_at: '2026-12-06T23:00:00.000Z' }] });
    d.api._opsTapOpen(KEY(7, 1));
    d.api._tpsEdit();
    d.api._tpsSetDmg('60');
    d.api._tpsKill(true);
    d.api._tpsSetDmg('10');
    assert.equal(d.api._tps.kill, null, 'ダメージを直しても「撃破した」が残る');
    await d.api._tpsCommit('edit');
    assert.deepEqual([d.mark[0].choice.hpMode, d.mark[0].choice.hpRaw], ['sub', 10e9], '小さく直したダメージで 0 にした (撃破の通知が飛ぶ)');
});

await test('④ 🎯 でこのブロックに入ってから HP を合わせていたら「減らさない」が既定 + 注意 / 減らすに戻せる', async () => {
    const t = makeEnv({ bosses: [{ boss_number: 1, remaining_hp_raw: 50e9, total_hp_raw: 100e9, updated_at: '2026-12-07T01:00:00.000Z' }] });   // 10:00 (B 午前 の凸は 9:20 から)
    t.api._opsTapOpen(KEY(7, 1));
    assert.ok(/🎯 で HP を 10:00 に合わせています/.test(t.box('tpsHp')) && /aria-pressed="false"/.test(t.box('tpsHp')), '注意が無い / 減らすが既定');
    await t.api._tpsCommit('plan');
    assert.equal(t.mark[0].choice.hpMode, null, '🎯 のあとなのに減らす (二重に減る)');
    const u = makeEnv({ bosses: [{ boss_number: 1, remaining_hp_raw: 50e9, total_hp_raw: 100e9, updated_at: '2026-12-07T01:00:00.000Z' }] });
    u.api._opsTapOpen(KEY(7, 1));
    u.api._tpsHpToggle();
    await u.api._tpsCommit('plan');
    assert.equal(u.mark[0].choice.hpMode, 'sub', '減らすに戻せない');
});

await test('⑤ 変更あり: 候補 (ほかの模擬・前回のレイド) で 5 人を入れ替え / 実際のダメージ (B でも桁でも) / 違うところの一言', async () => {
    const t = makeEnv();
    t.api._opsTapOpen(KEY(7, 1));
    t.api._tpsEdit();
    assert.ok(t.focused.includes('opsTapDmg'), 'PC でダメージの欄に焦点が来ない');
    assert.ok(/候補の編成を読み込み中/.test(t.body));
    await flush(); await flush();
    assert.ok(t.api._tps.presetsLoaded, '候補を読み込まない');
    // 候補の箱だけ描き直す (outerHTML) — いま描いて確かめる
    t.api._tpsUsePreset(0);
    assert.ok(/この人の模擬 編成②/.test(t.body) && /前回のレイド/.test(t.body), '候補 (ほかの模擬・前回のレイド) が出ない');
    assert.deepEqual(t.api._tps.team, T('ABCDF'), '候補を押しても 5 人が入らない');
    t.api._tpsUsePreset(1);
    assert.deepEqual(t.api._tps.team, T('PQRST'));
    t.api._tpsUsePreset(0);
    t.api._tpsSetDmg('35,500,000,000');
    assert.ok(/予定と違うところ: 編成 E → F \/ 30\.0B → 35\.5B/.test(t.box('tpsDiff')), '違うところが出ない');
    assert.ok(/ボスの HP/.test(t.box('tpsHp')) && /→ 0 になる見込み/.test(t.box('tpsHp')) === false, '0 にならないのに撃破を聞いた');
    t.api._tpsSetDmg('12.5');
    assert.ok(/B1 残り 50\.0B → 37\.5B/.test(t.box('tpsHp')), '入れたダメージで HP の見込みを出さない');
    await t.api._tpsCommit('edit');
    const c = t.mark[0].choice;
    assert.deepEqual([c.kind, c.characters, c.damageRaw, c.hpMode, c.hpRaw, c.note], ['edit', T('ABCDF'), 12.5e9, 'sub', 12.5e9, '編成 E → F / 30.0B → 12.5B']);
    // 空のダメージ = 予定のまま (HP は予定のダメージぶん)
    const p = makeEnv();
    p.api._opsTapOpen(KEY(7, 1)); p.api._tpsEdit(); await flush(); await flush();
    p.api._tpsUsePreset(0);
    await p.api._tpsCommit('edit');
    assert.deepEqual([p.mark[0].choice.damageRaw, p.mark[0].choice.hpRaw, p.mark[0].choice.note], [null, 30e9, '編成 E → F']);
    // 予定どおりに戻す
    const b = makeEnv();
    b.api._opsTapOpen(KEY(7, 1)); b.api._tpsEdit(); await flush(); b.api._tpsUsePreset(0); b.api._tpsBack();
    assert.deepEqual([b.api._tps.mode, b.api._tps.team], ['confirm', T('ABCDE')]);
});

await test('⑥ 5 人そろわない・同じキャラ 2 回・数字でないダメージは押せない / キャラ選びは属性つき・答えで 1 人入れ替わる', async () => {
    const t = makeEnv();
    t.api._opsTapOpen(KEY(7, 1)); t.api._tpsEdit();
    t.api._tpsPick(4);
    assert.deepEqual([t.picker.cur, t.picker.opts.attr], ['E', 'wind'], 'キャラ選びに属性を渡さない');
    t.picker.cb('A');
    assert.ok(/同じキャラが 2 回/.test(t.box('tpsDiff')) && btnDisabled(t.box('tpsAct'), 'opsTapSave'), '同じキャラ 2 回で押せる');
    await t.api._tpsCommit('edit');
    assert.equal(t.mark.length, 0);
    t.api._tpsPick(4); t.picker.cb('Q');
    assert.ok(!btnDisabled(t.box('tpsAct'), 'opsTapSave'));
    t.api._tpsSetDmg('abc');
    assert.ok(/ダメージは数字で/.test(t.box('tpsDiff')) && btnDisabled(t.box('tpsAct'), 'opsTapSave'), '数字でないダメージで押せる');
    await t.api._tpsCommit('edit');
    assert.equal(t.mark.length, 0);
    t.api._tps.team[2] = '';
    t.api._tpsSetDmg('');
    assert.ok(/5 人そろえてください/.test(t.box('tpsDiff')) && btnDisabled(t.box('tpsAct'), 'opsTapSave'), '4 人で押せる');
});

await test('⑦ 入れ替えたキャラで後の凸が組めなくなる / きょうのほかの凸でもう使ったキャラ を言う', async () => {
    const t = makeEnv({ attacks: [{ plan_key: 'x', boss_number: 2, characters: T('KLMNQ') }] });
    t.api._opsTapOpen(KEY(7, 1)); t.api._tpsEdit();
    t.api._tpsPick(4); t.picker.cb('X');   // D 夕方 の B3 (XYZVW) と被る
    assert.ok(/あとの凸が組めなくなります: D 夕方 B3 \(Lv1\) — X/.test(t.box('tpsDiff')), '後の凸が組めなくなることを言わない');
    t.api._tpsPick(4); t.picker.cb('Q');   // きょうの B2 の凸で使った
    assert.ok(/きょうのほかの凸でもう使ったキャラ: B2 の凸 — Q/.test(t.box('tpsDiff')), 'きょう使ったキャラを言わない');
    // 予定どおりでも、記録の 5 人がきょうのほかの凸と被れば「変更あり」の合図
    const p = makeEnv({ attacks: [{ plan_key: 'x', boss_number: 2, characters: T('AKLMN') }] });
    p.api._opsTapOpen(KEY(7, 1));
    assert.ok(/もう使ったキャラ: B2 の凸 — A/.test(p.box('tpsDiff')) && /予定と違う編成で凸したなら「変更あり」/.test(p.box('tpsDiff')));
});

await test('⑧ 記録に失敗したら閉じずに理由 / 記録中は閉じない・二重に押せない / 閉じたあとのキャラ選びの答えは捨てる', async () => {
    const t = makeEnv();
    t.markResult = { ok: false, err: '別の運営が決定し直し、この凸はいまの決定にありません' };
    t.api._opsTapOpen(KEY(7, 1));
    await t.api._tpsCommit('plan');
    assert.ok(t.open && /別の運営が決定し直し/.test(t.box('tpsAct')) && !t.api._tps.busy, '失敗で閉じた / 理由を出さない / 記録中のまま');
    // 記録中
    const b = makeEnv();
    let release; b.markGate = () => new Promise(r => { release = r; });
    b.api._opsTapOpen(KEY(7, 1));
    const p = b.api._tpsCommit('plan');
    await flush();
    assert.ok(b.api._tps.busy && /記録しています/.test(b.box('tpsAct')));
    b.api.closeOpsTap();
    assert.ok(b.open && b.toasts.some(m => /終わるまで待って/.test(m)), '記録中に閉じた');
    await b.api._tpsCommit('plan');
    assert.equal(b.mark.length, 1, '記録中に二重に押せた');
    release(); await p;
    assert.ok(!b.open && !b.api._tps.busy);
    // 記録中に運営 OFF でシートが閉じられ (世代が進む)、別の札を開き直した → 古い記録の終わりが新しいシートを閉じない・失敗を書かない
    const o = makeEnv();
    let rel2; o.markGate = () => new Promise(r => { rel2 = r; });
    o.markResult = { ok: false, err: '古い記録の失敗' };
    o.api._opsTapOpen(KEY(7, 1));
    const p2 = o.api._tpsCommit('plan');
    await flush();
    o.api._tps.gen++; o.g.document.getElementById('opsTapModal').classList.remove('open');   // 運営 OFF の受け口と同じ (index.html の _tps.gen++ と閉じる)
    o.api._opsTapOpen(KEY(7, 3, 1, dp.keyOf(BLOCKS[3])));
    assert.ok(o.open && !o.api._tps.busy, '(前提) 開き直したシートは記録中ではない');
    rel2(); await p2;
    assert.ok(o.open && !/古い記録の失敗/.test(o.box('tpsAct')), '古い記録の終わりが、開き直した別のシートに失敗を書いた / 閉じた');
    assert.equal(o.api._tps.e.bossNumber, 3);
    // 閉じたあとに届いたキャラ選び
    const c = makeEnv();
    c.api._opsTapOpen(KEY(7, 1)); c.api._tpsEdit(); c.api._tpsPick(0);
    const late = c.picker.cb;
    c.api.closeOpsTap();
    c.api._opsTapOpen(KEY(7, 1)); c.api._tpsEdit();
    late('Z');
    assert.deepEqual(c.api._tps.team, T('ABCDE'), '閉じる前のキャラ選びの答えで、開き直したシートの 5 人を変えた');
});

await test('⑨ いまの盤と違うレベルの凸は HP を動かさない / ダメージを打つたびに本文を描き直さない', async () => {
    const t = makeEnv({ entries: [ENTRY({ planKey: KEY(7, 1, 1, BKEY, 2), level: 2 })] });
    t.api._opsTapOpen(KEY(7, 1, 1, BKEY, 2));
    assert.ok(/いまの盤は Lv1 — この凸 \(Lv2\) では HP を動かしません/.test(t.box('tpsHp')));
    await t.api._tpsCommit('plan');
    assert.equal(t.mark[0].choice.hpMode, null, '別のレベルの凸でいまのボスの HP を減らす');
    const w = makeEnv();
    w.api._opsTapOpen(KEY(7, 1)); w.api._tpsEdit();
    const n = w.bodyWrites;
    w.api._tpsSetDmg('3'); w.api._tpsSetDmg('33'); w.api._tpsSetDmg('33.1');
    assert.equal(w.bodyWrites, n, 'ダメージを打つたびに本文を描き直した (焦点が飛ぶ)');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
