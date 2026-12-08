// ============================================================================
// 📸 自分の模擬を登録する (メンバー自身・2026-12-06 ふるり 第47回の依頼) の実行テスト
//   node tests/self-mock.mjs
// ----------------------------------------------------------------------------
// index.html から シートのかたまり (openMySelfMock 〜 _smkAfterChange) と 本物の _saveMockFor / _deleteMockFor を切り出し、
// 通信 (模擬の読み書き・読み取り (AI)・ボス名 → 属性・候補の材料) と DOM だけをスタブにして実際に走らせる。
// 守るのは:
//   ① 開くと ボスの順で まだの属性が「いま」になる / 2 枚を読む → 確かめる → 「保存して次へ」で _saveMockFor (本人の保存 = 運営の 📸 と同じ経路) → 次の属性へ
//   ② 結果画面だけ → 「戦闘履歴を 1 枚足す」は前の読み取りと合わせる (足すのは 1 枚だけ・前に選んだキャラは残る)
//   ③ 5 人そろうまで保存しない (読めなかったキャラは「？」) / 同じキャラ 2 回も保存しない
//   ④ ✏️ 手で入力: 候補 (前回のあなた・よく使われる編成) を押すと 5 人が入る / ダメージは B でも桁でも / 活動ログに「本人が手で入力」
//   ⑤ 同じ属性に別の編成 → 置き換える / 足すを選ぶまで押せない (「＋ 2 編成目」から来たら足す) / 同じ編成なら聞かずに更新
//   ⑥ 打ち間違いの確認は手で入れたダメージだけ・答えのあとに照合し直す / 押した時点の登録が変わっていたら保存しない
//   ⑦ 閉じた・開き直したあとに届いた読み取りは何も変えない / 保存中は閉じない
//   ⑧ 「直す」の 🗑 は 本人のぶんだけ消せる (運営モードでなくても・活動ログ「本人が削除」) / 別の人のぶんは消せない
//   ⑨ ダメージを打つたびに本文を描き直さない (焦点が飛ばない)
// ★ テンプレートリテラルの中の未定義参照は実行しないと出ない — 画面を組み立てる関数なので実行テストが要る
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import '../js/domain/ocr.js';            // globalThis.ocrDomain (読み取りをまとめる)
import '../js/domain/raidBlocks.js';     // globalThis.raidBlocksDomain
import '../js/domain/mockIntake.js';     // globalThis.mockIntakeDomain
import '../js/domain/selfMock.js';       // globalThis.selfMockDomain
import '../js/domain/reservations.js';   // globalThis.reservationsDomain (🗑: 駒で使っているか)
import '../js/domain/decidePlan.js';     // globalThis.decidePlanDomain (🗑: 決定で使っているか)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');

function cut(marker) {
    const i = html.indexOf(marker);
    if (i < 0) { console.error(`NG: ${marker} を切り出せません (目印が変わった?)`); process.exit(2); }
    let paren = 0, bodyStart = -1;
    for (let k = html.indexOf('(', i); k < html.length; k++) {
        if (html[k] === '(') paren++;
        else if (html[k] === ')') { paren--; if (!paren) { bodyStart = html.indexOf('{', k); break; } }
    }
    let d = 0, inStr = null, prev = '';
    for (let k = bodyStart; k < html.length; k++) {
        const ch = html[k];
        if (inStr) { if (ch === inStr && prev !== '\\') inStr = null; }
        else if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
        else if (ch === '{') d++;
        else if (ch === '}') { d--; if (!d) return html.slice(i, k + 1); }
        prev = ch;
    }
    console.error(`NG: ${marker} の終端を判定できません`); process.exit(2);
}
const a0 = html.indexOf('        // ========== 📸 自分の模擬を登録する');
const a1 = html.indexOf('        // ========== ホーム: 得意属性 ==========');
if (a0 < 0 || a1 < a0) { console.error('NG: 📸 自分の模擬を登録する のかたまりを切り出せません'); process.exit(2); }
const SRC = html.slice(a0, a1) + '\n' + cut('        async function _saveMockFor(') + '\n' + cut('        async function _deleteMockFor(');

const PT_ATTRS = [{ key: 'fire', name: '灼熱', icon: './i/f.png' }, { key: 'water', name: '水冷', icon: './i/w.png' }, { key: 'electric', name: '電撃', icon: './i/e.png' }, { key: 'iron', name: '鉄甲', icon: './i/i.png' }, { key: 'wind', name: '風圧', icon: './i/wd.png' }];
const BOSSES = [
    { boss_number: 1, name: 'ストームブリンガー', weakness: 'wind' }, { boss_number: 2, name: 'オベリスク', weakness: 'iron' },
    { boss_number: 3, name: 'アルトアイゼン', weakness: 'fire' }, { boss_number: 4, name: 'クリスタル', weakness: 'electric' }, { boss_number: 5, name: 'ブラックスミス', weakness: 'water' },
];
const BOSS_ATTR = Object.fromEntries(BOSSES.map(b => [b.name, b.weakness]));
const T = (s) => s.split('');
const RESULT = (boss, dmg) => ({ bossName: boss, totalDamage: dmg, characters: null });
const HISTORY = (chars) => ({ bossName: null, totalDamage: null, characters: chars });

