// ============================================================================
// 本人のホーム「📘 登録された模擬」の実行テスト
//   node tests/home-mocks.mjs
// ----------------------------------------------------------------------------
// index.html から renderMyMocksReadonly を切り出し、依存をスタブして**実際に実行**する。
// 行の組み立ては js/domain/mockIntake.js (readonlyRows) の本物を使う。
//
// なぜ要るか: テンプレートリテラルの中の未定義参照は実行しないと出ない (2026-09-07 の本番障害)。
// 2026-11-16 まではホームの 3 枠 (あなたの3凸) のテストと同じファイル (home-slots.mjs) だった — 3 枠は「従来の画面」と一緒に撤去した。
//
// index.html 側の関数シグネチャや依存を変えたら、ここのスタブも直すこと。
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

import '../js/domain/mockIntake.js';     // globalThis.mockIntakeDomain (📘 あなたの模擬の行)
import '../js/domain/selfMock.js';       // globalThis.selfMockDomain (別の属性どうしの同じキャラ・2026-12-06)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');

// 波括弧の対応で終端を決める。★ 引数のデフォルト値を本体と誤認しないよう `)` を先に探す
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

const ATTRS = [
    { key: 'fire', name: '灼熱' }, { key: 'water', name: '水冷' }, { key: 'electric', name: '電撃' },
    { key: 'iron', name: '鉄甲' }, { key: 'wind', name: '風圧' },
];

let pass = 0, fail = 0;
async function test(name, fn) {
    try { await fn(); console.log(`  ✅ ${name}`); pass++; }
    catch (e) { console.error(`  ❌ ${name}\n     ${e.constructor.name}: ${e.message}`); fail++; }
}

console.log('ホームの 📘 あなたの模擬:\n');

