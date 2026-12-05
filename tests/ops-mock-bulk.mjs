// ============================================================================
// ✏️ まとめて入力 (1 人 5 属性・第46期メモ §3・2026-11-08) の実行テスト
//   node tests/ops-mock-bulk.mjs
// ----------------------------------------------------------------------------
// index.html から openOpsMockBulk / _mkbRender / _mkbPick / _mkbSetDmg / _mkbAddRow / handleOpsMockBulkSave / _mkbNext / closeOpsMockBulk と
// _saveMockFor を切り出し、通信 (人気編成の材料・前のシーズン・保存) と DOM だけをスタブにして実際に走らせる。
// 守るのは: ① 名前で開くと その人の 5 属性がボスの順に・いまの登録が入った状態で描け、プリセット (人気 → 前回の自分) が読み込みのあとに並ぶ
//          ② プリセットを押すと 5 枠に入る / 被るプリセット (別の属性の編成とも・同じ属性の 2 編成目とも) は選べない
//          ③ まとめて保存 = 変えた枠だけ・ダメージのある枠だけ を属性の順に 1 つずつ _saveMockFor (キャラはマスタで正規化) → 失敗した枠はそのまま残る
//          ④ 保存中は閉じられない・二重に押せない ⑤ 待っている間に別の人を開いたら古い読み込みの結果で上書きしない ⑥ 次の人は表の並び
// ★ テンプレートリテラルの中の未定義参照は実行しないと出ない — 画面を組み立てる関数なので実行テストが要る
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import '../js/domain/raidBlocks.js';      // globalThis.raidBlocksDomain
import '../js/domain/mockIntake.js';      // globalThis.mockIntakeDomain
import '../js/domain/reservations.js';    // globalThis.reservationsDomain (🗑 模擬を消す: 駒で使っているか)
import '../js/domain/decidePlan.js';      // globalThis.decidePlanDomain (🗑 模擬を消す: 決定で使っているか)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function cut(marker) {
    const i = html.indexOf(marker);
    if (i < 0) { console.error(`NG: ${marker} を index.html から切り出せませんでした (目印が変わった?)`); process.exit(2); }
    let paren = 0, bodyStart = -1;
    for (let k = html.indexOf('(', i); k < html.length; k++) {
        if (html[k] === '(') paren++;
        else if (html[k] === ')') { paren--; if (paren === 0) { bodyStart = html.indexOf('{', k); break; } }
    }
    let depth = 0, inStr = null, prev = '';
    for (let k = bodyStart; k < html.length; k++) {
        const ch = html[k];
        if (inStr) { if (ch === inStr && prev !== '\\') inStr = null; }
        else if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
        else if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return html.slice(i, k + 1); }
        prev = ch;
    }
    console.error(`NG: ${marker} の終端を判定できませんでした`); process.exit(2);
}
const a0 = html.indexOf('        // ========== ✏️ まとめて入力 (1 人 5 属性'), a1 = html.indexOf('        // ========== 👥 メンバー状況ボード');
assert.ok(a0 > 0 && a1 > a0, 'まとめて入力の本体を切り出せない');
// 🗑 模擬を消す (2026-12-05): 消す本体 _deleteMockFor と 手で入力のシートの入口 handleMyDmgPreviewDelete も本物を切り出す。
//   シートの状態 (_myDmgPreviewData) と閉じる関数は index.html では別の所にあるので、ここで同じ形を置く
const SRC = html.slice(a0, a1) + '\n' + cut('        async function _saveMockFor(') + '\n' + cut('        async function _deleteMockFor(') + '\n'
    + 'let _myDmgPreviewData = null; function closeMyDmgPreviewModal() { _myDmgPreviewData = null; document.__sheetClosed = (document.__sheetClosed || 0) + 1; }\n'
    + 'function __setPreview(d) { _myDmgPreviewData = d; } function __getPreview() { return _myDmgPreviewData; }\n'
    // ✏️ 手で入力の枠の切り替え (2026-12-05): シートを開く _opsMockManual と 枠・属性の切り替えも本物を切り出す。描画 (openMyDmgPreviewModal) は数えるだけ
    + 'let __previewRenders = 0; function openMyDmgPreviewModal() { __previewRenders++; } function __getRenders() { return __previewRenders; }\n'
    + cut('        function _opsMockManual(') + '\n' + cut('        function handleMyDmgPreviewPickSlot(') + '\n' + (html.match(/^\s*const _myDmgPreviewKey = .*$/m) || [''])[0] + '\n'
    + cut('        function _myDmgPreviewStash(') + '\n' + cut('        function _myDmgPreviewLoad(') + '\n' + cut('        function _myDmgPreviewRegistered(') + '\n' + cut('        function handleMyDmgPreviewPickAttr(') + '\n'
    + cut('        async function handleMyDmgPreviewDelete(');