function makeEnv(o = {}) {
    const els = new Map();
    let modalOpen = false, bodyHtml = '', bodyWrites = 0;
    const bodyEl = { id: 'smkBody', set innerHTML(v) { bodyHtml = String(v); bodyWrites++; }, get innerHTML() { return bodyHtml; } };
    const el = (id) => {
        if (id === 'smkBody') return bodyEl;
        if (!els.has(id)) els.set(id, { id, style: {}, innerHTML: '', textContent: '', disabled: false, value: '', outerHTML: '',
            focus() { env.focused.push(id); }, select() {}, click() { env.clicked.push(id); },
            classList: { add: (c) => { if (id === 'mySelfMockModal' && c === 'open') modalOpen = true; }, remove: (c) => { if (id === 'mySelfMockModal' && c === 'open') modalOpen = false; }, contains: (c) => id === 'mySelfMockModal' && c === 'open' && modalOpen } });
        return els.get(id);
    };
    const env = {
        _opsMode: !!o.opsMode, PT_ATTRS, MY_TEAM_SLOTS: [1, 2, 3], SLOT_JP: { 1: '①', 2: '②', 3: '③' },
        DC_ATTR_COLORS: Object.fromEntries(PT_ATTRS.map(a => [a.key, '#123456'])),
        escapeHtml: (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        renderTeamSnippet: (team) => `<i class="team">${team.join(',')}</i>`,
        resolveNikkeChar: (n) => ({ canonical: String(n), iconPath: null }),
        fuzzyResolveCharacter: (n) => n,
        mockDamageOf: (r) => Number(r && r.damage_b) || 0,
        getCurrentIdentity: () => env.me,
        showNotification: (m) => { env.toasts.push(String(m)); },
        padConfirm: async (msg, opts) => { env.asked.push({ msg: String(msg), opts }); return env._confirmGate ? env._confirmGate() : env._confirm; },
        padAlert: async (msg) => { env.alerts.push(String(msg)); },
        ensureActiveSeasonLoaded: async () => (env.noSeason ? { season: null, bosses: [] } : { season: { id: 47, metadata: {} }, bosses: BOSSES }),
        _ocrAttackResults: async (files) => { env.ocrCalls.push(files.map(f => f.name)); if (env._ocrGate) await env._ocrGate(); return files.map(f => env.ocrOf[f.name] || null).filter(Boolean); },
        ocrDomain: globalThis.ocrDomain,
        detectPtAttrFromBossName: async (name) => BOSS_ATTR[name] || null,
        openIconPicker: (cur, cb, title, opts) => { env.picker = { cur, cb, title, opts }; },
        _loadTeamSubs: async () => { env.subLoads++; },
        _teamHistCache: [
            { player_id: 7, season_id: 46, attribute: 'wind', characters: T('VWXYZ') },
            { player_id: 7, season_id: 45, attribute: 'wind', characters: T('PQRSU') },   // 前々回 → 使わない
            { player_id: 8, season_id: 46, attribute: 'wind', characters: T('KLMNO') },   // 別の人
        ],
        _teamGroupsFor: (attr) => ({ list: (o.pop || { wind: [{ team: T('ABCDE'), count: 5, mockCount: 3, histCount: 2 }, { team: T('FGHIJ'), count: 2, mockCount: 1, histCount: 1 }] })[attr] || [] }),
        renderMyMocksReadonly: (me) => { env.refreshed.push(['mocks', me?.id]); },
        renderMyNextAction: (me) => { env.refreshed.push(['hero', me?.id]); },
        _invalidateTabRenderCache: (t) => { env.refreshed.push(['tab', t]); },
        opsStore: { get: () => null, invalidate: () => { env.refreshed.push(['ops']); } },
        seasonStore: { get: () => ({ season: { id: 47, metadata: {} }, bosses: BOSSES }) },
        _opsReloadBoardCards: () => { env.refreshed.push(['opsReload']); },
        document: { getElementById: el },
        window: {
            selfMockDomain: globalThis.selfMockDomain, mockIntakeDomain: globalThis.mockIntakeDomain, raidBlocksDomain: globalThis.raidBlocksDomain,
            reservationsDomain: globalThis.reservationsDomain, decidePlanDomain: globalThis.decidePlanDomain,
            matchMedia: () => ({ matches: false }),
            supabaseLoadPlayerDamagesChecked: async (pid) => { env.reads++; if (env._readHook) env._readHook(env.reads); return env.dbOk ? { ok: true, rows: (env.db[pid] || []).map(r => ({ ...r })) } : { ok: false, rows: [] }; },
            supabaseLoadAvailability: async () => env.avail,
            supabaseLoadGrowthSeasons: async () => [{ id: 47, is_active: true, is_test: false, month_key: '2026-12' }, { id: 46, is_active: false, is_test: false, month_key: '2026-11b' }, { id: 45, is_active: false, is_test: false, month_key: '2026-11' }],
            supabaseRegisterOcrCharacters: async (names) => (env._regFail ? { canonical: [] } : { canonical: names.slice() }),
            supabaseSaveMockSubmission: async (pid, attr, opts) => {
                if (env._saveGate) await env._saveGate();
                env.saved.push({ pid, attr, ...opts });
                const list = (env.db[pid] = env.db[pid] || []).filter(r => !(r.attribute === attr && Number(r.slot) === Number(opts.slot)));
                list.push({ attribute: attr, slot: opts.slot, damage_b: opts.damageB, characters: opts.characters, excluded_at: null, updated_at: `u${env.saved.length}` });
                env.db[pid] = list;
                return { slot: opts.slot, redirected: false };
            },
            supabaseDeletePlayerDamageSlot: async (pid, attr, slot, opts = {}) => {
                const hit = (r) => r.attribute === attr && Number(r.slot) === Number(slot) && (r.updated_at ?? null) === opts.updatedAt;
                const n = (env.db[pid] || []).filter(hit).length;
                env.db[pid] = (env.db[pid] || []).filter(r => !hit(r));
                env.deleted.push([pid, attr, slot, opts]);
                return n;
            },
            supabaseLoadReservations: async () => env.resv,
            supabaseGetPublishedPlans: async () => [],
            supabaseLogActivity: async (type, detail, opts) => { env.logs.push({ type, detail, opts }); },
        },
        console,
        me: { id: 7, name: 'ミリン' },
        db: o.db || { 7: [] }, dbOk: true, avail: o.avail || ['h20', 'h21'], resv: [],
        ocrOf: {}, ocrCalls: [], saved: [], deleted: [], logs: [], toasts: [], asked: [], alerts: [], refreshed: [], focused: [], clicked: [],
        reads: 0, subLoads: 0, _confirm: true, _confirmGate: null, _ocrGate: null, _saveGate: null, _readHook: null, picker: null,
        els, body: () => bodyHtml, bodyWrites: () => bodyWrites, isOpen: () => modalOpen,
    };
    const names = ['_opsMode', 'PT_ATTRS', 'MY_TEAM_SLOTS', 'SLOT_JP', 'DC_ATTR_COLORS', 'escapeHtml', 'renderTeamSnippet', 'resolveNikkeChar', 'fuzzyResolveCharacter', 'mockDamageOf',
        'getCurrentIdentity', 'showNotification', 'padConfirm', 'padAlert', 'ensureActiveSeasonLoaded', '_ocrAttackResults', 'ocrDomain', 'detectPtAttrFromBossName', 'openIconPicker',
        '_loadTeamSubs', '_teamHistCache', '_teamGroupsFor', 'renderMyMocksReadonly', 'renderMyNextAction', '_invalidateTabRenderCache', 'opsStore', 'seasonStore', '_opsReloadBoardCards',
        'document', 'window', 'console'];
    const fns = new Function(...names, SRC + `
        return { _smk, openMySelfMock, closeMySelfMock, handleSmkFiles, _smkPickFiles, _smkSave, _smkSetDmg, _smkPickChar, _smkManual, _smkUsePreset, _smkChooseSlot,
            _smkGoAttr, _smkSkip, _smkEdit, _smkDelete, _smkOpenDmg, _smkToggleHow, _smkSyncStatus, _deleteMockFor, _smkOnIdentityChange, _smkDropMode };`)(...names.map(n => env[n]));
    return { env, ...fns };
}
const tick = () => new Promise(r => setTimeout(r, 0));
const files = (...n) => ({ target: { files: n.map(name => ({ name, type: 'image/jpeg' })), value: 'x' } });
const noUndef = (s) => assert.ok(!/undefined|NaN|\[object/.test(s), `未定義参照: ${s.match(/.{40}(undefined|NaN|\[object).{40}/)?.[0]}`);
let passed = 0, failed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed++; console.log(`  ❌ ${name}\n     ${e?.stack || e}`); } }