// ---- 📘 登録された模擬 (🧱 段階 1・2026-10-22): renderMyMocksReadonly を切り出して実際に走らせる ----
const SRC_MOCKS = cut('        async function renderMyMocksReadonly(identity)');
function runMocks({ lite = true, load = async () => [], who = { id: 7 }, season = null, avail = null, selfDom = true } = {}) {
    const els = { myMocksCard: { style: { display: 'none' } }, myMocksBody: { innerHTML: '' }, myMocksMeta: { textContent: '' } };
    const holder = { who };
    const env = {
        window: { mockIntakeDomain: globalThis.mockIntakeDomain, selfMockDomain: selfDom ? globalThis.selfMockDomain : undefined, supabaseLoadPlayerDamages: load,
            ...(avail ? { supabaseLoadAvailability: avail } : {}) },
        ...(season ? { ensureActiveSeasonLoaded: season } : {}),
        PT_ATTRS: ATTRS,
        document: { getElementById: (id) => els[id] || null },
        _memberLite: () => lite,
        getCurrentIdentity: () => holder.who,
        mockDamageOf: (r) => Number(r.damage_b) || 0,
        escapeHtml: (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        renderTeamSnippet: (team) => `<i class="team">${team.join(',')}</i>`,
        DC_ATTR_COLORS: Object.fromEntries(ATTRS.map(a => [a.key, '#123456'])), SLOT_JP: { 1: '①', 2: '②' },
        console: { warn: () => { } }, _myMocksSeq: 0,
    };
    const keys = Object.keys(env);
    const fn = new Function(...keys, `${SRC_MOCKS}\nreturn renderMyMocksReadonly;`)(...keys.map(k => env[k]));
    return { fn, els, holder };
}
const MOCK_ROWS = [
    { attribute: 'wind', slot: 1, characters: ['c', 'd', 'e', 'f', 'g'], damage_b: 28.1 },
    { attribute: 'wind', slot: 2, characters: ['a', 'b', 'h', 'i', 'j'], damage_b: 21.4 },
    { attribute: 'water', slot: 1, characters: ['k', 'l', 'm', 'n', 'o'], damage_b: 19.8 },
];

await test('★ 📘 あなたの模擬: lite のとき 属性ごとの編成を描き、編成ごとに「直す」・無い属性に「＋ スクショから」(2026-12-06・メタは N / 5 属性)', async () => {
    const t = runMocks({ load: async () => MOCK_ROWS });
    await t.fn({ id: 7 });
    assert.equal(t.els.myMocksCard.style.display, '', 'カードが出ていない');
    const out = t.els.myMocksBody.innerHTML;
    assert.ok(!/undefined|NaN|\[object/.test(out), `未定義参照: ${out.match(/.{40}(undefined|NaN|\[object).{40}/)?.[0]}`);
    assert.ok(out.includes('風圧PT') && out.includes('28.1') && out.includes('21.4') && out.includes('1 つ目') && out.includes('2 つ目'), '風圧の 2 編成が出ていない');
    assert.ok(!out.includes('編成①'), '枠の番号 (編成①) を見せている (メンバーには見せない・決めたこと ③)');
    assert.ok(out.includes('<i class="team">c,d,e,f,g</i>'), '編成のアイコンが出ていない');
    assert.equal((out.match(/未登録/g) || []).length, 3, '無い属性 (灼熱・電撃・鉄甲) が「未登録」になっていない');
    assert.ok(out.includes(`onclick="openMySelfMock('wind', 1)"`) && out.includes(`onclick="openMySelfMock('wind', 2)"`) && out.includes(`onclick="openMySelfMock('water', 1)"`), '編成ごとの「直す」が無い / 開く枠が違う');
    for (const a of ['fire', 'electric', 'iron']) assert.ok(out.includes(`onclick="openMySelfMock('${a}')"`), `無い属性 ${a} に「＋ スクショから」が無い`);
    assert.equal((out.match(/>直す</g) || []).length, 3, '「直す」の数が編成の数でない');
    assert.equal(t.els.myMocksMeta.textContent, '2 / 5 属性');
});
await test('★ 📘 あなたの模擬: ボスの順に並べる / B5 の弱点に 1 つだけで 18 時以降に出られる人に「＋ 2 編成目」/ 運営が除外した行は出さない / 別の属性の同じキャラはメモ', async () => {
    const bosses = [{ boss_number: 1, weakness: 'wind' }, { boss_number: 2, weakness: 'iron' }, { boss_number: 3, weakness: 'fire' }, { boss_number: 4, weakness: 'electric' }, { boss_number: 5, weakness: 'water' }];
    const rows = [
        { attribute: 'water', slot: 1, characters: ['k', 'l', 'm', 'n', 'o'], damage_b: 19.8 },
        { attribute: 'fire', slot: 1, characters: ['k', 'p', 'q', 'r', 's'], damage_b: 30 },
        { attribute: 'iron', slot: 1, characters: ['t', 'u', 'v', 'w', 'x'], damage_b: 99, excluded_at: '2026-12-01T00:00:00Z' },
    ];
    const t = runMocks({ load: async () => rows, season: async () => ({ season: { id: 1 }, bosses }), avail: async () => ['h20', 'h21'] });
    await t.fn({ id: 7 });
    const out = t.els.myMocksBody.innerHTML;
    assert.ok(!/undefined|NaN|\[object/.test(out), `未定義参照: ${out.match(/.{40}(undefined|NaN|\[object).{40}/)?.[0]}`);
    const pos = ['風圧PT', '鉄甲PT', '灼熱PT', '電撃PT', '水冷PT'].map(x => out.indexOf(x));
    assert.ok(pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1])), 'ボスの順 (風圧 → 鉄甲 → 灼熱 → 電撃 → 水冷) に並んでいない');
    assert.ok(!out.includes('99.0'), '運営が除外した行を出している');
    assert.ok(out.includes(`onclick="openMySelfMock('water', 'add')"`) && out.includes('＋ 2 編成目'), 'B5 の弱点の 2 編成目の入口が無い');
    assert.ok(/メモ: 灼熱と水冷に同じキャラ \(k\)/.test(out), '別の属性の同じキャラのメモが無い');
    assert.equal(t.els.myMocksMeta.textContent, '2 / 5 属性');
    // 18 時以降に出られない人には出さない
    const u = runMocks({ load: async () => rows, season: async () => ({ season: { id: 1 }, bosses }), avail: async () => ['h09'] });
    await u.fn({ id: 7 });
    assert.ok(!u.els.myMocksBody.innerHTML.includes('2 編成目'), '18 時以降に出られない人に 2 編成目を出している');
    // シーズン・参加可能時間が読めなくても描く (並びは属性の既定)
    const v = runMocks({ load: async () => rows, season: async () => { throw new Error('x'); }, avail: async () => { throw new Error('y'); } });
    await v.fn({ id: 7 });
    assert.equal(v.els.myMocksCard.style.display, '', 'シーズンが読めないとカードを出さない');
});
await test('📘 登録された模擬: 模擬タブがあるとき (full / 運営) は出さない / 取れなかった (null) ときは隠す (「未登録」に偽装しない)', async () => {
    const a = runMocks({ lite: false, load: async () => MOCK_ROWS });
    await a.fn({ id: 7 });
    assert.equal(a.els.myMocksCard.style.display, 'none'); assert.equal(a.els.myMocksBody.innerHTML, '');
    const b = runMocks({ load: async () => null });
    await b.fn({ id: 7 });
    assert.equal(b.els.myMocksCard.style.display, 'none', '取れなかったのに出している'); assert.equal(b.els.myMocksBody.innerHTML, '');
    const c = runMocks({ load: async () => { throw new Error('通信'); } });
    await c.fn({ id: 7 });
    assert.equal(c.els.myMocksCard.style.display, 'none', '例外で出している');
    const d = runMocks();
    await d.fn(null);
    assert.equal(d.els.myMocksCard.style.display, 'none');
});
await test('★ 📘 登録された模擬: 待っている間に名乗り直されたら書かない / 追い越された古い取得は捨てる', async () => {
    // 名乗り直し: 取得の間に別の人になった
    const t = runMocks({ load: async () => { t.holder.who = { id: 8 }; return MOCK_ROWS; } });
    await t.fn({ id: 7 });
    assert.equal(t.els.myMocksCard.style.display, 'none', '別の人の模擬を描いている'); assert.equal(t.els.myMocksBody.innerHTML, '');
    // 追い越し: 1 回目の取得が遅く、2 回目が先に終わる → 1 回目の結果は捨てる
    let release = null;
    const slow = new Promise(r => { release = r; });
    let n = 0;
    const u = runMocks({ load: async () => (++n === 1 ? (await slow, [{ attribute: 'fire', slot: 1, characters: ['x'], damage_b: 99.9 }]) : MOCK_ROWS) });
    const p1 = u.fn({ id: 7 });
    await u.fn({ id: 7 });
    assert.ok(u.els.myMocksBody.innerHTML.includes('28.1'), '2 回目が描けていない');
    release(); await p1;
    assert.ok(!u.els.myMocksBody.innerHTML.includes('99.9'), '追い越された古い取得で上書きしている');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