const PT_ATTRS = [{ key: 'fire', name: '灼熱' }, { key: 'water', name: '水冷' }, { key: 'electric', name: '電撃' }, { key: 'iron', name: '鉄甲' }, { key: 'wind', name: '風圧' }];
const T = (s) => s.split('');
function makeEnv(o = {}) {
    const els = new Map();
    let bodyHtml = '', open = false;
    const el = (id) => {
        if (!els.has(id)) els.set(id, { id, style: {}, textContent: '', innerHTML: '', hidden: false, disabled: false, value: '', offsetParent: {}, dataset: {},
            addEventListener: (type, fn) => { (env.handlers[type] = env.handlers[type] || []).push(fn); }, focus: () => { env.focused.push('#' + id); }, select: () => {},
            classList: { add: (c) => { if (id === 'opsMockBulkModal' && c === 'open') open = true; }, remove: (c) => { if (id === 'opsMockBulkModal' && c === 'open') open = false; }, contains: (c) => id === 'opsMockBulkModal' && c === 'open' && open } });
        return els.get(id);
    };
    const bodyEl = { id: 'opsMockBulkBody', style: {}, set innerHTML(v) { bodyHtml = String(v); }, get innerHTML() { return bodyHtml; } };
    els.set('opsMockBulkBody', bodyEl);
    const inputs = {};   // [data-mkb-dmg="attr:i"] の value (焦点の確認用)
    const players = o.players || [
        { id: 1, name: 'ミリン', availableSlots: ['h17', 'h18', 'h19', 'h20'], loadoutsByAttr: { fire: [{ slot: 1, dmgB: 37.8, team: T('ABCDE') }], water: [{ slot: 1, dmgB: 32.9, team: T('FGHIJ') }] } },
        { id: 2, name: '銀狐', availableSlots: ['h17', 'h21'], loadoutsByAttr: {} },
        { id: 3, name: '書庫', archived: true, availableSlots: [], loadoutsByAttr: {} },
    ];
    const bosses = [
        { boss_number: 1, name: 'オベリスク', weakness: 'iron' }, { boss_number: 2, name: 'クリスタル', weakness: 'electric' },
        { boss_number: 3, name: 'アルトアイゼン', weakness: 'fire' }, { boss_number: 4, name: 'ビッグアームズ', weakness: 'wind' }, { boss_number: 5, name: 'ブラックスミス', weakness: 'water' },
    ];
    const pop = o.pop || {
        iron: [{ team: T('KLMNO'), count: 5, mockCount: 3, histCount: 2 }, { team: T('AXYZW'), count: 2, mockCount: 1, histCount: 1 }],   // 2 つ目は 灼熱の編成の A と被る
        water: [{ team: T('FGHIJ'), count: 4, mockCount: 4, histCount: 0 }],   // いまの水冷の編成と同じ
    };
    const saved = [], reg = [], toasts = [], loads = [], reloads = [];
    const env = {
        _opsMode: true,
        PT_ATTRS, SLOT_JP: { 1: '①', 2: '②', 3: '③' }, MY_TEAM_SLOTS: [1, 2, 3],
        _MK_ATTR_CSS: Object.fromEntries(PT_ATTRS.map(a => [a.key, { bg: `var(--attr-${a.key}-bg)`, deep: `var(--attr-${a.key}-deep)` }])),
        escapeHtml: (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        _charIconHtml: (name) => `<i>${name}</i>`,
        // 本物と同じ形: 画像パスはマスタに無ければ null (解決できない凸は丸ごと捨てる)・名前はそのまま
        resolveNikkeChar: (s) => { const m = /\/w(\d)\.webp$/.exec(String(s)); if (m) return { canonical: 'W' + m[1], iconPath: s }; return String(s).includes('/') ? null : { canonical: String(s), iconPath: null }; },
        fuzzyResolveCharacter: (n) => n,
        _mockIntake: { order: [1, 2], players },
        opsStore: { get: () => (o.noBoard ? null : { season: { id: 46, metadata: {} }, players, bosses }), load: async () => { throw new Error('no'); }, invalidate: () => { env.invalidated++; } },
        showNotification: (m) => { toasts.push(m); },
        // アプリの確認 (padConfirm) は Promise を返す。_confirmGate があれば答えを手で返す (待つ間に画面を動かす試験)
        padConfirm: async (msg) => { env.asked.push(String(msg)); return env._confirmGate ? env._confirmGate() : env._confirm; },
        getCurrentIdentity: () => ({ id: 7, name: '運営A' }),
        _loadTeamSubs: (force) => { loads.push(force); return env._loadGate ? env._loadGate() : Promise.resolve([]); },
        _teamHistCache: [
            { player_id: 1, season_id: 45, attribute: 'wind', characters: ['./p/w1.webp', './p/w2.webp', './p/w3.webp', './p/w4.webp', './p/w5.webp'] },
            { player_id: 1, season_id: 45, attribute: 'iron', characters: ['./p/w1.webp', './p/zz.webp', './p/w3.webp', './p/w4.webp', './p/w5.webp'] },   // 解決できない 1 人 → 使わない
            { player_id: 1, season_id: 44, attribute: 'wind', characters: ['./p/w6.webp', './p/w7.webp', './p/w8.webp', './p/w9.webp', './p/w1.webp'] },   // 前々回 → 使わない
            { player_id: 2, season_id: 45, attribute: 'wind', characters: ['./p/w6.webp', './p/w7.webp', './p/w8.webp', './p/w9.webp', './p/w1.webp'] },   // 別の人
        ],
        _teamGroupsFor: (attr) => ({ total: 0, list: pop[attr] || [] }),
        openIconPicker: (cur, cb, title, opts) => { env.picker = { cur, cb, title, opts }; },
        _opsReloadBoardCards: () => { reloads.push(1); },
        // 🗑 模擬を消す: DB の模擬の行 (人ごと) / 読めるか / 消した記録 / 活動ログ / アプリのお知らせ (padAlert)
        padAlert: async (msg) => { env.alerts.push(String(msg)); },
        mockDamageOf: (row) => Number(row && row.damage_b) || 0,
        dbMocks: o.dbMocks || { 1: [{ attribute: 'fire', slot: 1, damage_b: 37.8, characters: T('ABCDE'), excluded_at: null, updated_at: '2026-12-05T01:00:00+00:00' }, { attribute: 'water', slot: 1, damage_b: 32.9, characters: T('FGHIJ'), excluded_at: null, updated_at: '2026-12-05T01:00:01+00:00' }] },
        dbReadOk: true, deleted: [], logs: [], alerts: [], resv: [], pubs: [], delOpts: [], _beforeDelete: null,
        document: {
            getElementById: el,
            querySelector: (sel) => {
                const pre = /\[data-mkb-pre="([a-z]+):(\d+)"\]/.exec(sel);
                if (pre) { const k = `${pre[1]}:${pre[2]}`; return bodyHtml.includes(`data-mkb-pre="${k}"`) ? { focus() { env.focused.push('pre:' + k); } } : null; }
                const m = /\[data-mkb-dmg="([a-z]+):(\d+)"\]/.exec(sel); if (!m) return null; const k = `${m[1]}:${m[2]}`;
                return { get value() { return inputs[k] || ''; }, set value(v) { inputs[k] = String(v); }, disabled: false, focus() { env.focused.push(k); }, select() {}, setSelectionRange(a, b) { env.caret = [k, a, b]; } };
            },
            get activeElement() { return env.active || null; },
        },
        window: {
            mockIntakeDomain: globalThis.mockIntakeDomain, raidBlocksDomain: globalThis.raidBlocksDomain,
            reservationsDomain: globalThis.reservationsDomain, decidePlanDomain: globalThis.decidePlanDomain,
            supabaseLoadPlayerDamagesChecked: async (pid) => { env.reads++; if (env._readGate) await env._readGate(env.reads); return env.dbReadOk ? { ok: true, rows: (env.dbMocks[pid] || []).map(r => ({ ...r })) } : { ok: false, rows: [] }; },
            // 本物と同じ形: opts.updatedAt を渡すと「更新時刻も同じ行だけ」消して、消した行の数を返す (0 = 消していない)
            supabaseDeletePlayerDamageSlot: async (pid, attr, slot, opts = {}) => {
                if (env._deleteFail) throw new Error('通信が切れました');
                if (env._beforeDelete) env._beforeDelete();
                const hit = (r) => r.attribute === attr && Number(r.slot) === Number(slot) && (!('updatedAt' in opts) || (r.updated_at ?? null) === opts.updatedAt);
                const n = (env.dbMocks[pid] || []).filter(hit).length;
                if (n) env.deleted.push([pid, attr, slot]);
                env.dbMocks[pid] = (env.dbMocks[pid] || []).filter(r => !hit(r));
                env.delOpts.push(opts);
                return n;
            },
            supabaseLoadReservations: async () => env.resv,
            supabaseGetPublishedPlans: async () => env.pubs,
            supabaseLogActivity: async (type, detail, opts) => { env.logs.push({ type, detail, opts }); },
            matchMedia: () => ({ matches: !!env.fine }),
            supabaseLoadGrowthSeasons: async () => [{ id: 46, is_active: true, is_test: false, month_key: '2026-12' }, { id: 47, is_active: false, is_test: true, month_key: '2026-12t' }, { id: 45, is_active: false, is_test: false, month_key: '2026-11' }, { id: 44, is_active: false, is_test: false, month_key: '2026-10' }],
            supabaseRegisterOcrCharacters: async (names) => { reg.push(names.slice()); return { canonical: names.map(n => n + '!') }; },
            supabaseSaveMockSubmission: async (pid, attr, opts) => { if (env._saveGate) await env._saveGate(attr); if (env._failAttr === attr) throw new Error(`${attr} だめ`); saved.push({ pid, attr, ...opts });
                if (env._redirectRule) { const r = env._redirectRule(attr, opts, saved.length); if (r) return { slot: r }; }
                return { slot: env._redirectTo && attr === env._redirectAttr ? env._redirectTo : opts.slot }; },
        },
        console,
        handlers: {}, active: null, fine: !!o.fine, caret: null,
        saved, reg, toasts, loads, reloads, inputs, els, focused: [], invalidated: 0, _confirm: true, _confirmGate: null, asked: [], _failAttr: null, _loadGate: null, _saveGate: null, _redirectTo: null, _redirectAttr: null,
        reads: 0, _readGate: null, _deleteFail: false,
        body: () => bodyHtml, isOpen: () => open,
    };
    const names = ['_opsMode', 'PT_ATTRS', 'SLOT_JP', 'MY_TEAM_SLOTS', '_MK_ATTR_CSS', 'escapeHtml', '_charIconHtml', 'resolveNikkeChar', 'fuzzyResolveCharacter', '_mockIntake', 'opsStore',
        'showNotification', 'padConfirm', 'getCurrentIdentity', '_loadTeamSubs', '_teamHistCache', '_teamGroupsFor', 'openIconPicker', '_opsReloadBoardCards', 'document', 'window', 'console',
        'padAlert', 'mockDamageOf'];
    const fns = new Function(...names, SRC + '\nreturn { _mkb, openOpsMockBulk, closeOpsMockBulk, _mkbRender, _mkbPick, _mkbPickChar, _mkbSetDmg, _mkbAddRow, _mkbNext, _mkbNextId, handleOpsMockBulkSave, _mkbFlatRows, _mkbPresetsOf, _mkbEnter, _mkbChooseKey, _mkbFixDmg, _mkbSearch, _mkbGoto, _mkbSaveNext, _mkbSideRender, _mkbFocusFirst, _mkbDelete, _deleteMockFor, handleMyDmgPreviewDelete, _opsMockManual, handleMyDmgPreviewPickSlot, handleMyDmgPreviewPickAttr, __getRenders, __setPreview, __getPreview };')(...names.map(n => env[n]));
    return { env, ...fns };
}
const tick = () => new Promise(r => setTimeout(r, 0));
let passed = 0, failed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (e) { failed++; console.log(`  ❌ ${name}\n     ${e?.stack || e}`); } }

await t('① 開く: 5 属性がボスの順・いまの登録が入っている・「のみ」と 〆 の札・読み込みのあとにプリセット (人気 → 前回の自分・解決できない凸と前々回と別の人は使わない)', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    assert.ok(h.env.isOpen(), 'モーダルが開かない');
    assert.equal(h.env.els.get('opsMockBulkTitle').textContent, '✏️ ミリン の模擬 (5 属性)');
    const b = h.env.body();
    assert.deepEqual([...b.matchAll(/data-mkb-attr="([a-z]+)"/g)].map(m => m[1]), ['iron', 'electric', 'fire', 'wind', 'water'], 'ボスの順でない');
    assert.ok(/B1 鉄甲PT<\/span><small>vs オベリスク<\/small>/.test(b) && /B5 水冷PT<\/span><small>vs ブラックスミス/.test(b), 'ボスの見出し');
    assert.ok(b.includes('D 夕方 のみ') && b.includes('〆 D 夕方の前'), '「のみ」と 〆 の札が無い');
    assert.ok(/value="37.8"/.test(b) && /value="32.9"/.test(b) && /<i>A<\/i>/.test(b), 'いまの登録 (ダメージ・編成) が入っていない');
    assert.ok(b.includes('2 / 5 属性'), '進み');
    assert.deepEqual(h.env.loads, [true], 'プリセットの材料を読み直していない (force)');
    assert.ok(!/mkb-loading/.test(b), '読み込みが終わったのに「読み込み中」');
    assert.ok(/data-key="K\|L\|M\|N\|O"/.test(b) && /class="mkb-preset warn" data-key="A\|W\|X\|Y\|Z"[^>]*>[\s\S]*?別の属性と被り: A/.test(b) && !/mkb-preset ng/.test(b), '鉄甲の人気の編成が無い / 灼熱の編成と被るものが「注意」でなく選べない見た目');
    assert.ok(/<b>5 人<\/b>が使用<br>模擬3\+過去の凸2/.test(b), '人数の内訳');
    assert.ok(/class="mkb-preset on" data-key="F\|G\|H\|I\|J"/.test(b), 'いまの編成と同じプリセットが選択中になっていない');
    assert.ok(/data-key="W1\|W2\|W3\|W4\|W5"[^>]*>[\s\S]*?<span class="mine">前回の自分<\/span>/.test(b), '前回の自分 (風圧) が無い');
    assert.ok(!/W6\|/.test(b) && !/zz/.test(b), '前々回の凸 / 別の人の凸 / 解決できない凸 が混ざっている');
    assert.ok(/この属性のプリセットはまだありません/.test(b), '材料の無い属性の案内');
    assert.ok(/mkbSaveBtn" onclick="handleOpsMockBulkSave\(\)" disabled/.test(b), '何も変えていないのに保存できる');
    assert.ok(/次の人 → 銀狐/.test(b), '次の人 (表の並び)');
    assert.equal(h._mkbNextId(), 2);
});