console.log('📸 自分の模擬を登録する:\n');

await t('★ ① 開く → 2 枚を読む → 確かめる → 保存して次へ (_saveMockFor・本人の保存) → 次の属性 (ボスの順・済んだ属性は飛ばす)', async () => {
    const h = makeEnv({ db: { 7: [{ attribute: 'iron', slot: 1, damage_b: 30, characters: T('ABCDE'), excluded_at: null, updated_at: 'u0' }] } });
    await h.openMySelfMock();
    assert.ok(h.env.isOpen(), 'シートが開かない');
    assert.equal(h._smk.now, 'wind', 'ボスの順でまだの最初 (風圧) が「いま」でない');
    let b = h.env.body();
    noUndef(b);
    assert.deepEqual([...b.matchAll(/class="smk-pc[^"]*" aria-pressed="[a-z]+" onclick="_smkGoAttr\('([a-z]+)'\)"/g)].map(m => m[1]), ['wind', 'iron', 'fire', 'electric', 'water'], '進み具合がボスの順でない');
    assert.ok(/鉄甲<\/b>✓ 30\.0B/.test(b) && /風圧<\/b>● いま/.test(b), '済んだ属性 (✓) と いま の印が無い');
    assert.ok(b.includes('📷 風圧PT の 2 枚を選ぶ') && b.includes('撮り方を見る') && b.includes('✏️ スクショが無い → 手で入力') && b.includes('Discord'), '入口のボタン・撮り方・手で入力・Discord の逃げ道が無い');
    h._smkToggleHow();
    assert.ok(h.env.body().includes('./assets/mock-howto/result.jpg') && h.env.body().includes('./assets/mock-howto/history.jpg'), '撮り方に実際の写真が無い');
    h._smkPickFiles('new');
    assert.deepEqual(h.env.clicked, ['smkFileInput'], '写真選びを開いていない');
    h.env.ocrOf = { r1: RESULT('ストームブリンガー', 25865531810), r2: HISTORY(T('VWXYZ')) };
    await h.handleSmkFiles(files('r1', 'r2'));
    assert.equal(h._smk.phase, 'confirm');
    b = h.env.body();
    noUndef(b);
    assert.ok(b.includes('風圧PT · B1 ストームブリンガー') && b.includes('2 枚を読みました') && b.includes('25.87'), '確かめる画面に属性・ボス・ダメージが無い');
    assert.ok(h.env.els.get('smkStatus').innerHTML.includes('5 人そろいました'), '5 人そろった印が無い');
    assert.equal(h.env.els.get('smkSaveNext').disabled, false, '保存して次へ が押せない');
    assert.ok(b.includes('保存して次へ ▶ 灼熱PT'), '次の属性 (鉄甲は済み → 灼熱) の名前が無い');
    await h._smkSave(true);
    assert.equal(h.env.saved.length, 1);
    assert.deepEqual({ ...h.env.saved[0] }, { pid: 7, attr: 'wind', damageB: 25.86553181, slot: 1, characters: T('VWXYZ'), actorName: null, logNote: null }, '保存の中身 (本人・枠①・logNote なし) が違う');
    assert.equal(h._smk.now, 'fire', '保存して次の属性 (灼熱) へ進まない');
    assert.equal(h._smk.phase, 'pick');
    assert.ok(h.env.body().includes('✅ 風圧PT を 25.87B で登録しました') && h.env.body().includes('📷 灼熱PT の 2 枚を選ぶ'), '登録の知らせ / 次の属性の 📷 が無い');
    assert.deepEqual(h.env.clicked, ['smkFileInput'], '保存のあと写真選びを自動で開いている (iPhone では開けないことがある)');
    assert.ok(h.env.refreshed.some(x => x[0] === 'mocks') && h.env.refreshed.some(x => x[0] === 'hero') && h.env.refreshed.some(x => x[0] === 'tab' && x[1] === 'raid'), 'ホームの 📘・ヒーロー・レイド予定表を描き直していない');
    assert.ok(h.env.isOpen(), '保存して次へ でシートを閉じた');
});

await t('★ ② 結果画面だけ → 「戦闘履歴を 1 枚足す」は前の読み取りと合わせる (読むのは足した 1 枚だけ・前に選んだキャラは残る・手で直したダメージも残る)', async () => {
    const h = makeEnv();
    await h.openMySelfMock();
    h.env.ocrOf = { r1: RESULT('ストームブリンガー', 21400000000), h1: HISTORY(['V', 'W', 'X', 'Y']) };
    await h.handleSmkFiles(files('r1'));
    assert.equal(h._smk.draft.need, 'history');
    let b = h.env.body();
    assert.ok(b.includes('結果画面だけでした') && b.includes('📷 戦闘履歴を 1 枚足す'), '足りない 1 枚の案内が無い');
    assert.equal(h.env.els.get('smkSaveNext').disabled, true, 'キャラが無いのに保存できる');
    assert.ok(h.env.els.get('smkStatus').innerHTML.includes('5 人読めませんでした'), '「？」の案内が無い');
    h._smkSetDmg('21.5');   // 手で直す
    h._smkPickFiles('add');
    await h.handleSmkFiles(files('h1'));
    assert.deepEqual(h.env.ocrCalls, [['r1'], ['h1']], '足すときに前の 1 枚も読み直している (AI の回数が増える)');
    assert.equal(h._smk.draft.files, 2);
    assert.equal(h._smk.draft.attr, 'wind', '前の読み取りのボスが消えた');
    assert.equal(h._smk.draft.damageB, 21.5, '手で直したダメージが読み取りで戻った');
    assert.deepEqual(h._smk.draft.chars, ['V', 'W', 'X', 'Y', ''], '読めた 4 人と「？」1 つになっていない');
    assert.equal(h.env.els.get('smkSaveNext').disabled, true, '4 人で保存できる (5 人そろうまで保存しない)');
    // 「？」を押して選ぶ → 5 人
    h._smkPickChar(4);
    assert.equal(h.env.picker.opts.attr, 'wind', 'ピッカーに属性を渡していない (よく使われるキャラが上に出ない)');
    h.env.picker.cb('Z');
    assert.equal(h.env.els.get('smkSaveNext').disabled, false, '5 人そろっても押せない');
    // 同じキャラを 2 回 → 保存しない
    h._smkPickChar(4); h.env.picker.cb('V');
    assert.equal(h.env.els.get('smkSaveNext').disabled, true, '同じキャラが 2 回でも保存できる');
    assert.ok(h.env.els.get('smkStatus').innerHTML.includes('「V」が 2 回'), '同じキャラ 2 回の案内が無い');
    h._smkPickChar(4); h.env.picker.cb('Z');
    // 足す前に選んだキャラは、足した読み取りで埋まらなかった所へ戻る
    const g = makeEnv();
    await g.openMySelfMock();
    g.env.ocrOf = { r1: RESULT('ストームブリンガー', 21e9), h1: HISTORY(['V', 'W', 'X']) };
    await g.handleSmkFiles(files('r1'));
    g._smkPickChar(0); g.env.picker.cb('Q');
    g._smkPickFiles('add');
    await g.handleSmkFiles(files('h1'));
    assert.deepEqual(g._smk.draft.chars, ['V', 'W', 'X', 'Q', ''], '足す前に選んだキャラが消えた');
});

await t('★ ③ ボス名が読めない / 今回のボスに無い → いま選んでいる属性で受け、属性のチップで直せる (中身は持って行く) / 何も読めなければ前の画面に戻して知らせる', async () => {
    const h = makeEnv();
    await h.openMySelfMock('fire');
    assert.equal(h._smk.now, 'fire');
    h.env.ocrOf = { a: { bossName: '知らないボス', totalDamage: 3e10, characters: T('ABCDE') } };
    await h.handleSmkFiles(files('a'));
    assert.equal(h._smk.draft.attr, 'fire');
    assert.ok(h.env.body().includes('ボス「知らないボス」は今回のボスに見当たりません'), '今回のボスに無いと言っていない');
    h._smkGoAttr('water');
    assert.equal(h._smk.draft.attr, 'water', '属性のチップで直せない');
    assert.deepEqual(h._smk.draft.chars, T('ABCDE'), '属性を直したら中身が消えた');
    assert.equal(h._smk.phase, 'confirm');
    // 撮った属性が「いま」と違う → ボスから決めた属性で受ける (いまを動かす)
    const g = makeEnv();
    await g.openMySelfMock();   // いま = 風圧
    g.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 3e10, characters: T('ABCDE') } };
    await g.handleSmkFiles(files('a'));
    assert.equal(g._smk.draft.attr, 'water'); assert.equal(g._smk.now, 'water');
    assert.ok(g.env.body().includes('選んでいたのは 風圧PT'), '「いま」と違う属性で受けたことを言っていない');
    // 何も読めない
    const k = makeEnv();
    await k.openMySelfMock();
    k.env.ocrOf = { a: { bossName: null, totalDamage: null, characters: null } };
    await k.handleSmkFiles(files('a'));
    assert.equal(k._smk.phase, 'pick'); assert.equal(k._smk.draft, null);
    assert.ok(k.env.body().includes('読み取れませんでした') && k.env.body().includes('手で入力'), '何も読めなかったことと逃げ道を言っていない');
});