await t('② プリセットを押すと 5 枠に入ってダメージへ焦点 / 被るプリセットは選べない (別の属性の編成とも・同じ属性の 2 編成目とも) / 顔を押すと 1 人ずつ', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    h._mkbPick('iron', 0, 'K|L|M|N|O');
    assert.deepEqual(h._mkb.rows.iron[0].team, T('KLMNO'));
    assert.deepEqual(h.env.focused, ['iron:0'], 'ダメージの欄へ焦点が移らない');
    assert.ok(h._mkbFlatRows().find(r => r.attr === 'iron').dirty, '変更ありにならない');
    assert.ok(/保存するのは変えた枠だけ: 0 件 · ダメージの無い枠 1 は保存しません/.test(h.env.body()), '編成だけの枠を保存する数に入れている');
    // 別の属性 (灼熱) の編成と被るプリセットは「注意」で選べる (支援キャラは複数の属性に入るのが普通) → 行に ⚠ の文
    h._mkbPick('iron', 0, 'A|W|X|Y|Z');
    assert.deepEqual(h._mkb.rows.iron[0].team.slice().sort(), T('AWXYZ'), '別の属性と被るだけのプリセットが選べない');   // 並びはプリセットのまま (人気の表示順) なので揃えて比べる
    assert.ok(/⚠ 別の属性と被り: A/.test(h.env.body()), '別の属性との被りの文が無い');
    assert.ok(!/mkb-face has dup/.test(h.env.body()), '別の属性との被りで顔を赤くした');
    h._mkbPick('iron', 0, 'K|L|M|N|O');
    // 同じ属性の 2 編成目: 水冷の編成①と同じ 5 人は選べない (2 編成目は両方使う)
    h._mkbAddRow('water');
    assert.equal(h._mkb.rows.water.length, 2); assert.equal(h._mkb.rows.water[1].slot, 2);
    assert.ok(/＋ 編成③を足す/.test(h.env.body()) && /B5 水冷PT/.test(h.env.body()), '3 つ目を足すボタン');
    const p2 = h._mkbPresetsOf('water', 1);
    assert.deepEqual(p2.map(p => [p.key, p.dup, p.blocked, p.blockedWith]), [['F|G|H|I|J', false, true, T('FGHIJ')]], '同じ属性の編成①と被るのに選べる');
    assert.ok(/class="mkb-preset ng" data-key="F\|G\|H\|I\|J"/.test(h.env.body()), '選べない見た目でない');
    h._mkbPick('water', 1, 'F|G|H|I|J');
    assert.deepEqual(h._mkb.rows.water[1].team, ['', '', '', '', ''], '被るのに入った');
    assert.ok(h.env.toasts.some(m => /同じ属性の別の編成とキャラが被ります \(F・G・H・I・J\)/.test(m)), '被りの知らせが無い');
    // 同じ属性の 2 編成目に編成①と同じキャラを顔から入れると、その顔が赤い
    h._mkbPickChar('water', 1, 0); h.env.picker.cb('F');
    assert.ok(/class="mkb-face has dup"/.test(h.env.body()), '同じ属性の被りの顔が赤くない');
    // 顔を押す → アイコンピッカー (属性つき) → 選んだ名前が入る。選んでいる間に別の人を開いたら捨てる
    h._mkbPickChar('electric', 0, 2);
    assert.equal(h.env.picker.opts.attr, 'electric'); assert.ok(/電撃PT 編成① の 3枠目/.test(h.env.picker.title));
    h.env.picker.cb('ナガ');
    assert.deepEqual(h._mkb.rows.electric[0].team, ['', '', 'ナガ', '', '']);
    const cb = h.env.picker.cb;
    await h.openOpsMockBulk(2);
    cb('アニス');
    assert.ok(!Object.values(h._mkb.rows).flat().some(r => r.team.includes('アニス')), '別の人を開いたあとに前の人のピッカーの結果が入った');
});

await t('③ まとめて保存: 変えた枠だけ・ダメージのある枠だけ を属性の順に 1 つずつ _saveMockFor (キャラはマスタで正規化・代理の印) / 失敗した枠はそのまま残る / 盤面を取り直す', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    h._mkbPick('iron', 0, 'K|L|M|N|O'); h._mkbSetDmg('iron', 0, '26.1');
    h._mkbSetDmg('electric', 0, '15');            // 編成なし・ダメージだけ
    h._mkbSetDmg('fire', 0, '37.8');              // 同じ値 = 変えていない
    h._mkbPick('wind', 0, 'W1|W2|W3|W4|W5');       // 編成だけ (ダメージ無し) → 保存しない
    h.env._failAttr = 'electric';
    // 直前の操作 (プリセット) は描き直すので、件数は描いた本文で見る (入力だけのときは _mkbSyncFooter が要素を直に更新する)
    assert.ok(/保存するのは変えた枠だけ: 2 件 \(鉄甲・電撃\) · ダメージの無い枠 1 は保存しません/.test(h.env.body()), h.env.body().match(/保存するのは[^<]*/)?.[0]);
    assert.ok(!/mkbSaveBtn" onclick="handleOpsMockBulkSave\(\)" disabled/.test(h.env.body()), '保存できない');
    h._mkbSetDmg('electric', 0, '15');
    assert.equal(h.env.els.get('mkbCnt').textContent, '保存するのは変えた枠だけ: 2 件 (鉄甲・電撃) · ダメージの無い枠 1 は保存しません', '入力のたびの更新');
    assert.equal(h.env.els.get('mkbSaveBtn').disabled, false);
    await h.handleOpsMockBulkSave();
    assert.deepEqual(h.env.saved.map(s => [s.pid, s.attr, s.slot, s.damageB, s.characters, s.actorName]), [[1, 'iron', 1, 26.1, ['K!', 'L!', 'M!', 'N!', 'O!'], '運営A']], '保存の中身');
    assert.deepEqual(h.env.reg, [T('KLMNO')], 'キャラをマスタで正規化していない / 編成の無い枠で正規化を呼んだ');
    assert.equal(h._mkb.busy, false);
    const iron = h._mkb.rows.iron[0], ele = h._mkb.rows.electric[0];
    assert.ok(iron.saved && !h._mkbFlatRows().find(r => r.attr === 'iron').dirty, '保存した枠がまだ「変更あり」');
    assert.ok(/electric だめ/.test(ele.err) && h._mkbFlatRows().find(r => r.attr === 'electric').dirty, '失敗した枠が残っていない');
    assert.ok(/✅ ミリン: 鉄甲 26\.1B を登録しました \/ ❌ 電撃 は保存できませんでした/.test(h._mkb.msg), h._mkb.msg);
    assert.equal(h.env.invalidated, 1); assert.deepEqual(h.env.reloads, [1]);
    const b = h.env.body();
    assert.ok(/✓ 保存しました/.test(b) && /❌ electric だめ/.test(b) && /mkbDone-iron"(?! hidden)/.test(b), '保存のあとの見た目');
    // もう一度押すと失敗した枠だけ
    h.env._failAttr = null;
    await h.handleOpsMockBulkSave();
    assert.deepEqual(h.env.saved.map(s => s.attr), ['iron', 'electric']);
    assert.equal(h.env.saved[1].characters, null, '編成の無い枠のキャラが null でない');
    assert.ok(/✅ ミリン: 電撃 15\.0B を登録しました$/.test(h._mkb.msg), h._mkb.msg);
    // 何も変えずに押す
    await h.handleOpsMockBulkSave();
    assert.equal(h.env.saved.length, 2); assert.ok(/変えた枠がありません/.test(h._mkb.msg));
    // 同一編成のため別の枠に寄せられたら (寄せ先の行が無い): その枠番号と注記
    h.env._redirectAttr = 'wind'; h.env._redirectTo = 2;
    h._mkbSetDmg('wind', 0, '20');
    await h.handleOpsMockBulkSave();
    assert.equal(h._mkb.rows.wind.length, 1); assert.equal(h._mkb.rows.wind[0].slot, 2); assert.ok(/編成②に統合/.test(h._mkb.rows.wind[0].note));
    assert.ok(!h._mkbFlatRows().some(r => r.dirty), '統合のあとに「変更あり」が残る');
    // 寄せ先の行がある (編成② に入れたものが編成① と同一編成だった): 編成① の行をこの中身にして、編成② の行は消す (同じ枠番号の行を 2 つにしない — Codex P1)
    h._mkbAddRow('water');
    for (let k = 0; k < 5; k++) { h._mkbPickChar('water', 1, k); h.env.picker.cb('PQRST'[k]); }
    h._mkbSetDmg('water', 1, '33');
    h.env._redirectAttr = 'water'; h.env._redirectTo = 1;
    await h.handleOpsMockBulkSave();
    assert.equal(h.env.saved.at(-1).slot, 2, '編成② として保存を頼んでいない');
    assert.equal(h._mkb.rows.water.length, 1, '同じ枠番号の行が 2 つになった / 行が消えた');
    assert.deepEqual([h._mkb.rows.water[0].slot, h._mkb.rows.water[0].damageB, h._mkb.rows.water[0].team], [1, 33, T('PQRST')]);
    assert.ok(/編成②に入れた模擬は同一編成のためこちらに統合/.test(h._mkb.rows.water[0].note) && h._mkb.rows.water[0].saved);
    assert.ok(!h._mkbFlatRows().some(r => r.dirty), '統合のあとに「変更あり」が残る');
    await h.handleOpsMockBulkSave();
    assert.ok(/変えた枠がありません/.test(h._mkb.msg), '統合のあとにもう一度保存できてしまう');
    // 寄せ先の行がこのあと保存される (変更中) とき: 編成① に入れた X が「いまの DB の編成② と同一」で ② へ寄せられ、そのあと編成② の保存 (Y) が ② を上書きする
    // → ② の保存のあとに ① をもう一度保存する (そのときは ② と別の編成なので ① に入る)。最後は ① = X・② = Y で、どちらも保存済み (Codex 再監査 A②)
    const g = makeEnv();
    await g.openOpsMockBulk(1);
    g._mkbAddRow('water');
    for (let k = 0; k < 5; k++) { g._mkbPickChar('water', 0, k); g.env.picker.cb('abcde'[k]); }   // ① を X に
    g._mkbSetDmg('water', 0, '31');
    for (let k = 0; k < 5; k++) { g._mkbPickChar('water', 1, k); g.env.picker.cb('PQRST'[k]); }   // ② を Y に
    g._mkbSetDmg('water', 1, '33');
    let firstWater1 = true;
    g.env._redirectRule = (attr, opts) => { if (attr === 'water' && opts.slot === 1 && firstWater1) { firstWater1 = false; return 2; } return null; };   // 最初の ① の保存だけ「② と同一編成」
    await g.handleOpsMockBulkSave();
    assert.deepEqual(g.env.saved.filter(x => x.attr === 'water').map(x => [x.slot, x.damageB]), [[1, 31], [2, 33], [1, 31]], '② の保存のあとに ① を保存し直していない');
    assert.deepEqual(g._mkb.rows.water.map(r => [r.slot, r.damageB, r.team.join(''), r.saved]), [[1, 31, 'abcde', true], [2, 33, 'PQRST', true]], '寄せ先 (②) を ① の中身で上書きした / 行が消えた');
    assert.ok(!g._mkbFlatRows().some(r => r.dirty), '「変更あり」が残る');
    assert.ok(/✅ ミリン: 水冷 33\.0B・水冷 31\.0B を登録しました$/.test(g._mkb.msg), g._mkb.msg);   // 保存し直した ① は後ろ (実際の処理順)
});

await t('④ 保存中は閉じられない・二重に押せない・開き直せない / ⑤ 待っている間に別の人を開いたら古い読み込みで上書きしない / ⑥ 次の人 (未保存なら確認)', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    h._mkbSetDmg('electric', 0, '15');
    h._mkbPickChar('electric', 0, 1); const lateCb = h.env.picker.cb;   // 保存の前に開いたピッカー
    let release; h.env._saveGate = () => new Promise(r => { release = r; });
    const p = h.handleOpsMockBulkSave();
    await tick();
    assert.equal(h._mkb.busy, true);
    assert.ok(/data-mkb-dmg="electric:0" oninput="[^"]*" disabled/.test(h.env.body()) && /class="mkb-face"[^>]* disabled/.test(h.env.body()) && /class="mkb-preset[^"]*"[^>]* disabled/.test(h.env.body()) && /class="mkb-add"[^>]* disabled/.test(h.env.body()), '保存中に入力欄・顔・プリセット・追加が押せる');
    h.closeOpsMockBulk(); assert.ok(h.env.isOpen() && h.env.toasts.some(m => /保存中/.test(m)), '保存中に閉じられた');
    await h.handleOpsMockBulkSave(); assert.equal(h.env.saved.length, 0, '二重に保存した');
    await h.openOpsMockBulk(2); assert.equal(h._mkb.playerId, 1, '保存中に別の人を開けた');
    // 保存中に遅れて届いたピッカーの結果と入力は反映しない (保存した中身と画面がずれて「保存済み」になる — Codex P1)
    lateCb('遅れて来た'); h._mkbSetDmg('electric', 0, '99');
    assert.deepEqual(h._mkb.rows.electric[0].team, ['', '', '', '', '']); assert.equal(h._mkb.rows.electric[0].damageB, 15);
    assert.ok(h.env.toasts.some(m => /保存中なので反映しませんでした/.test(m)), '遅れて来たピッカーの結果を黙って捨てた');
    release(); await p;
    assert.equal(h.env.saved.length, 1); assert.equal(h._mkb.busy, false);
    assert.ok(h._mkb.rows.electric[0].saved && !h._mkbFlatRows().some(r => r.dirty), '保存したあとの状態');
    assert.ok(/data-mkb-dmg="electric:0" oninput="[^"]*">/.test(h.env.body()) && !/class="mkb-face"[^>]* disabled/.test(h.env.body()) && !/class="mkb-preset[^"]*"[^>]* disabled/.test(h.env.body()), '保存が終わったのに disabled のまま');
    // ⑤ 世代: 1 の読み込みが遅い間に 2 を開く → 1 の結果で描き直さない
    const g = makeEnv();
    let gates = []; g.env._loadGate = () => new Promise(r => gates.push(r));
    const o1 = g.openOpsMockBulk(1); await tick();
    const o2 = g.openOpsMockBulk(2); await tick();
    gates[0](); await o1; await tick();
    assert.equal(g._mkb.playerId, 2); assert.equal(g.env.els.get('opsMockBulkTitle').textContent, '✏️ 銀狐 の模擬 (5 属性)');
    assert.equal(g._mkb.loading, true, '2 の読み込みが終わっていないのに 1 の結果で「読み込み済み」になった');
    gates[1](); await o2;
    assert.equal(g._mkb.loading, false); assert.equal(g._mkb.playerId, 2);
    // ⑥ 次の人: 未保存があれば確認・断れば動かない
    const n = makeEnv();
    await n.openOpsMockBulk(1);
    n._mkbSetDmg('electric', 0, '15');
    n.env._confirm = false; n._mkbNext(); await tick(); assert.equal(n._mkb.playerId, 1, '断ったのに進んだ');
    n.env._confirm = true; n._mkbNext(); await tick(); assert.equal(n._mkb.playerId, 2, '次の人に進まない');
    assert.ok(!/次の人 →/.test(n.env.body()), '最後の人なのに「次の人」が出る');
    n.closeOpsMockBulk(); assert.ok(!n.env.isOpen(), '変更が無いのに閉じない');
    // ⑥' アプリの確認は開いている間もページが動く (ブラウザの confirm と違う) — 答えを待つ間に画面が変わったら、その答えで動かない
    {
        const w = makeEnv();
        await w.openOpsMockBulk(1);
        w._mkbSetDmg('electric', 0, '15');
        let answer = null; w.env._confirmGate = () => new Promise(r => { answer = r; });
        const pending = w._mkbGoto(2); await tick();
        assert.ok(typeof answer === 'function' && /保存せずに別の人へ/.test(w.env.asked.at(-1)), '別の人へ進む前に確かめていない');
        await w.closeOpsMockBulk(true);   // 答えを待つ間に閉じた (保存しないで閉じる = 世代が進む)
        answer(true); await pending; await tick(); await tick();
        assert.ok(!w.env.isOpen(), '答えを待つ間に閉じたのに、あとから「はい」で開き直した');
        // 閉じる (未保存あり) も同じ: 待つ間に別の人を開いたら、その画面を閉じない
        const c2 = makeEnv();
        await c2.openOpsMockBulk(1);
        c2._mkbSetDmg('electric', 0, '15');
        let ans2 = null; c2.env._confirmGate = () => new Promise(r => { ans2 = r; });
        const closing = c2.closeOpsMockBulk(); await tick();
        assert.ok(typeof ans2 === 'function' && /閉じますか/.test(c2.env.asked.at(-1)), '未保存のまま閉じる前に確かめていない');
        c2.env._confirmGate = null; c2.env._confirm = true;
        await c2.openOpsMockBulk(2);   // 待つ間に別の人を開いた
        ans2(true); await closing; await tick();
        assert.ok(c2.env.isOpen() && c2._mkb.playerId === 2, '答えを待つ間に開いた別の人の画面を、前の「閉じますか」の答えで閉じた');
    }
    // 盤面が無い / 運営OFF / 書庫の人
    const z = makeEnv({ noBoard: true }); await z.openOpsMockBulk(1); assert.ok(!z.env.isOpen() && z.env.toasts.some(m => /盤面/.test(m)));
    const y = makeEnv(); await y.openOpsMockBulk(3); assert.ok(!y.env.isOpen() && y.env.toasts.some(m => /見つかりません/.test(m)));
});


// ============================== ⌨ 続けて入力 (2026-11-12) ==============================
const key = (h, k, target, o = {}) => { const ev = { key: k, target, ctrlKey: !!o.ctrl, metaKey: false, isComposing: !!o.ime, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; h.env.handlers.keydown[0](ev); return ev; };
const dmgT = (k) => ({ dataset: { mkbDmg: k }, tagName: 'INPUT' });

await t('⑦ ⌨ Enter の導線: ダメージ → Enter → (編成が空なら) 番号キーで編成 → 次の欄 / 空のまま Enter は飛ばす / 編成があれば次へ / Esc で戻る / 最後は保存ボタン', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(2);   // 銀狐 (何も入っていない)
    h._mkbSetDmg('iron', 0, '26.1');
    h.env.focused.length = 0;
    h._mkbEnter('iron', 0);
    assert.equal(h._mkb.choose, 'iron:0', '編成を選ぶ番にならない');
    assert.ok(/class="mkb-presets choosing" data-mkb-pre="iron:0" tabindex="-1"/.test(h.env.body()) && h.env.body().includes('⌨ 編成を選んでください'), '選ぶ番の見た目・案内が無い');
    assert.ok(/<kbd class="mkb-k" aria-hidden="true">1<\/kbd><span class="faces"><i>K<\/i>/.test(h.env.body()) && /<kbd class="mkb-k" aria-hidden="true">2<\/kbd>/.test(h.env.body()), 'プリセットに番号が無い');
    assert.equal(h.env.focused.at(-1), 'pre:iron:0', 'プリセットへ焦点が移らない (番号キーを受けられない)');
    assert.equal(h._mkbChooseKey('iron', 0, 'x'), false, '関係ないキーを受けた'); assert.equal(h._mkbChooseKey('iron', 0, '9'), false, '無い番号を受けた');
    assert.equal(h._mkb.choose, 'iron:0');
    assert.equal(h._mkbChooseKey('iron', 0, '2'), true);
    assert.deepEqual(h._mkb.rows.iron[0].team.slice().sort(), T('AWXYZ'), '2 番のプリセットが入らない');
    assert.equal(h._mkb.choose, null); assert.equal(h.env.focused.at(-1), 'electric:0', '選んだあと次の欄へ進まない');
    assert.equal(h._mkb.rows.iron[0].damageB, 26.1, '打ってあったダメージが消えた');
    // 空のまま Enter = その属性は飛ばす (選ぶ番にしない)
    h._mkbEnter('electric', 0);
    assert.equal(h._mkb.choose, null); assert.equal(h.env.focused.at(-1), 'fire:0');
    // 編成がもうある枠は選ぶ番にしない
    h._mkbEnter('iron', 0);
    assert.equal(h._mkb.choose, null); assert.equal(h.env.focused.at(-1), 'electric:0');
    // プリセットの無い属性 (灼熱) はダメージだけで次へ
    h._mkbSetDmg('fire', 0, '30'); h._mkbEnter('fire', 0);
    assert.equal(h._mkb.choose, null); assert.equal(h.env.focused.at(-1), 'wind:0');
    // プリセットのある属性 (水冷) でも、ダメージが空のまま Enter なら選ぶ番にしない (飛ばす = 最後なので保存ボタンへ)
    h._mkbEnter('water', 0);
    assert.equal(h._mkb.choose, null, 'ダメージが空なのに編成を選ぶ番になった'); assert.equal(h.env.focused.at(-1), '#mkbSaveBtn');
    // Enter = 選べるいちばん上 / Esc = 選ばずに戻る
    h._mkbSetDmg('water', 0, '31'); h._mkbEnter('water', 0);
    assert.equal(h._mkb.choose, 'water:0');
    assert.equal(h._mkbChooseKey('water', 0, 'Escape'), true);
    assert.equal(h._mkb.choose, null); assert.equal(h.env.focused.at(-1), 'water:0'); assert.ok(!h._mkb.rows.water[0].team.some(Boolean), 'Esc で編成が入った');
    h._mkbEnter('water', 0); h._mkbChooseKey('water', 0, 'Enter');
    assert.deepEqual(h._mkb.rows.water[0].team, T('FGHIJ')); assert.equal(h.env.focused.at(-1), '#mkbSaveBtn', '最後の欄のあと保存ボタンへ進まない');
    // 保存中は受けない
    h._mkb.busy = true; h._mkb.rows.wind[0].damageB = 5; h._mkbEnter('wind', 0);
    assert.equal(h._mkb.choose, null); assert.equal(h._mkbChooseKey('wind', 0, '1'), false);
});