await t('★ ④ ✏️ 手で入力: 候補 (前回のあなた → よく使われる編成) を押すと 5 人 / ダメージは B でも桁でも / 打つたびに本文を描き直さない / 活動ログに「本人が手で入力」', async () => {
    const h = makeEnv();
    await h.openMySelfMock();
    h._smkManual();
    assert.equal(h._smk.phase, 'manual');
    assert.equal(h.env.els.get('smkTitle').textContent, '✏️ 模擬を手で入力');
    await tick(); await tick();
    assert.equal(h.env.subLoads, 1, '候補の材料を読んでいない');
    const pre = h.env.els.get('smkPresets').outerHTML;
    noUndef(pre);
    assert.ok(pre.includes('前回のあなた') && pre.includes('2026-11b の凸') && pre.includes('V,W,X,Y,Z'), '前回のあなた (前のレイド・自分・この属性) が無い');
    assert.ok(pre.indexOf('前回のあなた') < pre.indexOf('よく使われる編成') && pre.includes('ユニオン 5 人'), 'よく使われる編成が前回のあなたの後に無い');
    assert.ok(!pre.includes('P,Q,R,S,U') && !pre.includes('K,L,M,N,O'), '前々回・別の人の凸を候補にしている');
    assert.equal(h._smk.presetCache.length, 3, '候補が 3 つでない (前回 1 + よく使われる 2)');
    const writes = h.env.bodyWrites();
    h._smkSetDmg('25,865,531,810');
    assert.equal(h.env.bodyWrites(), writes, 'ダメージを打つたびに本文を描き直している (焦点が飛ぶ)');
    assert.ok(Math.abs(h._smk.draft.damageB - 25.86553181) < 1e-9, '桁のダメージを B にしていない');
    h._smkSetDmg('２５．８７');
    assert.equal(h._smk.draft.damageB, 25.87, '全角の B を読めない');
    assert.equal(h.env.els.get('smkSaveNext').disabled, true, '5 人いないのに押せる');
    h._smkUsePreset(0);
    assert.deepEqual(h._smk.draft.chars, T('VWXYZ'), '候補を押しても 5 人が入らない');
    assert.equal(h.env.els.get('smkSaveNext').disabled, false);
    await h._smkSave(false);
    assert.equal(h.env.saved[0].logNote, '本人が手で入力', '活動ログに「本人が手で入力」を渡していない');
    assert.equal(h.env.saved[0].actorName, null, '本人の保存に代理の印を付けている');
    assert.ok(!h.env.isOpen(), '保存して閉じる で閉じない');
    assert.ok(h.env.toasts.some(m => m.includes('✅ 風圧PT を 25.87B で登録しました')), '閉じたときの知らせが無い');
});