await t('⑧ ⌨ 選べないプリセット (同じ属性の別の編成と被る) は番号で押しても入らず、選ぶ番のまま / Enter は選べるいちばん上', async () => {
    const h = makeEnv({ pop: { water: [{ team: T('FGHIJ'), count: 4, mockCount: 4, histCount: 0 }, { team: T('PQRST'), count: 2, mockCount: 2, histCount: 0 }] } });
    await h.openOpsMockBulk(1);
    h._mkbAddRow('water'); h._mkbSetDmg('water', 1, '20'); h._mkbEnter('water', 1);
    assert.equal(h._mkb.choose, 'water:1');
    h._mkbChooseKey('water', 1, '1');   // 編成①と同じ 5 人 = 選べない
    assert.ok(!h._mkb.rows.water[1].team.some(Boolean), '選べないプリセットが入った'); assert.equal(h._mkb.choose, 'water:1', '選ぶ番が終わってしまった');
    assert.ok(h.env.toasts.some(m => /選べません/.test(m)), '理由を言っていない');
    h._mkbChooseKey('water', 1, 'Enter');
    assert.deepEqual(h._mkb.rows.water[1].team, T('PQRST'), 'Enter が選べるいちばん上を選ばない');
});

await t('⑨ ⌨ 数字: B 単位でも桁そのままでも・全角・カンマ・空白 / 読めなければ空 / 欄を離れたら B の表示に直す', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(2);
    const d = (v) => { h._mkbSetDmg('iron', 0, v); return h._mkb.rows.iron[0].damageB; };
    assert.equal(d('28.4'), 28.4); assert.equal(d('28412345678'), 28.41, '桁のままの数字を B の小数 2 桁にそろえていない (欄の表示と保存する値がずれる)'); assert.equal(d('28,412,345,678'), 28.41);
    assert.equal(d('28.'), 28); assert.equal(d('.5'), 0.5); assert.equal(d('1000000'), null, '0.00B になる桁を受けた');
    for (const bad of ['0x10', '0b10', '1e3', '+5', '1.2.3', '12abc', 'Infinity']) assert.equal(d(bad), null, `十進でない書き方を数字として読んだ: ${bad}`);
    assert.equal(d('２８．４'), 28.4, '全角の数字を読まない'); assert.equal(d(' 31 '), 31); assert.equal(d('999999'), 999999, '1,000,000 未満は B のまま');
    assert.equal(d('abc'), null); assert.equal(d('0'), null); assert.equal(d('-3'), null); assert.equal(d(''), null);
    d('28412345678');
    const el = { value: '28412345678' }; h._mkbFixDmg('iron', 0, el);
    assert.equal(el.value, '28.41');
    d(''); const cls = new Set(); const el2 = { value: 'あ', classList: { toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); } } }; h._mkbFixDmg('iron', 0, el2);
    assert.equal(el2.value, 'あ', '読めない入力を勝手に消した');
    assert.ok(cls.has('bad') && /数字として読めません/.test(el2.title), '読めない入力 (中身は空あつかい) に印が無い — 入っているように見える');
    d('1000000'); el2.value = '1000000'; h._mkbFixDmg('iron', 0, el2); assert.ok(cls.has('bad'), '0.00B になる桁に印が無い');
    d('28.4'); el2.value = '28.4'; h._mkbFixDmg('iron', 0, el2); assert.ok(!cls.has('bad') && el2.title === '', '読める数字に印が残った');
    d(''); el2.value = ''; h._mkbFixDmg('iron', 0, el2); assert.ok(!cls.has('bad'), '空の欄に印が付いた');
    // 以前の登録が小数 3 桁以上: 欄に出ている数字 (2 桁) を打ち直しただけなら「変更あり」にしない・もとの値のまま
    const pr = makeEnv({ players: [{ id: 1, name: 'ミリン', availableSlots: ['h17'], loadoutsByAttr: { iron: [{ slot: 1, dmgB: 28.412345678, team: T('KLMNO') }] } }, { id: 2, name: '銀狐', availableSlots: ['h17'], loadoutsByAttr: {} }] });
    await pr.openOpsMockBulk(1);
    assert.ok(/value="28.41"/.test(pr.env.body()));
    pr._mkbSetDmg('iron', 0, '28.41');
    assert.equal(pr._mkb.rows.iron[0].damageB, 28.412345678, '表示どおりに打ち直しただけで、もとの値を丸めた');
    assert.ok(!pr._mkbFlatRows().find(r => r.attr === 'iron').dirty, '表示どおりに打ち直しただけで「変更あり」になった');
    pr._mkbSetDmg('iron', 0, '28.42');
    assert.equal(pr._mkb.rows.iron[0].damageB, 28.42); assert.ok(pr._mkbFlatRows().find(r => r.attr === 'iron').dirty);
    assert.ok(/<input type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" value="" placeholder="例 28.4" onchange="_mkbFixDmg\('iron', 0, this\)" data-mkb-dmg="iron:0"/.test(h.env.body()), '欄が数字専用のまま (桁のカンマ・全角を打てない)');
});

await t('⑩ ⌨ 人の一覧: 表の並び・登録済みの属性の数 (いまの人は保存済みの枠) / 名前で探す (ひらがな・カタカナ・全角を同じに) / 押すと移る (未保存なら確認・保存中は移らない)', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    const side = () => h.env.els.get('opsMockBulkSide').innerHTML, list = () => h.env.els.get('mkbSideList').innerHTML;
    assert.ok(/id="mkbSearch"[^>]*oninput="_mkbSearch\(this\.value\)"/.test(side()), '検索欄が無い');
    assert.deepEqual([...list().matchAll(/data-mkb-go="(\d+)"[^>]*><span class="nm">([^<]*)<\/span><span class="n[^"]*">([^<]*)</g)].map(m => [m[1], m[2], m[3]]), [['1', 'ミリン', '2/5'], ['2', '銀狐', '0/5']], '表の並び・登録済みの数が違う / 書庫の人が出ている');
    assert.ok(/class="mkb-p on" data-mkb-go="1" aria-current="true"/.test(list()), 'いまの人の印が無い');
    // 打っただけ (未保存) は数えない
    h._mkbSetDmg('iron', 0, '20'); h._mkbRender();
    assert.ok(list().includes('>2/5<'), '未保存の枠を登録済みに数えた');
    h._mkbSetDmg('iron', 0, '');
    h._mkbSearch('みりん');
    assert.deepEqual(h._mkb.sideHit, [1], 'ひらがなでカタカナの名前に当たらない');
    h._mkbSearch('ＸＹＺ'); assert.deepEqual(h._mkb.sideHit, []); assert.ok(list().includes('見つかりません'));
    h._mkbSearch('銀');
    assert.deepEqual(h._mkb.sideHit, [2]);
    // 未保存の変更があれば確認
    h._mkbSetDmg('iron', 0, '20'); h.env._confirm = false; h._mkbGoto(2);
    assert.equal(h._mkb.playerId, 1, '確認を断ったのに移った');
    h._mkb.busy = true; h.env._confirm = true; h._mkbGoto(2);
    assert.equal(h._mkb.playerId, 1, '保存中に移った');
    h._mkb.busy = false; h._mkbGoto(2); await tick(); await tick();
    assert.equal(h._mkb.playerId, 2); assert.equal(h._mkb.q, '', '移ったあとも絞り込んだまま');
    assert.ok(/class="mkb-p on" data-mkb-go="2"/.test(list()));
    h._mkbGoto('x'); h._mkbGoto(null);
    assert.equal(h._mkb.playerId, 2);
    // 絞り込んだまま閉じて、表の名前から別の人を開く → 絞り込みは戻っている (一覧が空のままにならない)
    h._mkbSearch('どこにもいない'); h.closeOpsMockBulk(true);
    await h.openOpsMockBulk(1);
    assert.equal(h._mkb.q, ''); assert.ok(/data-mkb-go="2"/.test(list()) && !side().includes('どこにもいない'), '前の絞り込みが残った');
});

await t('⑪ ⌨ Ctrl+Enter: 保存して次の人へ (結果は知らせに) / 失敗が残れば進まない / 変えていなければそのまま次へ / 最後の人ならそう言う', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    h._mkbSetDmg('electric', 0, '15');
    await h._mkbSaveNext(); await tick(); await tick();
    assert.deepEqual(h.env.saved.map(x => [x.pid, x.attr, x.damageB]), [[1, 'electric', 15]]);
    assert.equal(h._mkb.playerId, 2, '保存のあと次の人へ進まない');
    assert.ok(h.env.toasts.some(m => /✅ ミリン: 電撃 15\.0B を登録しました/.test(m)), '保存の結果を知らせていない');
    // 最後の人: 保存して、そう言う
    h._mkbSetDmg('wind', 0, '9');
    await h._mkbSaveNext(); await tick();
    assert.equal(h._mkb.playerId, 2); assert.ok(/表の最後の人です/.test(h._mkb.msg) && /登録しました/.test(h._mkb.msg), '最後の人と言っていない / 保存の結果が消えた');
    // 失敗が残れば進まない
    const g = makeEnv();
    await g.openOpsMockBulk(1);
    g._mkbSetDmg('electric', 0, '15'); g.env._failAttr = 'electric';
    await g._mkbSaveNext(); await tick();
    assert.equal(g._mkb.playerId, 1, '保存に失敗したのに次の人へ進んだ'); assert.ok(/保存できませんでした/.test(g._mkb.msg));
    // 変えていなければ保存せずに次へ
    const n = makeEnv();
    await n.openOpsMockBulk(1);
    await n._mkbSaveNext(); await tick(); await tick();
    assert.equal(n.env.saved.length, 0); assert.equal(n._mkb.playerId, 2);
    // 素早く 2 回押しても 1 人飛ばさない (人を切り替えている間は受けない)
    const q = makeEnv({ players: [{ id: 1, name: 'A', availableSlots: ['h17'], loadoutsByAttr: {} }, { id: 2, name: 'B', availableSlots: ['h17'], loadoutsByAttr: {} }, { id: 4, name: 'C', availableSlots: ['h17'], loadoutsByAttr: {} }] });
    q.env._mockIntake.order.push(4);
    await q.openOpsMockBulk(1);
    const p1 = q._mkbSaveNext(), p2 = q._mkbSaveNext();
    await p1; await p2; await tick(); await tick();
    assert.equal(q._mkb.playerId, 2, 'Ctrl+Enter を 2 回押したら 1 人飛ばした'); assert.equal(q._mkb.moving, false, '切り替え中の印が立ったまま');
    // 切り替えている最中は「次の人 →」・人の一覧も受けない (A → B の途中に押して C まで進まない)
    q._mkb.moving = true; q._mkbNext(); q._mkbGoto(4); await tick(); await tick();
    assert.equal(q._mkb.playerId, 2, '切り替えの最中に別の人へ進んだ');
    q._mkb.moving = false;
    await q._mkbSaveNext(); await tick();
    assert.equal(q._mkb.playerId, 4, '切り替えが終わったあとの Ctrl+Enter を受けない');
    // 編成だけ入れてダメージの無い枠 (保存されない) が残るなら、進む前に確かめる
    const c = makeEnv();
    await c.openOpsMockBulk(1);
    c._mkbPick('iron', 0, 'K|L|M|N|O'); c.env._confirm = false;
    await c._mkbSaveNext(); await tick();
    assert.equal(c._mkb.playerId, 1, '保存されない変更を確かめずに捨てた');
});