await t('★ ⑤ 同じ属性に別の編成 → 置き換える / 足すを選ぶまで押せない / 「＋ 2 編成目」から来たら足す / 同じ編成なら聞かずに更新', async () => {
    const row = { attribute: 'water', slot: 1, damage_b: 19.8, characters: T('KLMNO'), excluded_at: null, updated_at: 'u0' };
    const h = makeEnv({ db: { 7: [row] } });
    await h.openMySelfMock('water');
    h.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 22e9, characters: T('ABCDE') } };
    await h.handleSmkFiles(files('a'));
    const ask = h.env.els.get('smkAsk').innerHTML;
    noUndef(ask);
    assert.ok(ask.includes('水冷PT はもう登録があります') && ask.includes('第1編成を置き換える') && ask.includes('第2編成として足す'), '置き換える / 足すを聞いていない');
    assert.equal(h.env.els.get('smkSaveNext').disabled, true, '選ぶ前に押せる');
    h._smkChooseSlot(2);
    assert.equal(h.env.els.get('smkSaveNext').disabled, false);
    await h._smkSave(true);
    assert.equal(h.env.saved[0].slot, 2, '足す (枠②) で保存していない');
    // 「＋ 2 編成目」から来たら最初から「足す」
    const g = makeEnv({ db: { 7: [{ ...row }] } });
    await g.openMySelfMock('water', 'add');
    g.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 22e9, characters: T('ABCDE') } };
    await g.handleSmkFiles(files('a'));
    assert.equal(g._smk.draft.slotChoice, 2, '「＋ 2 編成目」から来たのに足すを選んでいない');
    assert.equal(g.env.els.get('smkSaveNext').disabled, false);
    // 同じ編成 → 聞かずに更新
    const k = makeEnv({ db: { 7: [{ ...row }] } });
    await k.openMySelfMock('water');
    k.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 23e9, characters: T('KLMNO') } };
    await k.handleSmkFiles(files('a'));
    assert.ok(k.env.els.get('smkAsk').innerHTML.includes('新しいダメージに更新します'), '同じ編成で更新と言わない');
    await k._smkSave(true);
    assert.equal(k.env.saved[0].slot, 1, '同じ編成の枠に入れていない');
    // 「直す」で開いた枠はその枠に (聞かない)
    const e = makeEnv({ db: { 7: [{ ...row }, { attribute: 'water', slot: 2, damage_b: 18, characters: T('FGHIJ'), excluded_at: null, updated_at: 'u1' }] } });
    await e.openMySelfMock('water', 2);
    assert.ok(e.env.body().includes('水冷PT の 第2編成を直す') && e.env.body().includes('🗑 この模擬を消す'), '「直す」の画面が無い');
    e.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 24e9, characters: T('PQRST') } };
    await e.handleSmkFiles(files('a'));
    assert.ok(e.env.els.get('smkAsk').innerHTML.includes('第2編成を、この中身に直します'));
    await e._smkSave(true);
    assert.equal(e.env.saved[0].slot, 2, '「直す」で開いた枠に入れていない');
});

await t('★ ⑥ 打ち間違いの確認は手で入れたダメージだけ・「直す」なら保存しない・答えを待つ間に閉じたら保存しない / 押した時点の登録が変わっていたら保存しない', async () => {
    const rows = [{ attribute: 'iron', slot: 1, damage_b: 30, characters: T('ABCDE'), excluded_at: null, updated_at: 'u0' }, { attribute: 'fire', slot: 1, damage_b: 28, characters: T('FGHIJ'), excluded_at: null, updated_at: 'u1' }];
    const h = makeEnv({ db: { 7: rows.map(r => ({ ...r })) } });
    await h.openMySelfMock();
    h._smkManual();
    h._smk.draft.chars = T('KLMNO');
    h._smkSetDmg('258');   // 打ち間違い (25.8 のつもり)
    h.env._confirm = false;
    await h._smkSave(true);
    assert.equal(h.env.asked.length, 1, '手で入れた大きく違うダメージを聞いていない');
    assert.ok(h.env.asked[0].msg.includes('258.00B で合っていますか') && h.env.asked[0].msg.includes('真ん中 29.0B'), '確認の文が違う');
    assert.equal(h.env.saved.length, 0, '「直す」を押したのに保存した');
    // 答えを待つ間に閉じた → 保存しない
    let release; h.env._confirmGate = () => new Promise(r => { release = r; });
    const p = h._smkSave(true);
    await tick();
    h._smk.gen++;   // 閉じた (Android の戻る・開き直し と同じ)
    release(true); await p;
    assert.equal(h.env.saved.length, 0, '答えを待つ間に閉じたのに保存した');
    // 読み取りのダメージ (手で直していない) は聞かない
    const g = makeEnv({ db: { 7: rows.map(r => ({ ...r })) } });
    await g.openMySelfMock();
    g.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 258e9, characters: T('KLMNO') } };
    await g.handleSmkFiles(files('a'));
    await g._smkSave(true);
    assert.equal(g.env.asked.length, 0, '読み取ったダメージまで聞いている');
    assert.equal(g.env.saved.length, 1);
    // 押した時点で、同じ属性に運営が別の編成を登録していた → 保存しない (置き換える / 足すを聞き直す)
    const k = makeEnv({ db: { 7: [] } });
    await k.openMySelfMock();
    k.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    await k.handleSmkFiles(files('a'));
    k.env.db[7].push({ attribute: 'wind', slot: 1, damage_b: 20, characters: T('ABCDE'), excluded_at: null, updated_at: 'ops' });
    await k._smkSave(true);
    assert.equal(k.env.saved.length, 0, '開いたあとに変わった登録を上書きした');
    assert.ok(k.env.body().includes('開いたあとに変わりました') && k.env.body().includes('保存していません'), '変わったことを言っていない');
    assert.ok(k.env.els.get('smkAsk').innerHTML.includes('第1編成を置き換える'), '置き換える / 足すを聞き直していない');
    // 「足す (2 つ目)」を選んだあとで、運営が 2 つ目を登録していた → 選んだ番号がまだ選択肢にあっても保存しない (運営の 2 つ目を上書きしない)
    const w = makeEnv({ db: { 7: [{ attribute: 'water', slot: 1, damage_b: 19.8, characters: T('KLMNO'), excluded_at: null, updated_at: 'u0' }] } });
    await w.openMySelfMock('water');
    w.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 22e9, characters: T('ABCDE') } };
    await w.handleSmkFiles(files('a'));
    w._smkChooseSlot(2);
    w.env.db[7].push({ attribute: 'water', slot: 2, damage_b: 21, characters: T('PQRST'), excluded_at: null, updated_at: 'ops2' });
    await w._smkSave(true);
    assert.equal(w.env.saved.length, 0, '選んだあとに運営が登録した 2 つ目を上書きした');
    assert.ok(w.env.body().includes('開いたあとに変わりました'), '変わったことを言っていない');
    // 読めなかった → 保存しない
    const m = makeEnv();
    await m.openMySelfMock();
    m.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    await m.handleSmkFiles(files('a'));
    m.env.dbOk = false;
    await m._smkSave(true);
    assert.equal(m.env.saved.length, 0); assert.ok(m.env.body().includes('いまの登録を読めませんでした'));
});