await t('⑫ ⌨ キーの受け口 (1 回だけ): Ctrl+Enter / ダメージの欄の Enter / 選ぶ番の番号 / 「/」で検索欄へ / 検索欄の Enter で最初の人へ / 日本語入力の確定は受けない', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(2);
    await h.openOpsMockBulk(2);
    assert.equal(h.env.handlers.keydown.length, 1, 'キーの受け口を開くたびに足している');
    h._mkbSetDmg('iron', 0, '26.1');
    assert.equal(key(h, 'Enter', dmgT('iron:0'), { ime: true }).prevented, false); assert.equal(h._mkb.choose, null, '日本語入力の確定の Enter を受けた');
    assert.equal(key(h, 'Enter', dmgT('iron:0')).prevented, true); assert.equal(h._mkb.choose, 'iron:0');
    assert.equal(key(h, 'a', { dataset: { mkbPre: 'iron:0' } }).prevented, false);
    assert.equal(key(h, '1', { dataset: { mkbPre: 'iron:0' } }).prevented, true);
    assert.deepEqual(h._mkb.rows.iron[0].team, T('KLMNO'));
    // 選ぶ番でないとき (箱に焦点があるだけ) は番号キーで編成を入れない
    assert.equal(h._mkb.choose, null);
    assert.equal(key(h, '2', { dataset: { mkbPre: 'iron:0' } }).prevented, false);
    assert.deepEqual(h._mkb.rows.iron[0].team, T('KLMNO'), '選ぶ番でないのに番号キーで編成が入れ替わった');
    // 「/」: ダメージの欄からも・欄の外からも検索欄へ。ほかの入力欄 (検索欄) では文字として打てる
    h.env.focused.length = 0;
    assert.equal(key(h, '/', dmgT('fire:0')).prevented, true); assert.equal(h.env.focused.at(-1), '#mkbSearch');
    assert.equal(key(h, '/', { dataset: {}, tagName: 'DIV' }).prevented, true);
    assert.equal(key(h, '/', { id: 'mkbSearch', dataset: {}, tagName: 'INPUT' }).prevented, false, '検索欄で「/」を打てない');
    // 検索欄の Enter = 絞り込んだ最初の人へ
    h._mkbSearch('ミリ'); h.env._confirm = true;
    key(h, 'Enter', { id: 'mkbSearch', dataset: {}, tagName: 'INPUT' }); await tick(); await tick();
    assert.equal(h._mkb.playerId, 1);
    // Ctrl+Enter はどこからでも
    h._mkbSetDmg('electric', 0, '15');
    assert.equal(key(h, 'Enter', dmgT('electric:0'), { ctrl: true }).prevented, true); await tick(); await tick(); await tick();
    assert.deepEqual(h.env.saved.map(x => x.attr), ['electric']); assert.equal(h._mkb.playerId, 2);
    // 閉じているときは受けない
    h.closeOpsMockBulk(true);
    assert.equal(key(h, 'Enter', dmgT('iron:0')).prevented, false);
});

await t('⑭ 盤面の読み込みを待つ間に続けて 2 人開いても、遅れて戻った先の人が後の人を上書きしない (世代は入口で発行)', async () => {
    const h = makeEnv({ noBoard: true });
    const players = h.env._mockIntake.players, bosses = [{ boss_number: 1, name: 'オベリスク', weakness: 'iron' }, { boss_number: 5, name: 'ブラックスミス', weakness: 'water' }];
    const gates = [];
    h.env.opsStore.load = () => new Promise(r => gates.push(() => r({ season: { id: 46, metadata: {} }, players, bosses })));
    const a = h.openOpsMockBulk(1), b = h.openOpsMockBulk(2);
    await tick();
    gates[1](); await b; await tick();
    assert.equal(h._mkb.playerId, 2);
    gates[0](); await a; await tick();
    assert.equal(h._mkb.playerId, 2, '先に開いた人が、あとから開いた人を上書きした'); assert.equal(h._mkb.name, '銀狐');
    // 開いている人のプリセットの読み込み中に、開けない人 (盤面にいない) を開こうとしても、いまの人の読み込みは捨てない (「読み込み中…」のまま残さない)
    const k = makeEnv();
    let done; k.env._loadGate = () => new Promise(r => { done = r; });
    const pa = k.openOpsMockBulk(1);
    await tick();
    assert.equal(k._mkb.loading, true);
    await k.openOpsMockBulk(99);
    assert.equal(k._mkb.playerId, 1, '開けない人で画面が替わった');
    done([]); await pa; await tick();
    assert.equal(k._mkb.loading, false, '開けない人を開こうとしただけで、いまの人が「読み込み中…」のまま残った');
    assert.ok(!/mkb-loading/.test(k.env.body()));
    // 開こうとしている途中 (盤面の読み込み待ち) に閉じたら、あとから開かない
    const c2 = makeEnv({ noBoard: true });
    let rel; c2.env.opsStore.load = () => new Promise(r => { rel = () => r({ season: { id: 46, metadata: {} }, players: c2.env._mockIntake.players, bosses }); });
    const pc = c2.openOpsMockBulk(1);
    await tick();
    c2.closeOpsMockBulk(true);
    rel(); await pc; await tick();
    assert.ok(!c2.env.isOpen(), '閉じたのに、遅れて戻った読み込みで開いた');
});

await t('⑬ ⌨ 描き直しても打っている欄と文字を保つ / PC は開いたとき最初の空の欄へ焦点 (スマホは当てない)', async () => {
    const h = makeEnv({ fine: true });
    await h.openOpsMockBulk(1);
    assert.equal(h.env.focused[0], 'iron:0', 'PC で最初の空の欄へ焦点が当たらない (登録済みの灼熱・水冷を飛ばす)');
    h.env.active = { dataset: { mkbDmg: 'electric:0' }, value: '26.', selectionStart: 3, selectionEnd: 3 };
    h.env.focused.length = 0;
    h._mkbRender();
    assert.equal(h.env.inputs['electric:0'], '26.', '打っている途中の文字 (26.) が消えた');
    assert.deepEqual(h.env.focused, ['electric:0']); assert.deepEqual(h.env.caret, ['electric:0', 3, 3]);
    const m = makeEnv();
    await m.openOpsMockBulk(1);
    assert.deepEqual(m.env.focused, [], 'スマホで開いたときに焦点を当てた (キーボードが勝手に開く)');
    const f = makeEnv({ fine: true, players: [{ id: 1, name: 'ミリン', availableSlots: ['h17'], loadoutsByAttr: { iron: [{ slot: 1, dmgB: 30, team: T('KLMNO') }] } }, { id: 2, name: '銀狐', availableSlots: ['h17'], loadoutsByAttr: {} }] });
    await f.openOpsMockBulk(1);
    assert.equal(f.env.focused[0], 'electric:0', '先頭の欄が登録済みなのに、そこから始まった (最初の空の欄へ行かない)');
});

// ===== 🗑 模擬を消す (2026-12-05 ふるり「模擬を一度登録すると消せない。間違って他の人のところに入れたときに直せない」) =====
// 決めたこと: 置き場所 = 手で入力のシート + まとめて入力の登録済みの編成 / 直し方 = 消すだけ / 駒・決定で使っていても 注意を出して消せる
const BLOCK_D = '17-20';   // 既定の区切りの D 夕方 (17〜21時 = 17〜20 時台)
const decidedPub = (id, attacks) => ({ id, season_id: 46, plan: { decided: { blocks: [{ key: BLOCK_D, level: 1 }] }, levels: [{ level: 1, bosses: [{ bossNumber: 3, name: 'アルトアイゼン', weakness: 'fire', attacks }] }] } });

await t('🗑① まとめて入力: 登録済みの編成にだけ「🗑 消す」/ 押す → 確認 (赤・中身つき) → 消す → 行を外す・活動ログ (消した中身)・盤面を取り直す', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    const b = h.env.body();
    assert.ok(/onclick="_mkbDelete\('fire', 0\)"/.test(b) && /onclick="_mkbDelete\('water', 0\)"/.test(b), '登録済みの編成に 🗑 消す が無い');
    assert.ok(!/_mkbDelete\('iron'/.test(b), 'まだ登録していない枠に 🗑 消す がある');
    await h._mkbDelete('fire', 0);
    assert.deepEqual(h.env.deleted, [[1, 'fire', 1]], '消していない / 別の枠を消した');
    assert.equal(h.env.asked.length, 1, '確認を出していない');
    assert.ok(/ミリン さんの 灼熱PT 編成① \(37\.80B・A・B・C・D・E\) を消します/.test(h.env.asked[0]), `確認に中身が無い: ${h.env.asked[0]}`);
    assert.ok(!/⚠/.test(h.env.asked[0]), '使っていないのに ⚠');
    assert.equal(h._mkb.rows.fire.length, 1); assert.equal(h._mkb.rows.fire[0].existed, false, '消した行が残っている (空の編成① にならない)');
    assert.ok(/🗑 灼熱PT 編成① を消しました/.test(h.env.body()), '消した知らせが無い');
    assert.equal(h.env.logs.length, 1); assert.equal(h.env.logs[0].type, 'mock_delete');
    assert.ok(/灼熱PT 模擬戦 編成① 37\.80B \(A・B・C・D・E\) を削除/.test(h.env.logs[0].detail) && h.env.logs[0].opts.playerId === 1 && h.env.logs[0].opts.actorName === '運営A', '活動ログに消した中身・人・運営が無い');
    assert.ok(h.env.invalidated >= 1 && h.env.reloads.length >= 1, '盤面を取り直していない (表・メンバー状況が古いまま)');
    assert.equal(h._mkb.busy, false, '消したあとに固まっている');
    assert.ok(/_mkbDelete\('water', 0\)/.test(h.env.body()), 'ほかの属性の 🗑 まで消えた');
});