await t('★ ⑦ 閉じた・開き直したあとに届いた読み取りは何も変えない / 保存中は閉じない・開き直さない / 確かめている途中で閉じるときは聞く', async () => {
    const h = makeEnv();
    await h.openMySelfMock();
    let release; h.env._ocrGate = () => new Promise(r => { release = r; });
    h.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    const p = h.handleSmkFiles(files('a'));
    await tick();
    assert.equal(h._smk.phase, 'reading');
    await h.closeMySelfMock();
    assert.ok(!h.env.isOpen());
    release(); await p;
    assert.equal(h._smk.draft, null, '閉じたあとに届いた読み取りで下書きを作った');
    // 保存中
    const g = makeEnv();
    await g.openMySelfMock();
    g.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    await g.handleSmkFiles(files('a'));
    let rel2; g.env._saveGate = () => new Promise(r => { rel2 = r; });
    const ps = g._smkSave(false);
    await tick(); await tick();
    assert.equal(g._smk.busy, true);
    await g.closeMySelfMock();
    assert.ok(g.env.isOpen(), '保存中に閉じた');
    assert.equal(g.env.asked.length, 0, '保存中なのに「保存していない模擬があります」と聞いた');
    assert.ok(g.env.toasts.some(m => m.includes('保存中です')), '保存中に閉じようとしたときの知らせが無い');
    const nToast = g.env.toasts.length;
    await g.openMySelfMock('fire');
    assert.ok(g.env.toasts.slice(nToast).some(m => m.includes('保存中')), '保存中に開き直せた');
    rel2(); await ps;
    assert.ok(!g.env.isOpen(), '保存して閉じる で閉じない');
    // 確かめている途中で閉じる → 聞く (やめたら閉じない)
    const k = makeEnv();
    await k.openMySelfMock();
    k.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    await k.handleSmkFiles(files('a'));
    k.env._confirm = false;
    await k.closeMySelfMock();
    assert.ok(k.env.isOpen() && k.env.asked.some(a => a.msg.includes('保存していない模擬があります')), '確かめている途中で黙って閉じた');
    k.env._confirm = true;
    await k.closeMySelfMock();
    assert.ok(!k.env.isOpen());
});

await t('★ ⑧ 「直す」の 🗑: 本人のぶんは運営モードでなくても消せる (確認は赤・活動ログ「本人が削除」・ホームを描き直す) / 別の人のぶんは消せない', async () => {
    const row = { attribute: 'fire', slot: 1, damage_b: 28, characters: T('FGHIJ'), excluded_at: null, updated_at: 'u1' };
    const h = makeEnv({ db: { 7: [{ ...row }] } });
    await h.openMySelfMock('fire', 1);
    await h._smkDelete();
    assert.equal(h.env.asked.length, 1);
    assert.ok(h.env.asked[0].opts.danger === true && h.env.asked[0].msg.includes('あなたの 灼熱PT の第1編成 (28.00B・F・G・H・I・J) を消します'), '確認が赤でない / 本人の言い方でない');
    assert.deepEqual(h.env.deleted.map(x => x.slice(0, 3)), [[7, 'fire', 1]], '消していない');
    assert.ok(h.env.logs.some(l => l.type === 'mock_delete' && l.detail.includes('本人が削除') && l.opts.actorName === 'ミリン'), '活動ログに「本人が削除」が無い');
    assert.ok(h.env.refreshed.some(x => x[0] === 'mocks'), 'ホームの 📘 を描き直していない');
    assert.equal(h._smk.edit, null); assert.equal(h._smk.phase, 'pick');
    assert.ok(h.env.body().includes('🗑 灼熱PT の 第1編成を消しました'), '消した知らせが無い');
    // 別の人のぶん (運営モードでない) → 何もしない
    const g = makeEnv({ db: { 8: [{ ...row }] } });
    const r = await g._deleteMockFor(8, 'fire', 1, { name: 'だれか', damageB: 28, team: T('FGHIJ') });
    assert.equal(r.deleted, false); assert.equal(g.env.deleted.length, 0); assert.equal(g.env.asked.length, 0);
    // 運営が直していた (中身が違う) → 消さない
    const k = makeEnv({ db: { 7: [{ ...row }] } });
    await k.openMySelfMock('fire', 1);
    k.env.db[7][0] = { ...row, damage_b: 31, updated_at: 'u9' };
    await k._smkDelete();
    assert.equal(k.env.deleted.length, 0, '中身が変わっていたのに消した');
    assert.ok(k.env.alerts.some(a => a.includes('運営が直した・別の端末で直した')), '本人向けの言い方で「変わった」と言っていない');
    assert.equal(k._smk.phase, 'pick');
    // 運営モードの人が自分のぶんをホームのシートから消す (2026-12-08 から運営のホームにも同じカード): 本人の道 (言い方「あなたの…」・ホームを描き直す) — opts.self
    const o = makeEnv({ db: { 7: [{ ...row }] }, opsMode: true });
    await o.openMySelfMock('fire', 1);
    await o._smkDelete();
    assert.ok(o.env.asked.length === 1 && o.env.asked[0].msg.includes('あなたの 灼熱PT の第1編成'), '運営モードの本人がシートから消すのに運営の言い方になった');
    assert.deepEqual(o.env.deleted.map(x => x.slice(0, 3)), [[7, 'fire', 1]]);
    assert.ok(o.env.refreshed.some(x => x[0] === 'mocks'), '運営モードの本人なのにホームを描き直していない (_smkAfterChange を通っていない)');
    assert.ok(o.env.logs.some(l => l.type === 'mock_delete' && l.detail.includes('本人が削除')), '運営モードの本人の活動ログが「本人が削除」でない');
    // 同じ人でも 📸 の表など (opts.self なし) から消すのは今までどおり運営の道
    const q = makeEnv({ db: { 7: [{ ...row }] }, opsMode: true });
    await q._deleteMockFor(7, 'fire', 1, { name: 'ミリン', damageB: 28, team: T('FGHIJ') });
    assert.ok(q.env.asked.length === 1 && q.env.asked[0].msg.includes('ミリン さんの 灼熱PT 編成①') && !q.env.asked[0].msg.includes('あなたの'), 'opts.self なしなのに本人の言い方になった');
});

await t('⑨ 飛ばす: 編成が無い属性を飛ばすと次の属性へ・全部済む (か飛ばす) と「そろいました」/ シーズンが無い・読めないときの画面', async () => {
    const h = makeEnv();
    await h.openMySelfMock();
    for (let i = 0; i < 5; i++) h._smkSkip();
    assert.equal(h._smk.now, null);
    assert.ok(h.env.body().includes('登録できる属性は全部見ました (飛ばした: 風圧PT・鉄甲PT・灼熱PT・電撃PT・水冷PT)'), '飛ばした属性の一覧が無い');
    const g = makeEnv(); g.env.noSeason = true;
    await g.openMySelfMock();
    assert.ok(g.env.body().includes('シーズンが始まっていません'));
    const k = makeEnv(); k.env.dbOk = false;
    await k.openMySelfMock();
    assert.ok(k.env.body().includes('いまの模擬を読めませんでした') && k.env.body().includes('もう一度読み込む'));
    // 名乗っていない
    const m = makeEnv(); m.env.me = null;
    await m.openMySelfMock();
    assert.ok(!m.env.isOpen() && m.env.toasts.some(x => x.includes('名乗って')));
});