await t('🗑② 🧱 組む の駒・✅ 決定で使っている編成は、確認に「⚠ 使われています (D 夕方)」と書いて消せる (止めない)', async () => {
    const h = makeEnv();
    h.env.resv = [
        { id: 9, player_id: 1, boss_number: 3, loadout_slot: 1, status: 'pinned', time_mode: 'block', block_from: 17, block_to: 20 },   // 灼熱 (ボス 3 の弱点) 編成① の駒
        { id: 10, player_id: 1, boss_number: 3, loadout_slot: 2, status: 'pinned', time_mode: 'block', block_from: 5, block_to: 8 },    // 編成② (別の枠) — 数えない
        { id: 11, player_id: 1, boss_number: 3, loadout_slot: 1, status: 'released', time_mode: 'block', block_from: 5, block_to: 8 },  // 外した駒 — 数えない
        { id: 12, player_id: 2, boss_number: 3, loadout_slot: 1, status: 'pinned', time_mode: 'block', block_from: 5, block_to: 8 },    // 別の人 — 数えない
    ];
    h.env.pubs = [decidedPub(30, [{ memberId: 1, loadoutSlot: 1, block: BLOCK_D, hourIdx: 12, dmgB: 37.8 }])];
    await h.openOpsMockBulk(1);
    await h._mkbDelete('fire', 0);
    const q = h.env.asked[0] || '';
    assert.ok(/⚠ この編成は使われています: 🧱 組む の駒 \(D 夕方\) \/ ✅ 決定 \(D 夕方\)/.test(q), `使っている所の注意が無い / 余計なものを数えた: ${q}`);
    assert.ok(/消しても駒と決定はそのまま残ります/.test(q), '消したあとどうなるかを言っていない');
    assert.deepEqual(h.env.deleted, [[1, 'fire', 1]], '注意を出したら消せなかった (ふるり 12/5「注意を出して消せる」)');
    // 駒・決定を読めない → 「確かめられませんでした」(消せる)
    const u = makeEnv();
    u.env.resv = null;
    await u.openOpsMockBulk(1);
    await u._mkbDelete('fire', 0);
    assert.ok(/使われているかを確かめられませんでした/.test(u.env.asked[0] || ''), '読めなかったのに黙っている');
});

await t('🗑③ 照合: 開いたあとに中身が変わった / 確認しているあいだに変わった / 読めない / もう無い / やめる / 通信の失敗 — どれも消さない (もう無いは行を外す)', async () => {
    // 開いたあとに別の運営が直した (DB は 40B) → 確認も出さずに止める・表を取り直す
    const a = makeEnv();
    await a.openOpsMockBulk(1);
    a.env.dbMocks[1][0].damage_b = 40;
    await a._mkbDelete('fire', 0);
    assert.equal(a.env.asked.length, 0, '中身が変わっていたのに確認を出した'); assert.deepEqual(a.env.deleted, []);
    assert.ok(/開いたあとに中身が変わっています/.test(a.env.alerts[0] || ''), '変わったと言っていない');
    assert.ok(/中身が変わっていたので消していません/.test(a.env.body()) && a._mkb.rows.fire[0].existed, '行を外した / 知らせが無い');
    // 編成だけ変わった (ダメージは同じ) も止める
    const a2 = makeEnv();
    await a2.openOpsMockBulk(1);
    a2.env.dbMocks[1][0].characters = T('ABCDX');
    await a2._mkbDelete('fire', 0);
    assert.deepEqual(a2.env.deleted, [], '編成が変わっていたのに消した');
    // 確認しているあいだに変わった (アプリの確認はページを止めない) → 答えのあとの読み直しで止める
    const b = makeEnv();
    await b.openOpsMockBulk(1);
    b.env._confirmGate = async () => { b.env.dbMocks[1][0].damage_b = 41; return true; };
    await b._mkbDelete('fire', 0);
    assert.deepEqual(b.env.deleted, [], '確認のあいだに変わった中身を消した');
    assert.ok(/確認しているあいだに変わりました/.test(b.env.alerts[0] || ''));
    // 読めない → 消さない
    const c = makeEnv();
    await c.openOpsMockBulk(1);
    c.env.dbReadOk = false;
    await c._mkbDelete('fire', 0);
    assert.deepEqual(c.env.deleted, []); assert.ok(/読めなかったので消していません/.test(c.env.alerts[0] || ''));
    // もう無い (別の運営が消した) → 消さず、行を外す
    const d = makeEnv();
    await d.openOpsMockBulk(1);
    d.env.dbMocks[1] = d.env.dbMocks[1].filter(r => r.attribute !== 'fire');
    await d._mkbDelete('fire', 0);
    assert.deepEqual(d.env.deleted, []); assert.equal(d.env.asked.length, 0);
    assert.equal(d._mkb.rows.fire[0].existed, false, 'もう無い行が残っている'); assert.ok(/はもうありませんでした/.test(d.env.body()));
    // やめる → 消さない・行は残る・固まらない
    const e = makeEnv();
    await e.openOpsMockBulk(1);
    e.env._confirm = false;
    await e._mkbDelete('fire', 0);
    assert.deepEqual(e.env.deleted, []); assert.ok(e._mkb.rows.fire[0].existed); assert.equal(e._mkb.busy, false);
    // 通信の失敗 → 知らせて行は残す・ログは書かない
    const f = makeEnv();
    await f.openOpsMockBulk(1);
    f.env._deleteFail = true;
    await f._mkbDelete('fire', 0);
    assert.ok(/消せませんでした: 通信が切れました/.test(f.env.alerts[0] || '')); assert.ok(f._mkb.rows.fire[0].existed); assert.equal(f.env.logs.length, 0, '消せなかったのにログを書いた');
});

await t('🗑④ 消している間 (確認・通信) は 保存・閉じる・二重に押す・次の人・Ctrl+Enter・別の人へ を受けない / 保存ボタンは「消しています…」/ 次の人へ切り替えている最中は消さない', async () => {
    const h = makeEnv();
    await h.openOpsMockBulk(1);
    h._mkbSetDmg('iron', 0, '30');   // 保存できる変更がある (Ctrl+Enter・保存が動く状態)
    let answer; h.env._confirmGate = () => new Promise(r => { answer = r; });
    const p = h._mkbDelete('fire', 0);
    await tick(); await tick();
    assert.equal(h._mkb.busy, 'del'); assert.ok(/消しています…/.test(h.env.body()), '保存ボタンの文が「消しています…」でない');
    assert.ok(/onclick="_mkbDelete\('water', 0\)" title="[^"]*" disabled/.test(h.env.body()), '消している間もほかの 🗑 が押せる');
    await h._mkbDelete('water', 0);   // 二重に押す
    await h.closeOpsMockBulk(true);
    assert.ok(h.env.isOpen(), '消している間に閉じた');
    await h.handleOpsMockBulkSave(); await h._mkbSaveNext(); await h._mkbNext(); await h._mkbGoto(2);
    assert.equal(h.env.saved.length, 0, '消している間に保存した'); assert.equal(h._mkb.playerId, 1, '消している間に別の人へ進んだ');
    answer(true); await p;
    assert.deepEqual(h.env.deleted, [[1, 'fire', 1]], '二重に押した分まで消した');
    assert.equal(h._mkb.busy, false);
    // Ctrl+Enter で次の人へ切り替えている最中 (moving) は消さない (消している人が入れ替わる)
    const m = makeEnv();
    await m.openOpsMockBulk(1);
    m._mkb.moving = true;
    await m._mkbDelete('fire', 0);
    assert.equal(m.env.reads, 0, '切り替えの最中に消し始めた'); assert.equal(m._mkb.busy, false);
});

await t('🗑⑥ 確認のあいだに「同じ中身で消して入れ直された」行は消さない (更新時刻も照合) / 読み直しのあと消すまでの間に変わったら消さない (消すときも更新時刻で絞る)', async () => {
    // 確認のあいだに別の運営が消して、同じダメージ・同じ編成で入れ直した → 更新時刻が違う → 消さない
    const a = makeEnv();
    await a.openOpsMockBulk(1);
    a.env._confirmGate = async () => { a.env.dbMocks[1][0] = { ...a.env.dbMocks[1][0], updated_at: '2026-12-05T02:00:00+00:00' }; return true; };
    await a._mkbDelete('fire', 0);
    assert.deepEqual(a.env.deleted, [], '同じ中身で入れ直された新しい行を消した');
    assert.ok(/確認しているあいだに変わりました/.test(a.env.alerts[0] || ''));
    // 読み直しのあと、消す通信が届くまでの間に変わった → 消すときの絞り込み (更新時刻) で 0 行 → 消していないと言う・ログを書かない
    const b = makeEnv();
    await b.openOpsMockBulk(1);
    b.env._beforeDelete = () => { b.env.dbMocks[1][0] = { ...b.env.dbMocks[1][0], updated_at: '2026-12-05T03:00:00+00:00' }; };
    await b._mkbDelete('fire', 0);
    assert.deepEqual(b.env.delOpts, [{ updatedAt: '2026-12-05T01:00:00+00:00' }], '消すときに確認した行の更新時刻で絞っていない');
    assert.deepEqual(b.env.deleted, [], '変わった行を消した');
    assert.equal(b.env.logs.length, 0, '消していないのにログを書いた');
    assert.ok(/消す直前に変わりました/.test(b.env.alerts[0] || ''), '消していないことを言っていない');
    assert.ok(b._mkb.rows.fire[0].existed, '消していないのに行を外した');
    // 更新時刻の無い行 (null) は消さない — 同じ中身で入れ直された行と見分けられない (Codex 監査 fccd56d。本番の列は NOT NULL なので来ない = 安全側の守り)
    const c = makeEnv({ dbMocks: { 1: [{ attribute: 'fire', slot: 1, damage_b: 37.8, characters: T('ABCDE'), excluded_at: null, updated_at: null }] } });
    await c.openOpsMockBulk(1);
    await c._mkbDelete('fire', 0);
    assert.deepEqual(c.env.delOpts, []); assert.deepEqual(c.env.deleted, [], '更新時刻の無い行を消した');
    assert.ok(/更新時刻を読めないので消していません/.test(c.env.alerts[0] || ''), '消していないことを言っていない');
    assert.ok(c._mkb.rows.fire[0].existed && c.env.logs.length === 0, '消していないのに行を外した / ログを書いた');
});