await t('★ ⑩ (Codex 監査) 名乗り直したらシートを閉じる・読み取りの途中なら届いても何も変えない / 名乗りが違えば保存しない / 開いていないときは _smk に触らない', async () => {
    const h = makeEnv();
    h._smkOnIdentityChange();   // 開いていない → 何もしない
    assert.equal(h._smk.gen, 0, '開いていないのに世代を進めた');
    await h.openMySelfMock();
    let release; h.env._ocrGate = () => new Promise(r => { release = r; });
    h.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    const p = h.handleSmkFiles(files('a'));
    await tick();
    const g0 = h._smk.gen;
    h.env.me = { id: 8, name: 'べつのひと' };
    h._smkOnIdentityChange();
    assert.ok(!h.env.isOpen(), '名乗り直したのに前の人のシートが開いたまま');
    assert.ok(h._smk.gen > g0, '世代を進めていない');
    release(); await p;
    assert.equal(h._smk.draft, null, '名乗り直したあとに届いた読み取りで下書きを作った');
    // 受け口を通らずに名乗りが変わっていた → 保存しない
    const k = makeEnv();
    await k.openMySelfMock();
    k.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    await k.handleSmkFiles(files('a'));
    k.env.me = { id: 8, name: 'べつのひと' };
    await k._smkSave(true);
    assert.equal(k.env.saved.length, 0, '名乗りが違うのに前の人へ保存した');
    assert.ok(k.env.body().includes('名乗りが変わりました'), '名乗りが変わったことを言っていない');
});

await t('★ ⑪ (Codex 監査) 「直す」で開いた枠を、運営が別の中身に直していた → 保存しない (上書きしない)', async () => {
    const row2 = { attribute: 'water', slot: 2, damage_b: 18, characters: T('FGHIJ'), excluded_at: null, updated_at: 'u1' };
    const h = makeEnv({ db: { 7: [{ attribute: 'water', slot: 1, damage_b: 19.8, characters: T('KLMNO'), excluded_at: null, updated_at: 'u0' }, { ...row2 }] } });
    await h.openMySelfMock('water', 2);
    h.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 24e9, characters: T('PQRST') } };
    await h.handleSmkFiles(files('a'));
    h.env.db[7] = h.env.db[7].map(r => r.slot === 2 ? { ...r, damage_b: 26, characters: T('UVWXY'), updated_at: 'ops' } : r);
    await h._smkSave(true);
    assert.equal(h.env.saved.length, 0, '運営が直した枠を上書きした');
    assert.ok(h.env.body().includes('開いたあとに変わりました'), '変わったことを言っていない');
    // 変わっていなければ保存できる
    const g = makeEnv({ db: { 7: [{ ...row2 }] } });
    await g.openMySelfMock('water', 2);
    g.env.ocrOf = { a: { bossName: 'ブラックスミス', totalDamage: 24e9, characters: T('PQRST') } };
    await g.handleSmkFiles(files('a'));
    await g._smkSave(false);
    assert.equal(g.env.saved.length, 1); assert.equal(g.env.saved[0].slot, 2);
});

await t('★ ⑫ (Codex 監査) キャラが 1〜4 人だけ読めた → 「戦闘履歴を 1 枚足す」が出て、足すと前の読み取りと合わせる / PC で 1 枚落とすと足す・2 枚なら読み直す', async () => {
    const h = makeEnv();
    await h.openMySelfMock();
    h.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLM') }, b: HISTORY(T('KLMNO')) };
    await h.handleSmkFiles(files('a'));
    assert.equal(h._smk.draft.need, null);
    assert.ok(h.env.body().includes("_smkPickFiles('add')") && h.env.body().includes('戦闘履歴を 1 枚足す'), '一部だけ読めたのに 1 枚足せない');
    assert.equal(h._smkDropMode({ target: { files: [{ name: 'b' }] } }), 'add', '1 枚落としたのに読み直す');
    assert.equal(h._smkDropMode({ target: { files: [{ name: 'b' }, { name: 'c' }] } }), 'new', '2 枚 (新しい組) なのに足す');
    h._smkPickFiles('add');
    await h.handleSmkFiles(files('b'));
    assert.deepEqual(h.env.ocrCalls.at(-1), ['b'], '足した 1 枚だけを読んでいない');
    assert.deepEqual(h._smk.draft.chars, T('KLMNO'), '前の読み取りと合わせていない');
    assert.equal(h._smk.draft.damageB, 25, 'ダメージを引き継いでいない');
    // 5 人そろっていれば読み直す (足さない)
    assert.equal(h._smkDropMode({ target: { files: [{ name: 'b' }] } }), 'new');
    // 別の模擬の画像を足した → 混ぜない (前の読み取りのまま・理由を言う)
    for (const [img, word] of [[HISTORY(T('ABCDE')), '顔ぶれが合いません'], [{ bossName: 'ブラックスミス', totalDamage: 30e9, characters: null }, 'ボスが違います'], [{ bossName: null, totalDamage: 30e9, characters: T('KLMNO') }, 'TOTAL DAMAGE が前の画像と違います'], [HISTORY(T('XY')), 'キャラが少ししか読めず']]) {
        const g = makeEnv();
        await g.openMySelfMock();
        g.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLM') }, x: img };
        await g.handleSmkFiles(files('a'));
        const before = JSON.stringify(g._smk.draft), res0 = g._smk.results.length;
        g._smkPickFiles('add');
        await g.handleSmkFiles(files('x'));
        assert.equal(JSON.stringify(g._smk.draft), before, `別の模擬の画像を混ぜた (${word})`);
        assert.equal(g._smk.results.length, res0, '読み取りの控えに足した');
        assert.equal(g._smk.phase, 'confirm');
        assert.ok(g.env.body().includes(word) && g.env.body().includes('前の読み取りのままです'), `理由を言っていない (${word})`);
    }
    // 戦闘履歴だけ (ボス未読) → 結果画面を足すと、結果画面のボスで属性を決め直す (止めない)
    const v = makeEnv();
    await v.openMySelfMock();   // いまは風圧
    v.env.ocrOf = { h: HISTORY(T('KLMNO')), r: RESULT('ブラックスミス', 22e9) };
    await v.handleSmkFiles(files('h'));
    assert.equal(v._smk.draft.attr, 'wind'); assert.equal(v._smk.draft.need, 'result');
    v._smkPickFiles('add');
    await v.handleSmkFiles(files('r'));
    assert.equal(v._smk.draft.attr, 'water', '結果画面のボスで属性を決め直していない');
    assert.equal(v._smk.draft.damageB, 22); assert.deepEqual(v._smk.draft.chars, T('KLMNO'));
});