await t('🗑⑦ 途中の行を消す: 水冷の編成①②③ のうち ② を消すと ① と ③ が残り、添字が振り直される (次の 🗑 は ③ を指す)', async () => {
    const players = [{ id: 1, name: 'ミリン', availableSlots: ['h17'], loadoutsByAttr: { water: [{ slot: 1, dmgB: 30, team: T('ABCDE') }, { slot: 2, dmgB: 31, team: T('FGHIJ') }, { slot: 3, dmgB: 32, team: T('KLMNO') }] } }];
    const dbMocks = { 1: [1, 2, 3].map((s, k) => ({ attribute: 'water', slot: s, damage_b: 30 + k, characters: T(['ABCDE', 'FGHIJ', 'KLMNO'][k]), excluded_at: null, updated_at: `t${s}` })) };
    const h = makeEnv({ players, dbMocks });
    await h.openOpsMockBulk(1);
    await h._mkbDelete('water', 1);
    assert.deepEqual(h.env.deleted, [[1, 'water', 2]], '② を消していない');
    assert.deepEqual(h._mkb.rows.water.map(r => r.slot), [1, 3], '① と ③ が残っていない');
    const b = h.env.body();
    assert.ok(/onclick="_mkbDelete\('water', 1\)"/.test(b) && !/_mkbDelete\('water', 2\)/.test(b), '添字が振り直されていない');
    await h._mkbDelete('water', 1);
    assert.deepEqual(h.env.deleted, [[1, 'water', 2], [1, 'water', 3]], '振り直した添字の 🗑 が ③ を消さない');
    assert.deepEqual(h._mkb.rows.water.map(r => r.slot), [1]);
});

await t('🗑⑤ 手で入力のシート: 消すのは開いた編成 (d.orig)・消したらシートを閉じる・待つ間に別の模擬を開き直していたら閉じない・開いた編成が無ければ何もしない', async () => {
    const h = makeEnv();
    const d = { forPlayer: { id: 1, name: 'ミリン' }, selectedAttr: 'water', slot: 2, orig: { attr: 'fire', slot: 1, damageB: 37.8, team: T('ABCDE') } };   // 画面で属性・枠を選び直していても消すのは開いた編成
    h.__setPreview(d);
    await h.handleMyDmgPreviewDelete();
    assert.deepEqual(h.env.deleted, [[1, 'fire', 1]], '開いた編成でなく画面で選び直した属性・枠を消した');
    assert.equal(h.env.document.__sheetClosed, 1, '消したのにシートを閉じない'); assert.equal(h.__getPreview(), null);
    // 待つ間に別の模擬を開き直した → そのシートは閉じない
    const g = makeEnv();
    const d1 = { forPlayer: { id: 1, name: 'ミリン' }, orig: { attr: 'fire', slot: 1, damageB: 37.8, team: T('ABCDE') } }, d2 = { forPlayer: { id: 1, name: 'ミリン' }, orig: null };
    g.__setPreview(d1);
    g.env._confirmGate = async () => { g.__setPreview(d2); return true; };
    await g.handleMyDmgPreviewDelete();
    assert.equal(g.env.document.__sheetClosed || 0, 0, '別に開き直したシートを閉じた'); assert.equal(g.__getPreview(), d2);
    // 開いた編成が無い (読み取りから開いた新しい模擬・空のマスの ＋) → 何もしない
    const n = makeEnv();
    n.__setPreview({ forPlayer: { id: 1, name: 'ミリン' }, orig: null });
    await n.handleMyDmgPreviewDelete();
    assert.equal(n.env.reads, 0); assert.deepEqual(n.env.deleted, []);
});

await t('✏️ 手で入力: 編成① / ② を押すとその編成の中身を開く (2026-12-05 ふるり「タブは切り替わるが中身が変わらない」) / 下書きは 属性 × 枠 (戻ったら続きから) / 消す対象も開いている編成 / 属性も同じ番号の枠を開く・同じ属性を押しても何もしない / スクショの読み取りは保存先だけ', async () => {
    const h = makeEnv();   // ミリン: 灼熱 ① 37.8 ABCDE / 水冷 ① 32.9 FGHIJ
    h._opsMockManual(1, 'fire', 1);
    let d = h.__getPreview();
    assert.deepEqual([d.slot, d.slotTouched, d.totalDamage, d.characters.join(''), d.orig], [1, true, 37.8e9, 'ABCDE', { attr: 'fire', slot: 1, damageB: 37.8, team: T('ABCDE') }], '開いた編成の中身');
    const r0 = h.__getRenders();
    h.handleMyDmgPreviewPickSlot(2);
    d = h.__getPreview();
    assert.deepEqual([d.slot, d.totalDamage, d.characters.join(''), d.orig, d.slotTouched], [2, null, '', null, true], '② (空き) を押したのに ① の中身のまま / 消す対象が ① のまま');
    assert.equal(h.__getRenders(), r0 + 1, '描き直していない');
    d.totalDamage = 20e9; d.characters[0] = 'Z';   // ② に入力
    h.handleMyDmgPreviewPickSlot(1);
    d = h.__getPreview();
    assert.deepEqual([d.slot, d.totalDamage, d.characters.join(''), d.orig && d.orig.slot], [1, 37.8e9, 'ABCDE', 1], '① に戻ったのに ① の中身でない');
    h.handleMyDmgPreviewPickSlot(2);
    d = h.__getPreview();
    assert.deepEqual([d.slot, d.totalDamage, d.characters.join('')], [2, 20e9, 'Z'], '② の入力中の中身を控えていない');
    h.handleMyDmgPreviewPickSlot(2);
    assert.equal(h.__getRenders(), r0 + 4, '同じ枠を押しても描き直すだけ');
    // 属性のチップ: その属性の同じ番号の枠を開く (中身は持って行かない・灼熱 ② の下書きは残る)。同じ属性をもう一度押しても何もしない (Codex 監査 771eae9)
    h.handleMyDmgPreviewPickAttr('fire');
    d = h.__getPreview();
    assert.deepEqual([d.selectedAttr, d.slot, d.totalDamage, d.characters.join('')], ['fire', 2, 20e9, 'Z'], '同じ属性を押しただけで下書きが消えた');
    h.handleMyDmgPreviewPickAttr('water');
    d = h.__getPreview();
    assert.deepEqual([d.selectedAttr, d.slot, d.totalDamage, d.characters.join(''), d.orig, d.slotTouched], ['water', 2, null, '', null, true], '水冷 ② (空き) を開いていない / 灼熱の中身を持って行った');
    h.handleMyDmgPreviewPickSlot(1);
    d = h.__getPreview();
    assert.deepEqual([d.slot, d.totalDamage, d.characters.join(''), d.orig], [1, 32.9e9, 'FGHIJ', { attr: 'water', slot: 1, damageB: 32.9, team: T('FGHIJ') }], '水冷の ① を開いていない');
    h.handleMyDmgPreviewPickAttr('fire');
    d = h.__getPreview();
    assert.deepEqual([d.selectedAttr, d.slot, d.totalDamage, d.characters.join(''), d.orig], ['fire', 1, 37.8e9, 'ABCDE', { attr: 'fire', slot: 1, damageB: 37.8, team: T('ABCDE') }], '灼熱に戻ったのに ① の登録でない / 消す対象が水冷のまま (下書きの orig — Codex 監査 fbaa11d)');
    h.handleMyDmgPreviewPickSlot(2);
    d = h.__getPreview();
    assert.deepEqual([d.slot, d.totalDamage, d.characters.join('')], [2, 20e9, 'Z'], '属性をまたいでも灼熱 ② の下書きが残っていない');
    h.handleMyDmgPreviewPickAttr('water'); h.handleMyDmgPreviewPickSlot(1);
    // 🗑 は開いている編成 (水冷 ①) を消す
    await h.handleMyDmgPreviewDelete();
    assert.deepEqual(h.env.deleted, [[1, 'water', 1]], '開いている編成でなく最初に開いた編成を消した');
    assert.equal(h.__getPreview(), null, '消したのにシートが閉じていない (下書きごと捨てる — Codex 監査 fbaa11d)');
    // スクショの読み取り (manual でない): 枠は保存先だけ (中身は変えない)・属性は中身を持って行く (従来どおり)
    const g = makeEnv();
    g.__setPreview({ manual: false, files: [{}], forPlayer: { id: 1, name: 'ミリン' }, selectedAttr: 'fire', slot: 1, totalDamage: 5e9, characters: T('QQQQQ') });
    g.handleMyDmgPreviewPickSlot(2);
    let e = g.__getPreview();
    assert.deepEqual([e.slot, e.totalDamage, e.characters.join(''), e.orig, e.slotTouched], [2, 5e9, 'QQQQQ', undefined, true], '読み取りの中身が変わった');
    g.handleMyDmgPreviewPickAttr('water');
    e = g.__getPreview();
    assert.deepEqual([e.selectedAttr, e.totalDamage, e.characters.join(''), e.slotTouched], ['water', 5e9, 'QQQQQ', false], '読み取りの属性の切り替えが変わった (中身を持って行く・保存先は既定を出し直す)');
    // 空のマスの ＋ (開いた編成なし): 既定の枠 (空いている若いもの = ①) が最初から決まっている → ② を押すと ② の登録を開く → ① に戻ると空 (新しい編成)
    const k = makeEnv({ players: [{ id: 1, name: 'ミリン', availableSlots: ['h17'], loadoutsByAttr: { fire: [{ slot: 2, dmgB: 11, team: T('KLMNO') }] } }] });
    k._opsMockManual(1, 'fire');
    let f = k.__getPreview();
    assert.deepEqual([f.slot, f.slotTouched, f.totalDamage, f.orig], [1, true, null, null], '＋ で枠が決まっていない');
    k.handleMyDmgPreviewPickSlot(1);
    f = k.__getPreview();
    assert.deepEqual([k.__getRenders(), f.slot, f.totalDamage, f.orig], [2, 1, null, null], '選択中の枠を押して描き直す以外のことが起きた');
    k.handleMyDmgPreviewPickSlot(2);
    f = k.__getPreview();
    assert.deepEqual([f.slot, f.totalDamage, f.characters.join(''), f.orig && f.orig.slot], [2, 11e9, 'KLMNO', 2]);
    k.handleMyDmgPreviewPickSlot(1);
    f = k.__getPreview();
    assert.deepEqual([f.slot, f.totalDamage, f.characters.join(''), f.orig], [1, null, '', null]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