await t('★ ⑬ (Codex 監査) 名前の確かめ (マスタ) に失敗したらキャラ無しで保存しない', async () => {
    const h = makeEnv();
    await h.openMySelfMock();
    h.env.ocrOf = { a: { bossName: 'ストームブリンガー', totalDamage: 25e9, characters: T('KLMNO') } };
    await h.handleSmkFiles(files('a'));
    h.env._regFail = true;
    await h._smkSave(true);
    assert.equal(h.env.saved.length, 0, 'キャラ無しで保存した');
    assert.ok(h.env.body().includes('キャラの名前を確かめられませんでした'), '理由を言っていない');
    assert.equal(h._smk.busy, false);
    h.env._regFail = false;
    await h._smkSave(true);
    assert.equal(h.env.saved.length, 1); assert.deepEqual(h.env.saved[0].characters, T('KLMNO'));
});

await t('★ ⑭ (2026-12-08) 5 属性そろった人の「＋ 別の編成を足す」: 属性を付けずに 2 枚を選べる・属性はボス名から・読めなければ上の属性で選ぶ・番号はカードと同じ「第N編成」', async () => {
    const R = (attribute, slot, dmg, chars) => ({ attribute, slot, damage_b: dmg, characters: T(chars), excluded_at: null, updated_at: `u-${attribute}${slot}` });
    const five = () => [R('wind', 1, 20, 'ABCDE'), R('iron', 1, 21, 'FGHIJ'), R('fire', 1, 22, 'KLMNO'), R('electric', 1, 23, 'PQRST'), R('water', 1, 24, 'UVWXY')];
    const h = makeEnv({ db: { 7: five() }, avail: ['h09'] });
    await h.openMySelfMock();
    assert.equal(h._smk.now, null, '「次はこの属性」を開いた');
    const b = h.env.body();
    noUndef(b);
    assert.ok(b.includes('5 属性そろいました') && b.includes('📷 足したい編成の 2 枚を選ぶ') && b.includes('属性はボス名から読み取ります'), '別の編成を足す入口が無い');
    assert.ok(!b.includes('aria-pressed="true"'), '特定の属性を「いま」にしている');
    assert.ok(!b.includes('「直す」から'), '古い言い方 (「直す」から) が残っている');
    h._smkPickFiles('new');
    assert.deepEqual(h.env.clicked, ['smkFileInput'], '属性が無いとスクショを選べない');
    // ボス名から属性 (鉄甲) → 同じ属性に別の編成 → 「第1編成を置き換える / 第2編成として足す」
    h.env.ocrOf = { a: RESULT('オベリスク', 26e9), b: HISTORY(['Z', 'Y1', 'Y2', 'Y3', 'Y4']) };
    await h.handleSmkFiles(files('a', 'b'));
    assert.equal(h._smk.draft.attr, 'iron', 'ボス名から属性を決めていない');
    const ask = h.env.els.get('smkAsk').innerHTML;
    assert.ok(ask.includes('第1編成を置き換える') && ask.includes('第2編成として足す'), '置き換える / 足すを「第N編成」で聞いていない');
    h._smkChooseSlot(2);
    await h._smkSave(true);
    assert.deepEqual([h.env.saved[0].attr, h.env.saved[0].slot], ['iron', 2], '足す (鉄甲の第2編成) で保存していない');
    assert.equal(h._smk.now, null, '保存のあとに特定の属性へ進んだ');
    assert.ok(h.env.body().includes('📷 足したい編成の 2 枚を選ぶ') && h.env.body().includes('鉄甲PT を 26.00B で登録しました'), '保存のあと、続けて足す入口に戻らない');
    // ボス名が読めない → 属性は決めない (当てずっぽうにしない)・押せない → 上の属性を押すと決まる
    h.env.ocrOf = { c: { bossName: null, totalDamage: 27e9, characters: T('abcde') } };
    await h.handleSmkFiles(files('c'));
    assert.equal(h._smk.draft.attr, null, '読めないのに属性を決めた');
    assert.ok(h.env.body().includes('属性が決まりませんでした'), '属性を選ぶように言っていない');
    assert.equal(h.env.els.get('smkSaveNext').disabled, true, '属性が無いのに保存できる');
    h._smkGoAttr('fire');
    assert.equal(h._smk.draft.attr, 'fire');
    h._smkChooseSlot(2);
    await h._smkSave(false);
    assert.deepEqual([h.env.saved[1].attr, h.env.saved[1].slot], ['fire', 2], '選んだ属性で保存していない');
    // 今回のボスに無いボス名 → そう言う
    const u = makeEnv({ db: { 7: five() } });
    await u.openMySelfMock();
    u.env.ocrOf = { a: { bossName: 'ナゾノボス', totalDamage: 20e9, characters: T('abcde') } };
    await u.handleSmkFiles(files('a'));
    assert.ok(u._smk.draft.attr === null && u.env.body().includes('ボス「ナゾノボス」は今回のボスに見当たりません'), '見当たらないボスを言っていない');
    // 手で入力は属性を選んでから (属性が無いままでは開かない)
    const m = makeEnv({ db: { 7: five() } });
    await m.openMySelfMock();
    m._smkManual();
    assert.equal(m._smk.phase, 'pick', '属性が無いのに手で入力を開いた');
    // どの属性も 3 つ → 足す入口は出さない
    const full = ['wind', 'iron', 'fire', 'electric', 'water'].flatMap((a, i) => [1, 2, 3].map(n => R(a, n, 20 + n, `${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i * 5]}${n}xyz`)));
    const f = makeEnv({ db: { 7: full } });
    await f.openMySelfMock();
    assert.ok(f.env.body().includes('どの属性も 3 つ登録済み') && !f.env.body().includes('足したい編成'), '15 編成なのに足す入口を出した');
    // 枠が飛んでいる (① を消して ② だけ) → 「第2編成を直す」(並び順の「1 つ目」と言わない)
    const g = makeEnv({ db: { 7: [R('water', 2, 18, 'FGHIJ')] } });
    await g.openMySelfMock('water');
    assert.ok(g.env.body().includes('第2編成') && !g.env.body().includes('第1編成') && !g.env.body().includes('つ目'), '一覧の番号が実際の枠でない');
    await g.openMySelfMock('water', 2);
    assert.ok(g.env.body().includes('水冷PT の 第2編成を直す'), '「直す」の番号が実際の枠でない');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
