// ============================================================================
// 本人のホーム「📸 あなたの模擬」(上に置く模擬のカード) と、メンバーのヒーローの実行テスト
//   node tests/home-mocks.mjs
// ----------------------------------------------------------------------------
// index.html から renderMyMocksReadonly (と並び・黒の受け渡し・開け閉めの小さな関数)・renderMyNextAction を切り出し、
// 依存をスタブして**実際に実行**する。段・数は js/domain/selfMock.js (homeSummary / homePhase)、18 時以降は mockIntake.js (b5SecondOf)、
// レイド日は opsStage.js (raidDayKey / jstDate)、決定の自分の凸は decidePlan.js (flat) の本物を使う。
//
// なぜ要るか: テンプレートリテラルの中の未定義参照は実行しないと出ない (2026-09-07 の本番障害)。
// 2026-12-07 (ふるり「レイド当日までは模擬の提出をヒーローカードと同等の優先度で上に」) に作り替えた:
//   ① ヒーローから模擬を出してこのカードを上に (前日まで = プロフィールの直後 / 当日 3 凸まで = ヒーローの直後)
//   ③ 「3 凸の組み方 N 通り」 ④ 撮り直しの催促はしない ⑤ 段は 3 凸ぶん → ボス 5 用 2 編成 → 5 属性・ボタンに属性の指定を付けない
// 2026-12-08 (ふるり「どんな編成を第1編成においているかわかりやすく」「第2編成、第3編成まで」「運営チームもメンバー同様に」) にもう一度作り替えた:
//   5 つのタイルと「登録した編成を見る・直す」をやめて属性ごとの行 (第1編成 + その下に第2・第3編成 = いつも出す)・運営のホームにも同じカード・
//   運営のヒーローも模擬を読まない・同じキャラの印は足りない理由のときだけ
//
// index.html 側の関数シグネチャや依存を変えたら、ここのスタブも直すこと。
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

import '../js/domain/mockIntake.js';     // globalThis.mockIntakeDomain (ボスの順・18 時以降)
import '../js/domain/selfMock.js';       // globalThis.selfMockDomain (teamsOf / homeSummary / homePhase / crossDups)
import '../js/domain/opsStage.js';       // globalThis.opsStageDomain (raidDayKey / jstDate)
import '../js/domain/decidePlan.js';     // globalThis.decidePlanDomain (flat = 決定の自分の凸)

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
    { key: 'fire', name: '灼熱', icon: './i/fire.png' }, { key: 'water', name: '水冷', icon: './i/water.png' }, { key: 'electric', name: '電撃', icon: './i/electric.png' },
    { key: 'iron', name: '鉄甲', icon: './i/iron.png' }, { key: 'wind', name: '風圧', icon: './i/wind.png' },
];
// ボスの順 = 風圧 → 鉄甲 → 灼熱 → 電撃 → 水冷 (ボス 5 の弱点 = 水冷)
const BOSSES = [{ boss_number: 1, weakness: 'wind' }, { boss_number: 2, weakness: 'iron' }, { boss_number: 3, weakness: 'fire' }, { boss_number: 4, weakness: 'electric' }, { boss_number: 5, weakness: 'water' }];
const HD = '2026-12-12';
const SEASON = { id: 42, hard_date: HD, is_active: true };
const T = (iso) => Date.parse(iso);   // JST で書く
const PRE3 = T('2026-12-09T12:00:00+09:00');     // あと 3 日
const PRE1 = T('2026-12-11T20:00:00+09:00');     // 明日が本番
const PRE0 = T('2026-12-12T02:00:00+09:00');     // ハード日の 2 時 = レイド日はまだ (きょう 5 時から本番)
const DAY = T('2026-12-12T20:00:00+09:00');      // レイド日
const DAY_LATE = T('2026-12-13T02:00:00+09:00'); // レイド日の翌 2 時 (まだレイド日)
const AFTER = T('2026-12-13T06:00:00+09:00');    // レイド日のあと

let pass = 0, fail = 0;
async function test(name, fn) {
    try { await fn(); console.log(`  ✅ ${name}`); pass++; }
    catch (e) { console.error(`  ❌ ${name}\n     ${e.constructor.name}: ${e.message}`); fail++; }
}
const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const noUndef = (out) => assert.ok(!/undefined|NaN|\[object|null</.test(out), `未定義参照: ${out.match(/.{40}(undefined|NaN|\[object|null<).{40}/)?.[0]}`);
const row = (attribute, slot, characters, damage_b, extra = {}) => ({ attribute, slot, characters, damage_b, ...extra });
const team = (p) => [1, 2, 3, 4, 5].map(i => `${p}${i}`);

console.log('ホームの 📸 あなたの模擬 / メンバーのヒーロー:\n');

// ---- 模擬のカード: renderMyMocksReadonly と小さな関数を切り出して実際に走らせる ----
const SRC_MOCKS = [
    cut('        function _homeRaidPhase(season)'),
    cut('        function _myMocksPlace(where)'),
    cut('        function _myMocksSetHero(state, identity)'),
    cut('        function _myMocksHide(card, identity)'),
    cut('        function _myMocksOnIdentityChange()'),
    cut('        async function renderMyMocksReadonly(identity)'),
].join('\n');
function el() {
    const cls = new Set();
    return {
        style: { display: 'none' }, innerHTML: '', textContent: '', hidden: false, dataset: {}, attrs: {},
        classList: { toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, remove: (c) => cls.delete(c), add: (c) => cls.add(c), contains: (c) => cls.has(c) },
        setAttribute(k, v) { this.attrs[k] = v; },
        _cls: cls,
    };
}
function runMocks({ lite = true, rows = [], ok = true, load = null, who = { id: 7 }, season = SEASON, bosses = BOSSES, avail = ['h20', 'h21'], now = PRE3,
    pub = null, attacks = null, attacksThrow = false, heroLiteSetup = false, sm = globalThis.selfMockDomain } = {}) {
    const els = { myMocksCard: el(), myMocksBody: el(), myMocksMeta: el(), myMocksTitle: el() };
    const body = el();
    const holder = { who, lite, heroCalls: 0, attackCalls: 0 };
    const env = {
        window: {
            mockIntakeDomain: globalThis.mockIntakeDomain, selfMockDomain: sm, opsStageDomain: globalThis.opsStageDomain, decidePlanDomain: globalThis.decidePlanDomain,
            supabaseLoadPlayerDamagesChecked: load || (async () => ({ ok, rows })),
            supabaseLoadAvailability: async () => avail,
            supabaseLoadMyAttacks: async () => { holder.attackCalls++; if (attacksThrow) throw new Error('通信'); return attacks || []; },
        },
        ensureActiveSeasonLoaded: async () => ({ season, bosses: season ? bosses : [] }),
        Date: { now: () => now },
        PT_ATTRS: ATTRS,
        document: { getElementById: (id) => els[id] || null, body },
        _memberLite: () => holder.lite,
        getCurrentIdentity: () => holder.who,
        mockDamageOf: (r) => Number(r.damage_b) || 0,
        fuzzyResolveCharacter: (c) => c,
        // キャラのアイコン: f で始まるキャラだけ画像がある (無いキャラは頭文字の札)
        resolveNikkeChar: (c) => ({ canonical: String(c), iconPath: /^f/.test(String(c)) ? `./c/${c}.webp` : null }),
        escapeHtml: esc,
        renderMyNextAction: () => { holder.heroCalls++; },
        console: { warn: () => { } }, Promise,
        _myPubState: pub,
        _myMocksSeq: 0, _myMocksHero: null, _heroLiteSetup: heroLiteSetup,
    };
    const keys = Object.keys(env);
    const api = new Function(...keys, `${SRC_MOCKS}\nreturn { render: renderMyMocksReadonly, phase: _homeRaidPhase, idChange: _myMocksOnIdentityChange, st: () => ({ hero: _myMocksHero, seq: _myMocksSeq }), setHeroSetup: (v) => { _heroLiteSetup = v; } };`)(...keys.map(k => env[k]));
    const out = () => els.myMocksBody.innerHTML;
    const card = els.myMocksCard;
    return { ...api, els, body, holder, out, card, black: () => card._cls.has('dc-hero'), place: () => (body._cls.has('mym-pre') ? 'pre' : body._cls.has('mym-day') ? 'day' : null) };
}

// 3 つのキャラ被りなしの編成 (灼熱・鉄甲・水冷 = ボス 5 の弱点に 1 つ)
const THREE = [row('fire', 1, team('f'), 41.2), row('iron', 1, team('i'), 52.0), row('water', 1, team('w'), 38.5)];
// 属性の行 (.mym-attr) の中身 / 編成の行のボタン (押すとその編成のシート)
const attrRow = (out, a) => { const m = out.match(new RegExp(`<div class="mym-attr a-${a}" data-attr="${a}">[\\s\\S]*?</div></div>(?=<div class="mym-attr|</div><div class="mym-rest|</div></div><div class="mym-side|$)`)); return m ? m[0] : ''; };
const loBtn = (a, slot, first = false) => `<button type="button" class="mym-lo${first ? ' first' : ''}" style="--col:${slot}" data-attr="${a}" data-slot="${slot}" onclick="openMySelfMock('${a}', ${slot})"`;
const dupCount = (out, name) => (out.match(new RegExp(`class="mym-f dup" title="${name}"`, 'g')) || []).length;

await test('★ 段 0 (前日まで・まだ 1 つも無い): 黒・プロフィールの直後・属性の行は無く、5 属性のアイコンのボタン (ボスの順)・「📸 スクショから登録する」は属性を付けない・逃げ道の 1 行', async () => {
    const t = runMocks({ rows: [] });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    assert.equal(t.card.style.display, '', 'カードが出ていない');
    assert.ok(t.black(), '段 0 なのに黒でない');
    assert.equal(t.place(), 'pre', 'プロフィールの直後に上げていない');
    assert.equal(t.els.myMocksTitle.textContent, '📸 模擬を登録しよう');
    assert.equal(t.els.myMocksMeta.textContent, 'レイドまで あと 3 日');
    const pos = ['wind', 'iron', 'fire', 'electric', 'water'].map(a => out.indexOf(`class="mym-add" data-attr="${a}" onclick="openMySelfMock('${a}')"`));
    assert.ok(pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1])), '属性のボタンがボスの順 (風圧 → 鉄甲 → 灼熱 → 電撃 → 水冷) でない / 押せない');
    assert.ok(out.includes('<div class="mym-rest"><span>属性</span>'), '1 つも無いのに「まだの属性」と言う (全部がまだ = ただの「属性」)');
    assert.ok(out.includes('<img src="./i/wind.png" alt="">B1<i aria-hidden="true">＋</i>') && out.includes('<img src="./i/water.png" alt="">B5'), '属性のボタンにアイコンとボスの番号が無い');
    assert.ok(!out.includes('class="mym-attr') && !out.includes('mym-cols'), '1 つも無いのに属性の行 / 表の見出しを出している');
    assert.ok(out.includes('onclick="_homeOpenSelfMock()">📸 スクショから登録する</button>'), '「📸 スクショから登録する」(属性なし) が無い');
    assert.ok(out.includes('それも難しければ Discord へ'), '逃げ道の 1 行が無い');
    assert.ok(!out.includes('mym-steps') && !out.includes('mym-more'), '1 つも無いのに段 / 「別の編成を足す」を出している');
    assert.ok(!/次は/.test(out), '「次は ○○」を付けている (ふるり ⑤)');
    assert.equal(t.card.dataset.step, 'zero');
    assert.deepEqual(t.st().hero, { pid: 7, seasonId: 42, black: true }, 'ヒーローに黒を渡していない');
});

await test('★ 段 1 (3 凸ぶんに足りない): 黒・見出し「あと N 部隊」・段 ① がいま 2 / 3・「📸 続きを登録する」・登録のある属性は行 (アイコン・B 番号・① ダメージ・5 人の顔・押すとその編成)・まだの属性はボタン', async () => {
    const t = runMocks({ rows: [row('fire', 1, team('f'), 41.2), row('iron', 1, team('i'), 52.0)] });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    assert.ok(t.black(), '段 1 なのに黒でない');
    assert.equal(t.els.myMocksTitle.textContent, '📸 3 凸ぶんまで あと 1 部隊');
    assert.ok(/data-step="three">① 3 凸ぶん 2 \/ 3</.test(out) && /class="mym-step now" data-step="three"/.test(out), '段 ① がいま (2 / 3) でない');
    assert.ok(/class="mym-step todo" data-step="b5">② ボス 5 用 2 編成 0 \/ 2</.test(out) && /class="mym-step todo" data-step="five">③ 5 属性 2 \/ 5</.test(out), '② ③ がまだ (todo) でない');
    assert.ok(out.includes('onclick="_homeOpenSelfMock()">📸 続きを登録する</button>'), '「📸 続きを登録する」が無い');
    const fire = attrRow(out, 'fire');
    assert.ok(fire.includes('<div class="mym-ic" title="灼熱PT"><img src="./i/fire.png" alt="灼熱"><span>B3</span></div>'), '属性の行にアイコンとボスの番号が無い');
    assert.ok(fire.includes(loBtn('fire', 1, true) + ` aria-label="灼熱PT 第1編成 41.2B を直す">`), '第1編成の行が無い / 押すとその編成 (枠 ①) のシートへ行かない');
    assert.ok(fire.includes('<span class="mym-no" aria-hidden="true">①</span><span class="mym-d">41.2<small>B</small></span>'), '番号とダメージが無い');
    assert.ok(fire.includes('<img loading="lazy" decoding="async" src="./c/f1.webp" alt="f1">'), '顔の絵が無い');
    assert.equal((fire.match(/class="mym-f"/g) || []).length, 5, '顔が 5 つでない');
    const iron = attrRow(out, 'iron');
    assert.ok(iron.includes('<span class="ph" role="img" aria-label="i1">i</span>'), '絵の無いキャラの頭文字の札が無い');
    const ai = out.indexOf('class="mym-attr a-iron"'), af = out.indexOf('class="mym-attr a-fire"');
    assert.ok(ai >= 0 && af > ai, '属性の行がボスの順 (鉄甲 B2 → 灼熱 B3) でない');
    assert.ok(out.includes('<div class="mym-rest"><span>まだの属性</span>') && ['wind', 'electric', 'water'].every(a => out.includes(`class="mym-add" data-attr="${a}"`)) && !out.includes('class="mym-add" data-attr="fire"'), 'まだの属性のボタンが違う');
    assert.ok(out.includes('<div class="mym-cols" aria-hidden="true">') && out.includes('<span>第1編成</span><span>第2編成</span><span>第3編成</span>'), 'PC の表の見出し (第1〜第3編成) が無い');
    assert.ok(out.includes(`class="mym-slot" style="--col:2" data-attr="fire" onclick="openMySelfMock('fire', 'add')">＋ 足す</button>`), 'PC の表の空きの列の「＋ 足す」が無い');
    assert.ok(!out.includes('mym-more'), '大きなボタンがあるのに「＋ 別の編成を足す」も出している (同じ意味のボタンを 2 つ置かない)');
    assert.ok(!out.includes('foot">スクショが無いとき'), '登録がある人に逃げ道の 1 行を出している (0 件のときだけ)');
    assert.ok(!out.includes('myMocksFold') && !out.includes('登録した編成を見る'), '畳む一覧が残っている (2026-12-08 から行がそのまま一覧)');
});

await test('★ ② がいま (3 凸ぶん済み・18 時以降に出られる・ボス 5 の弱点に 1 つ): 白・3 凸の組み方 N 通り・ボス 5 の弱点の行の「＋ 足す」(add)・ボタンは属性なし', async () => {
    const t = runMocks({ rows: THREE });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    assert.ok(!t.black(), '3 凸ぶんそろったのに黒');
    assert.equal(t.place(), 'pre');
    assert.equal(t.els.myMocksTitle.textContent, '📸 あなたの模擬');
    assert.ok(/class="mym-step done" data-step="three">① 3 凸ぶん ✓</.test(out) && /class="mym-step now" data-step="b5">② ボス 5 用 2 編成 1 \/ 2</.test(out) && /class="mym-step todo" data-step="five">③ 5 属性 3 \/ 5</.test(out), '段が ✓ / いま / まだ になっていない');
    assert.ok(out.includes('キャラ被りなしで組める 3 凸: <b>1 通り</b>。'), '3 凸の組み方 (N 通り) が無い');
    assert.ok(out.includes('18 時以降に出られるので、ボス 5 (水冷PT) の編成がもう 1 つあると'), '② の 1 行が無い');
    assert.ok(attrRow(out, 'water').includes(`class="mym-slot" style="--col:2" data-attr="water" onclick="openMySelfMock('water', 'add')"`), 'ボス 5 の弱点の行の「＋ 足す」が足す (add) で開かない');
    assert.ok(out.includes('onclick="_homeOpenSelfMock()">📸 続きを登録する</button>'), '未登録の属性があるのに「続きを登録する」が無い');
    assert.ok(!/次は|水冷を|水冷PT を登録/.test(out.replace(/18 時以降[^。]*。/, '')), 'ボタン・文に属性の指定がある');
    assert.equal(t.card.dataset.step, 'b5');
    assert.deepEqual(t.st().hero, { pid: 7, seasonId: 42, black: false });
});

await test('★ 18 時以降に出られない人は 2 段 (3 凸ぶん → 5 属性) / 時間が無い人も同じ', async () => {
    for (const avail of [['h09', 'h10'], []]) {
        const t = runMocks({ rows: THREE, avail });
        await t.render({ id: 7 });
        const out = t.out(); noUndef(out);
        assert.ok(!out.includes('data-step="b5"') && !out.includes('＋ 2 つ目') && !out.includes('18 時以降'), `18 時以降に出られない人 (${avail.join(',') || '時間なし'}) に ② を出している`);
        assert.ok(/class="mym-step done" data-step="three">① 3 凸ぶん ✓</.test(out) && /class="mym-step now" data-step="five">② 5 属性 3 \/ 5</.test(out), '2 段 (3 凸ぶん → 5 属性) になっていない');
        assert.ok(out.includes('好きな属性・編成を足すほど、運営が組める形が増えます。'), '③ の 1 行が無い');
    }
});

await test('★ 5 属性そろってボス 5 用だけ残る → 「＋ ボス 5 用の 2 編成目を登録する」(add) / 全部そろった → ボタンなし・撮り直しの 1 行だけ (催促しない)', async () => {
    const five = [...THREE, row('wind', 1, team('n'), 36.9), row('electric', 1, team('e'), 40.3)];
    const t = runMocks({ rows: five });
    await t.render({ id: 7 });
    let out = t.out(); noUndef(out);
    assert.ok(/class="mym-step now" data-step="b5"/.test(out) && /class="mym-step done" data-step="five">③ 5 属性 ✓</.test(out), '順番どおりでない人: ③ ✓ のまま ② がいま、になっていない');
    assert.ok(out.includes(`<button type="button" class="mym-main" onclick="openMySelfMock('water', 'add')">＋ ボス 5 用の 2 編成目を登録する</button>`), '5 属性そろって ② だけ残る人のボタンが違う');
    assert.ok(!out.includes('_homeOpenSelfMock()'), '未登録の属性が無いのに「続きを登録する」を出している (「＋ 別の編成を足す」も大きなボタンがあるので出さない)');
    assert.ok(!out.includes('mym-cap'), 'ボス 5 の弱点が 1 行なのに「第2編成からは Lv4」を出している');
    const all = [...five, row('water', 2, team('x'), 33.3)];
    const u = runMocks({ rows: all });
    await u.render({ id: 7 });
    out = u.out(); noUndef(out);
    assert.ok(!out.includes('class="mym-main"'), '全部そろったのに大きなボタンを出している (ボタンの監査 ③)');
    assert.ok(out.includes('全部そろっています。育成が進んだら、編成を押して撮り直すと数字が合います。'), '全部そろった人の 1 行が無い');
    assert.equal((out.match(/撮り直/g) || []).length, 1, '撮り直しを 2 回以上言っている (催促しない — ふるり ④)');
    assert.ok(/3 凸: <b>\d+ 通り<\/b>/.test(out), '3 凸の組み方が無い');
    assert.equal(u.card.dataset.step, 'done');
    const water = attrRow(out, 'water');
    assert.ok(water.includes(loBtn('water', 1, true)) && water.includes(loBtn('water', 2)) && water.includes('<span class="mym-no" aria-hidden="true">②</span><span class="mym-d">33.3<small>B</small></span>'), '第2編成がいつも出ていない (畳まない) / 番号・ダメージが無い');
    assert.ok(water.includes('<p class="mym-cap">第2編成からは Lv4 (ボス 5 が無限 HP になってから) で使います。</p>'), 'ボス 5 の弱点の第2編成に Lv4 の文が無い');
    assert.ok(!attrRow(out, 'fire').includes('mym-cap'), 'ボス 5 の弱点でない属性に Lv4 の文を出した');
    assert.ok(out.includes('<button type="button" class="mym-more" onclick="_homeOpenSelfMock()">＋ 別の編成を足す</button>'), '大きなボタンが無いのに「＋ 別の編成を足す」が無い');
    assert.ok(!/<p class="mym-why">/.test(out) && !out.includes('mym-f dup'), '足りている人に理由の文 / 同じキャラの印を出した');
});

await test('★ 5 属性あるのにキャラが被って 3 凸ぶんに足りない: ① がいま・黒・大きなボタンは出さず「＋ 別の編成を足す」・被るキャラに印と理由の文 / キャラの無い編成があれば N 通りを出さない', async () => {
    const shared = (p) => ['共通', `${p}2`, `${p}3`, `${p}4`, `${p}5`];
    const rows = ['fire', 'water', 'electric', 'iron', 'wind'].map(a => row(a, 1, shared(a[0]), 30));
    const t = runMocks({ rows });
    await t.render({ id: 7 });
    let out = t.out(); noUndef(out);
    assert.ok(t.black(), '3 凸ぶんに足りないのに黒でない');
    assert.ok(/class="mym-step now" data-step="three">① 3 凸ぶん 1 \/ 3</.test(out), '① がいま (1 / 3) でない');
    assert.ok(!out.includes('class="mym-main"'), '未登録の属性が無いのに大きなボタンを出している (開く先が「全部見ました」になる)');
    assert.ok(out.includes('キャラが被らない別の編成は「＋」から足せます。') && out.includes('<button type="button" class="mym-more" onclick="_homeOpenSelfMock()">＋ 別の編成を足す</button>'), '別の編成の足し方を言っていない / 入口が無い');
    assert.equal(dupCount(out, '共通'), 5, '3 凸ぶんに足りない理由の同じキャラ (共通) に印が無い');
    // 水冷と風圧はどちらも w2〜w5 (頭文字が同じ) → それも被り。灼熱だけの f2 には付けない
    assert.ok(dupCount(out, 'w2') === 2 && dupCount(out, 'f2') === 0 && out.includes('class="mym-f" title="f2"'), '被っていないキャラにも印を付けた / 被るキャラに付けていない');
    assert.ok(/<p class="mym-why">[^<]*キャラ被りなしで 1 部隊です。 <span class="mym-nw"><i class="mym-dot"><\/i>の付いたキャラ<\/span>が 2 つの編成に入っています。<\/p>/.test(out), '印の意味を黒い文で言っていない');
    assert.ok(/メモ: [^<]*同じキャラ \(共通\)/.test(out), '別の属性の同じキャラのメモが無い');
    // キャラの無い編成: squads は「被らない」と数える (3 凸ぶん ✓) が、N 通りは数えられないので出さない
    const u = runMocks({ rows: [row('fire', 1, [], 41), row('iron', 1, null, 52), row('water', 1, team('w'), 38)] });
    await u.render({ id: 7 });
    out = u.out(); noUndef(out);
    assert.ok(/data-step="three">① 3 凸ぶん ✓</.test(out), 'キャラの無い編成を「被らない」と数えていない (いままでのヒーローと同じ数え方)');
    assert.ok(!out.includes('通り'), 'キャラの無い編成があるのに 3 凸の組み方を出している (triples は null)');
    assert.ok(out.includes('<span class="mym-none">編成なし</span>'), '一覧の「編成なし」が無い');
});

await test('★ 運営が除外した行・ダメージの無い行は数えない / 同じ属性の同じ顔ぶれは 1 つ', async () => {
    const rows = [row('fire', 1, team('f'), 41.2), row('iron', 1, team('i'), 99, { excluded_at: '2026-12-01T00:00:00Z' }), row('water', 1, team('w'), 0),
        row('wind', 1, team('n'), 30), row('wind', 2, team('n'), 31)];
    const t = runMocks({ rows });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    assert.ok(!out.includes('99.0') && !out.includes('class="mym-attr a-iron"') && !out.includes('class="mym-attr a-water"') && out.includes('class="mym-add" data-attr="iron"') && out.includes('class="mym-add" data-attr="water"'), '除外・ダメージ 0 の行を登録として数えている');
    assert.ok(/data-step="three">① 3 凸ぶん 2 \/ 3</.test(out), '同じ顔ぶれの 2 行を 2 つと数えている');
    assert.ok(attrRow(out, 'wind').includes(loBtn('wind', 1, true)) && attrRow(out, 'wind').includes(loBtn('wind', 2)), '同じ顔ぶれの 2 行とも出す (いらないほうを消せるように)');
    assert.ok(out.includes('メモ: 風圧に同じ編成が重なって登録されています (1 つとして数えます)。いらないほうは、その編成を押して開いた中の 🗑 で消せます。'), '重なりのメモが無い');
    // ボス 5 の弱点に同じ顔ぶれが 2 行: 「＋ 足す」と大きなボタンは、足す (3 つ目の枠) ではなく「置き換える / 足す」を聞く開き方
    const b = runMocks({ rows: [...THREE.filter(r => r.attribute !== 'water'), row('wind', 1, team('n'), 30), row('electric', 1, team('e'), 30), row('water', 1, team('w'), 38.5), row('water', 2, team('w'), 39)] });
    await b.render({ id: 7 });
    const bo = b.out(); noUndef(bo);
    assert.ok(/data-step="b5">② ボス 5 用 2 編成 1 \/ 2</.test(bo), 'ボス 5 の同じ顔ぶれ 2 行を 2 編成と数えた');
    assert.ok(bo.includes(`class="mym-slot" style="--col:3" data-attr="water" onclick="openMySelfMock('water')">`) && !bo.includes(`openMySelfMock('water', 'add')`), '重なりのあるボス 5 で「足す」に直行する (重なりが残る)');
    assert.ok(bo.includes(`class="mym-main" onclick="openMySelfMock('water')">＋ ボス 5 用の 2 編成目を登録する`), '大きなボタンも聞く開き方にする');
    // 重なりが無ければ足す (add) のまま
    const c = runMocks({ rows: [...THREE, row('wind', 1, team('n'), 30), row('electric', 1, team('e'), 30)] });
    await c.render({ id: 7 });
    assert.ok(c.out().includes(`onclick="openMySelfMock('water', 'add')"`) && !c.out().includes('重なって'), '重なりが無いのに聞く開き方 / メモを出した');
    // シーズン無しのメモは 🗑 を案内しない (直す が無い)
    const d = runMocks({ rows, season: null });
    await d.render({ id: 7 });
    assert.ok(d.out().includes('風圧に同じ編成が重なって') && !d.out().includes('🗑'), 'シーズン無し (直す が無い) で 🗑 を案内した');
});

await test('★ ボス 5 の弱点の 2 編成: キャラが被っていれば ② はそろわない (文で言う・聞く開き方) / 3 凸ぶんに数えるのは Lv1〜3 で使える編成だけ (ボス 5 の弱点の枠 ② 以降は Lv4 だけ)', async () => {
    // 5 属性・3 凸ぶん済み・ボス 5 (水冷) に 2 編成だがキャラ w1 が被る
    const five = [row('wind', 1, team('n'), 30), row('iron', 1, team('i'), 52), row('fire', 1, team('f'), 41), row('electric', 1, team('e'), 40), row('water', 1, team('w'), 38.5), row('water', 2, ['w1', 'x2', 'x3', 'x4', 'x5'], 33)];
    const t = runMocks({ rows: five });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    assert.ok(/class="mym-step now" data-step="b5">② ボス 5 用 2 編成 1 \/ 2</.test(out), 'キャラが被る 2 編成で ② を済みにした (同じキャラは 1 日 1 回 = Lv4 の 2 凸目に使えない)');
    assert.ok(out.includes('ボス 5 (水冷PT) の編成どうしに同じキャラがいます'), '被っていることを言っていない');
    assert.ok(out.includes(`class="mym-slot" style="--col:3" data-attr="water" onclick="openMySelfMock('water')">`) && out.includes(`class="mym-main" onclick="openMySelfMock('water')">`), '被る 2 編成があるのに「足す」に直行する (3 つ目の枠に入り、被る行が残る)');
    assert.ok(!out.includes('全部そろっています'), '被っているのに全部そろったと言う');
    assert.equal(dupCount(out, 'w1'), 2, 'ボス 5 の編成どうしで被るキャラ (w1) に印が無い');
    assert.equal((out.match(/class="mym-f dup"/g) || []).length, 2, 'ボス 5 の被りの理由でないキャラに印を付けた (3 凸ぶんは足りている)');
    assert.ok(!out.includes('mym-nw'), '3 凸ぶんは足りているのに「印の付いたキャラ」の文を出した (ボス 5 の被りは下の 1 行が言う)');
    // 朝しか出られない人 (遅くない): 灼熱 + 水冷 ① (灼熱と被る) + 水冷 ② (被らない) → ソルバーは水冷 ② を Lv4 だけで使う → 3 凸ぶんは 2
    const morning = [row('fire', 1, team('f'), 41), row('water', 1, ['f1', 'y2', 'y3', 'y4', 'y5'], 38), row('water', 2, team('w'), 36), row('iron', 1, team('i'), 52)];
    const u = runMocks({ rows: morning, avail: ['h05', 'h06'] });
    await u.render({ id: 7 });
    const uo = u.out(); noUndef(uo);
    assert.ok(/data-step="three">① 3 凸ぶん 2 \/ 3</.test(uo) && u.black(), 'Lv4 でだけ使うボス 5 の 2 つ目を 3 凸ぶんに数えた');
    // 印は Lv1〜3 で使える編成の中だけ (灼熱 ① と水冷 ① の f1)。Lv4 だけの水冷 ② には付けない
    assert.equal(dupCount(uo, 'f1'), 2, '3 凸ぶんに足りない理由 (灼熱と水冷 ① の f1) に印が無い');
    assert.equal((uo.match(/class="mym-f dup"/g) || []).length, 2, 'Lv4 だけの編成にも印を付けた');
    assert.ok(attrRow(uo, 'water').includes('<p class="mym-cap">第2編成からは Lv4'), 'Lv4 の文が無い');
    // 枠 ① を消して ② ③ だけ残った: どれも Lv4 だけ → 文をその場合に合わせる
    const v = runMocks({ rows: [row('fire', 1, team('f'), 41), row('water', 2, team('w'), 36), row('water', 3, team('x'), 35)], avail: ['h05'] });
    await v.render({ id: 7 });
    const vw = attrRow(v.out(), 'water');
    assert.ok(vw.includes('第1編成が無いので、この属性の編成はどれも Lv4 (ボス 5 が無限 HP になってから) で使います。') && vw.includes(loBtn('water', 2, true)) && vw.includes('style="--col:2"'), '枠 ① が無いときの文 / 番号 (実際の枠) が違う');
    assert.ok(vw.includes(`class="mym-slot" style="--col:1" data-attr="water"`), '空いた枠 ① の列に「＋ 足す」が無い');
});

await test('★ 札: 明日が本番 / きょう 5 時から本番 (ハード日の 0〜4 時) / 当日は n / 5 属性 / ハード日が無ければ n / 5 属性', async () => {
    const a = runMocks({ rows: THREE, now: PRE1 }); await a.render({ id: 7 });
    assert.equal(a.els.myMocksMeta.textContent, '明日が本番'); assert.ok(a.els.myMocksMeta._cls.has('soon'));
    const b = runMocks({ rows: THREE, now: PRE0 }); await b.render({ id: 7 });
    assert.equal(b.els.myMocksMeta.textContent, 'きょう 5 時から本番'); assert.equal(b.place(), 'pre', 'ハード日の 2 時 (レイド日はまだ) を当日にしている');
    const c = runMocks({ rows: THREE, now: DAY, attacks: [] }); await c.render({ id: 7 });
    assert.equal(c.els.myMocksMeta.textContent, '3 / 5 属性'); assert.ok(!c.els.myMocksMeta._cls.has('soon'));
    const d = runMocks({ rows: THREE, season: { id: 42, hard_date: null } }); await d.render({ id: 7 });
    assert.equal(d.els.myMocksMeta.textContent, '3 / 5 属性'); assert.equal(d.place(), 'pre', 'ハード日が無いシーズンは前日まで (上に置く)');
});

await test('★ 当日: 自分の凸が 3 未満 = ヒーローの直後 (白) / 3 凸済み = いままでの位置 / 凸が読めない = 3 未満として上 / 翌 2 時もレイド日 / レイド日のあと・シーズン無し = いままでの位置', async () => {
    const a = runMocks({ rows: [], now: DAY, attacks: [{ id: 1 }] }); await a.render({ id: 7 });
    assert.equal(a.place(), 'day'); assert.ok(!a.black(), '当日に模擬のカードが黒 (黒はきょうの凸)');
    assert.equal(a.holder.attackCalls, 1, '当日の凸を読んでいない');
    const b = runMocks({ rows: [], now: DAY, attacks: [{ id: 1 }, { id: 2 }, { id: 3 }] }); await b.render({ id: 7 });
    assert.equal(b.place(), null, '3 凸済みなのに上に置いている'); assert.equal(b.card.style.display, '', '3 凸済みでもカードは出す (いままでの位置)');
    const c = runMocks({ rows: [], now: DAY, attacksThrow: true }); await c.render({ id: 7 });
    assert.equal(c.place(), 'day', '凸が読めないときに下げている (3 未満として上)');
    const d = runMocks({ rows: [], now: DAY_LATE, attacks: [] }); await d.render({ id: 7 });
    assert.equal(d.place(), 'day', 'レイド日の翌 2 時を当日にしていない');
    const e = runMocks({ rows: [], now: AFTER }); await e.render({ id: 7 });
    assert.equal(e.place(), null); assert.ok(!e.black()); assert.equal(e.holder.attackCalls, 0, '当日でないのに凸を読んでいる');
    // 配信カードが読んだ自分の凸 (人とシーズンが同じ) があればそれを使う
    const f = runMocks({ rows: [], now: DAY, attacks: [], pub: { viewerId: 7, seasonId: 42, myAttackRows: [{}, {}, {}] } }); await f.render({ id: 7 });
    assert.equal(f.place(), null, '配信カードの自分の凸 (3 凸) を使っていない'); assert.equal(f.holder.attackCalls, 0);
    const g = runMocks({ rows: [], now: DAY, attacks: [], pub: { viewerId: 8, seasonId: 42, myAttackRows: [{}, {}, {}] } }); await g.render({ id: 7 });
    assert.equal(g.place(), 'day', '別の人の配信カードの凸を使っている');
});

await test('★ シーズン無し: いままでの位置・白・編成の行は押せない (div)・大きなボタンも足す入口も無い・「始まっていません」', async () => {
    const t = runMocks({ rows: THREE, season: null });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    assert.equal(t.card.style.display, ''); assert.equal(t.place(), null); assert.ok(!t.black());
    assert.ok(!out.includes('<button type="button" class="mym-lo') && out.includes('<div class="mym-lo first" style="--col:1" data-attr="fire" data-slot="1">'), 'シーズンが無いのに編成の行を押せる (シートは「始まっていません」だけ)');
    assert.ok(!out.includes('<button') && !out.includes('openMySelfMock') && !out.includes('mym-go'), 'シーズンが無いのに押すものを置いている (ボタンの監査 ③)');
    assert.ok(out.includes('いまはシーズンが始まっていません。'));
    assert.equal(t.els.myMocksMeta.textContent, '3 / 5 属性');
});

await test('★ 決定のあと (自分の凸がある): 前日まで「決定は自動では変わりません」/ 当日「あとのブロックを組むときに使います」/ 自分の凸が無い決定・別の人・別のシーズンでは出さない', async () => {
    const plan = { decided: { blocks: [] }, levels: [{ level: 1, bosses: [{ bossNumber: 1, attacks: [{ memberId: 7, dmgB: 30 }] }] }] };
    const pub = (o = {}) => ({ viewerId: 7, seasonId: 42, decidedCurrent: true, plan, myAttackRows: [], ...o });
    const a = runMocks({ rows: THREE, pub: pub() }); await a.render({ id: 7 });
    assert.ok(a.out().includes('<p class="mym-warn">あなたの凸はもう決まっています。模擬を直した・足したときは、Discord で運営に一言ください (決定は自動では変わりません)。</p>'), '前日の決定のあとの文が無い');
    const b = runMocks({ rows: THREE, now: DAY, pub: pub() }); await b.render({ id: 7 });
    assert.ok(b.out().includes('(あとのブロックを組むときに使います)'), '当日の決定のあとの文が無い');
    const other = { decided: { blocks: [] }, levels: [{ level: 1, bosses: [{ bossNumber: 1, attacks: [{ memberId: 8, dmgB: 30 }] }] }] };
    for (const p of [pub({ plan: other }), pub({ viewerId: 8 }), pub({ seasonId: 41 }), pub({ decidedCurrent: false })]) {
        const c = runMocks({ rows: THREE, pub: p }); await c.render({ id: 7 });
        assert.ok(!c.out().includes('mym-warn'), '自分の凸が無い / 別の人・別のシーズン・従来の配信 なのに決定のあとの文を出している');
    }
    // カードを上げていないとき (当日に 3 凸済み・レイドのあと) は言わない — もう組む凸が無い
    for (const o of [{ now: DAY, pub: pub({ myAttackRows: [{}, {}, {}] }) }, { now: AFTER, pub: pub() }]) {
        const d = runMocks({ rows: THREE, ...o }); await d.render({ id: 7 });
        assert.ok(!d.out().includes('mym-warn'), '3 凸済み / レイドのあと なのに「決まっています。Discord で一言」を出している');
    }
});

await test('★ 第2・第3編成はいつも出す (畳まない) / 15 編成なら足す入口を出さない / 足りている人には同じキャラの印もメモも出さない', async () => {
    const letters = 'ABCDEFGHIJKLMNO';
    const full = ['wind', 'iron', 'fire', 'electric', 'water'].flatMap((a, i) => [1, 2, 3].map(n => row(a, n, team(`${letters[i * 3 + n - 1]}`), 20 + n)));
    const t = runMocks({ rows: full });
    await t.render({ id: 7 });
    const out = t.out(); noUndef(out);
    for (const a of ['wind', 'iron', 'fire', 'electric', 'water']) {
        const r = attrRow(out, a);
        assert.ok([1, 2, 3].every(n => r.includes(loBtn(a, n, n === 1))), `${a} の第1〜第3編成が出ていない`);
        assert.ok(!r.includes('mym-slot'), `${a} は 3 つ埋まっているのに「＋ 足す」を出した`);
    }
    assert.ok(!out.includes('mym-more') && !out.includes('class="mym-main"') && !out.includes('mym-rest'), '15 編成なのに足す入口 / まだの属性を出した');
    assert.equal(t.card.dataset.step, 'done');
    // 別の属性どうしで同じキャラがいても、3 凸ぶん・ボス 5 用が足りていれば印もメモも出さない (顔が見えているので)
    const rows = [...THREE, row('wind', 1, ['c', 'n2', 'n3', 'n4', 'n5'], 30), row('electric', 1, ['c', 'e2', 'e3', 'e4', 'e5'], 30)];
    const u = runMocks({ rows, avail: ['h09'] });
    await u.render({ id: 7 });
    assert.ok(!u.out().includes('mym-f dup') && !/メモ: [^<]*同じキャラ/.test(u.out()), '足りているのに同じキャラの印 / メモを出した');
});

await test('★ 運営のホームにも同じカード (lite でない): 同じ置き場所・同じ黒の決まり・ほかの人のぶんは 👥 › 📸 模擬 と言う', async () => {
    const t = runMocks({ rows: [], lite: false });
    await t.render({ id: 7 });
    assert.equal(t.card.style.display, '', '運営のホームに出ていない');
    assert.ok(t.black() && t.place() === 'pre', '運営のホームで置き場所・黒が違う');
    assert.deepEqual(t.st().hero, { pid: 7, seasonId: 42, black: true }, '運営のヒーローに黒を渡していない');
    const u = runMocks({ rows: THREE, lite: false });
    await u.render({ id: 7 });
    assert.ok(u.out().includes('ほかの人のぶんは 運営 › 👥 › 📸 模擬 で。') && !u.out().includes('Discord へ (運営が登録します)'), '運営に向けた文になっていない');
    const m = runMocks({ rows: THREE, lite: true });
    await m.render({ id: 7 });
    assert.ok(m.out().includes('それも難しければ Discord へ (運営が登録します)') && !m.out().includes('📸 模擬 で。'), 'メンバーに運営向けの文を出した');
    // 待っている間に運営の画面へ切り替わった → 隠さない (同じカード)
    const w = runMocks({ load: async () => { w.holder.lite = false; return { ok: true, rows: THREE }; } });
    await w.render({ id: 7 });
    assert.equal(w.card.style.display, '', '運営に切り替わったら隠した');
});

await test('★ 隠す: 読めなかった ({ok:false})・例外・名乗りなし — どれも並びの class を外す・「未登録」に偽装しない', async () => {
    for (const o of [{ ok: false }, { load: async () => { throw new Error('通信'); } }, { load: async () => null }]) {
        const t = runMocks({ rows: THREE, ...o });
        t.body.classList.add('mym-pre'); t.card.classList.add('dc-hero');
        await t.render({ id: 7 });
        assert.equal(t.card.style.display, 'none', `隠していない (${JSON.stringify(Object.keys(o))})`);
        assert.equal(t.place(), null, '並びの class が残っている'); assert.ok(!t.black(), '黒が残っている');
        assert.ok(!t.out().includes('未登録') && !t.out().includes('mym-'), '読めなかったのに描いている');
    }
    const n = runMocks({ rows: THREE }); n.body.classList.add('mym-day');
    await n.render(null);
    assert.equal(n.card.style.display, 'none'); assert.equal(n.place(), null);
});

await test('★ 待っている間に名乗り直されたら書かない / 追い越された古い取得は捨てる', async () => {
    const t = runMocks({ load: async () => { t.holder.who = { id: 8 }; return { ok: true, rows: THREE }; } });
    await t.render({ id: 7 });
    assert.equal(t.card.style.display, 'none', '別の人の模擬を描いている'); assert.equal(t.out(), ''); assert.equal(t.place(), null);
    let release = null;
    const slow = new Promise(r => { release = r; });
    let n = 0;
    const u = runMocks({ load: async () => (++n === 1 ? (await slow, { ok: true, rows: [row('fire', 1, team('z'), 99.9)] }) : { ok: true, rows: THREE }) });
    const p1 = u.render({ id: 7 });
    await u.render({ id: 7 });
    assert.ok(u.out().includes('52.0B'), '2 回目が描けていない');
    release(); await p1;
    assert.ok(!u.out().includes('99.9'), '追い越された古い取得で上書きしている');
});

await test('★ 黒いカードは 1 枚: 黒が変わったら、メンバーの S1 / S2 を出しているヒーローだけ描き直す (同じなら描き直さない)', async () => {
    const t = runMocks({ rows: [], heroLiteSetup: true });
    await t.render({ id: 7 });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(t.holder.heroCalls, 1, '黒になったのにヒーローを描き直していない');
    await t.render({ id: 7 });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(t.holder.heroCalls, 1, '黒が同じなのにヒーローを描き直している');
    const u = runMocks({ rows: [], heroLiteSetup: false });
    await u.render({ id: 7 });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(u.holder.heroCalls, 0, 'S1 / S2 を出していないヒーローを描き直している');
});

await test('★ 黒が変わったら描き直す: 同じ人・同じシーズンでも 黒 → 白 で S1 / S2 のヒーローを描き直す', async () => {
    let rows = [];
    const v = runMocks({ load: async () => ({ ok: true, rows }), heroLiteSetup: true });
    await v.render({ id: 7 });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(v.holder.heroCalls, 1); assert.equal(v.st().hero.black, true);
    rows = THREE;
    await v.render({ id: 7 });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(v.st().hero.black, false);
    assert.equal(v.holder.heroCalls, 2, '同じ人・同じシーズンで黒 → 白になったのにヒーローを描き直していない (S1 / S2 が白のまま = 黒が 0 枚)');
});

await test('★ 隠すときはヒーローへ渡した黒も片付ける: 読めなかった・例外 — 黒だった S1 / S2 のヒーローを描き直す (黒が 0 枚にならない)', async () => {
    for (const o of [{ ok: false }, { load: async () => { throw new Error('通信'); } }]) {
        let first = true;
        const base = { ...o };
        const t = runMocks({ heroLiteSetup: true, load: async () => (first ? { ok: true, rows: [] } : (base.load ? base.load() : { ok: base.ok !== false, rows: [] })) });
        await t.render({ id: 7 });
        await Promise.resolve(); await Promise.resolve();
        assert.equal(t.st().hero.black, true); const calls = t.holder.heroCalls;
        first = false;
        await t.render({ id: 7 });
        await Promise.resolve(); await Promise.resolve();
        assert.equal(t.st().hero, null, `隠したのにヒーローへ渡した黒が残っている (${JSON.stringify(Object.keys(o))})`);
        assert.equal(t.holder.heroCalls, calls + 1, `隠したのに S1 / S2 のヒーローを描き直していない (${JSON.stringify(Object.keys(o))})`);
    }
});

await test('★ 名乗り直し: カード・並び・黒・ヒーローへ渡した黒を同期的に外し、世代を進める (A → B → A で前の A の遅れた応答を描かない)', async () => {
    const t = runMocks({ rows: [] });
    await t.render({ id: 7 });
    assert.equal(t.card.style.display, ''); assert.equal(t.place(), 'pre'); assert.ok(t.black());
    const seq0 = t.st().seq;
    t.holder.who = { id: 8 }; t.idChange();
    assert.equal(t.card.style.display, 'none', '名乗り直したのに前の人のカードが出ている');
    assert.equal(t.place(), null, '名乗り直したのに並びの class が残っている'); assert.ok(!t.black(), '黒が残っている');
    assert.equal(t.st().hero, null, 'ヒーローへ渡した黒が残っている'); assert.equal(t.st().seq, seq0 + 1, '世代を進めていない');
    // A → B → A: 前の A の遅い取得は、名乗り直しで世代が進むので描かない
    let release = null; const slow = new Promise(r => { release = r; });
    let n = 0;
    const u = runMocks({ load: async () => (++n === 1 ? (await slow, { ok: true, rows: [row('fire', 1, team('z'), 77.7)] }) : { ok: true, rows: THREE }) });
    const p1 = u.render({ id: 7 });
    u.holder.who = { id: 8 }; u.idChange();
    u.holder.who = { id: 7 }; u.idChange();
    await u.render({ id: 7 });
    release(); await p1;
    assert.ok(!u.out().includes('77.7') && u.out().includes('52.0B'), 'A → B → A で前の A の遅れた応答を描いた');
    // 起動の途中 (let がまだ評価されていない) でも落ちない
    const src = cut('        function _myMocksOnIdentityChange()');
    assert.doesNotThrow(() => new Function(`${src}\n_myMocksOnIdentityChange(); let _myMocksSeq = 0; let _myMocksHero = null; function _myMocksPlace() {}`)(), '起動の途中で呼ばれると落ちる');
});

await test('★ いまの名乗りでない人のぶんは何もしない: 世代を進めない (いまの人の描きかけを捨てない)・カードに触らない', async () => {
    let release = null; const slow = new Promise(r => { release = r; });
    const t = runMocks({ load: async () => (await slow, { ok: true, rows: THREE }) });
    const p = t.render({ id: 7 });
    const seq = t.st().seq;
    await t.render({ id: 8 });   // 前の人 (8) の配信カードが遅れて呼んだ
    assert.equal(t.st().seq, seq, '前の人のぶんで世代を進めた');
    release(); await p;
    assert.equal(t.card.style.display, '', 'いまの人の描きかけを捨てた'); assert.ok(t.out().includes('52.0B'));
});

// ---- ヒーロー (renderMyNextAction): メンバーも運営も模擬の状態を出さない・模擬を読まない (2026-12-08 から運営も) ----
const SRC_HERO = [cut('        function _homeRaidPhase(season)'), cut('        async function renderMyNextAction(identity)')].join('\n');
function runHero({ lite = true, season = SEASON, now = PRE3, setup = { needPush: false, needTime: false }, mocksHero = null, pub = null, attacks = [], damages = [], opsMode = !lite, onSetup = null, sm = globalThis.selfMockDomain } = {}) {
    const card = el();
    const sub = el();
    const holder = { loadDamages: 0, setupCalls: 0 };
    const env = {
        window: {
            selfMockDomain: sm, opsStageDomain: globalThis.opsStageDomain, mockIntakeDomain: globalThis.mockIntakeDomain, decidePlanDomain: globalThis.decidePlanDomain,
            supabaseLoadPlayerDamages: async () => { holder.loadDamages++; return damages; },
            supabaseLoadMyAttacks: async () => attacks,
        },
        seasonStore: { ensure: async () => ({ season, bosses: season ? BOSSES : [] }) },
        Date: Object.assign(function (...a) { return a.length ? new globalThis.Date(...a) : new globalThis.Date(now); }, { now: () => now }),
        document: { getElementById: (id) => (id === 'myNextActionCard' ? card : id === 'homePageSubtitle' ? sub : null) },
        _memberLite: () => lite, _opsMode: opsMode,
        _getMySetupNeeds: async () => { holder.setupCalls++; if (onSetup) onSetup(); return setup; },
        _myPubState: pub, _myTodayAttacksCache: null,
        mockDamageOf: (r) => Number(r.damage_b) || 0, fuzzyResolveCharacter: (c) => c,
        PT_ATTRS: ATTRS, console: { warn: () => { } },
        _nextActionSeq: 0, _myMocksHero: mocksHero, _heroLiteSetup: false,
    };
    const keys = Object.keys(env);
    const api = new Function(...keys, `${SRC_HERO}\nreturn { render: renderMyNextAction, st: () => ({ setup: _heroLiteSetup }), setMocksHero: (v) => { _myMocksHero = v; } };`)(...keys.map(k => env[k]));
    return { ...api, card, sub, holder, black: () => card._cls.has('dc-hero') };
}

await test('★ メンバーのヒーロー: 模擬を読まない・模擬の状態 (C0 / C1 / B1 / C2 / C3) を出さない — 前日より前で通知も時間も済んでいれば隠す', async () => {
    const t = runHero();
    await t.render({ id: 7 });
    assert.equal(t.holder.loadDamages, 0, 'メンバーのヒーローが模擬を読んでいる');
    assert.equal(t.card.style.display, 'none', '出すものが無いのに出している');
    assert.ok(t.sub.textContent.includes('シーズン開催中'), '見出しの下の文を書いていない');
    for (const now of [PRE3, PRE1, AFTER]) {
        const u = runHero({ now });
        await u.render({ id: 7 });
        assert.ok(!/模擬|部隊|openMySelfMock|属性提出/.test(u.card.innerHTML), `メンバーのヒーローに模擬の文・ボタンがある (${new Date(now).toISOString()})`);
    }
});
await test('★ メンバーのヒーロー: 前日は「明日が本番です」(模擬の文なし) / ハード日の 2 時は「きょう 5 時から本番です」/ 当日は きょうの凸 (黒) / シーズン無しは お休み', async () => {
    const a = runHero({ now: PRE1 }); await a.render({ id: 7 });
    assert.ok(a.card.innerHTML.includes('⏰ 明日が本番です') && a.card.innerHTML.includes('凸は運営がブロックごとに決めます') && !a.black(), '前日の B2 が違う');
    const b = runHero({ now: PRE0 }); await b.render({ id: 7 });
    assert.ok(b.card.innerHTML.includes('⏰ きょう 5 時から本番です'), 'ハード日の 0〜4 時の B2 が違う');
    const c = runHero({ now: DAY, attacks: [{}] }); await c.render({ id: 7 });
    assert.ok(c.card.innerHTML.includes('残り2凸') && c.card.innerHTML.includes("_heroGotoToday()") && c.black(), '当日の A1 が違う');
    const d = runHero({ season: null }); await d.render({ id: 7 });
    assert.ok(d.card.innerHTML.includes('📊 シーズンはお休み中') && d.card.style.display === '', 'シーズン無しの D が違う');
    const plan = (id) => ({ decided: { blocks: [] }, levels: [{ level: 1, bosses: [{ bossNumber: 1, attacks: [{ memberId: id, dmgB: 30 }] }] }] });
    const e = runHero({ now: PRE1, pub: { viewerId: 7, seasonId: 42, decidedCurrent: true, plan: plan(7) } }); await e.render({ id: 7 });
    assert.ok(e.card.innerHTML.includes('あなたの凸は「📅 きょうの凸」'), '決定のあとの前日の文が違う');
    // 決定にあなたの凸が無い (ほかのブロックだけ決まった)・別のシーズンの写し → 「運営がブロックごとに決めます」(模擬のカードの「決まっています」と同じ判定)
    for (const pub of [{ viewerId: 7, seasonId: 42, decidedCurrent: true, plan: plan(8) }, { viewerId: 7, seasonId: 41, decidedCurrent: true, plan: plan(7) }]) {
        const f = runHero({ now: PRE1, pub }); await f.render({ id: 7 });
        assert.ok(f.card.innerHTML.includes('凸は運営がブロックごとに決めます') && !f.card.innerHTML.includes('あなたの凸は'), `決定にあなたの凸が無いのに「出ています」と言う (${JSON.stringify(pub.seasonId)})`);
    }
});
await test('★ メンバーのヒーロー: 🔔 / ⏰ は、模擬のカードが黒 (同じ人・同じシーズン) の間は白・それ以外は黒 / S1 / S2 を出しているときだけ印を立てる', async () => {
    const a = runHero({ setup: { needPush: true } }); await a.render({ id: 7 });
    assert.ok(a.card.innerHTML.includes('🔔 通知を設定しよう') && a.black(), '模擬のカードがまだのとき S1 が黒でない');
    assert.equal(a.st().setup, true, 'S1 を出しているのに印を立てていない');
    const b = runHero({ setup: { needPush: true }, mocksHero: { pid: 7, seasonId: 42, black: true } }); await b.render({ id: 7 });
    assert.ok(!b.black(), '模擬のカードが黒なのに S1 も黒 (黒は 1 枚)');
    const c = runHero({ setup: { needTime: true }, mocksHero: { pid: 7, seasonId: 42, black: true } }); await c.render({ id: 7 });
    assert.ok(c.card.innerHTML.includes('Discord') && !c.black(), '模擬のカードが黒なのに S2 も黒');
    for (const mh of [{ pid: 8, seasonId: 42, black: true }, { pid: 7, seasonId: 41, black: true }, { pid: 7, seasonId: 42, black: false }]) {
        const d = runHero({ setup: { needPush: true }, mocksHero: mh }); await d.render({ id: 7 });
        assert.ok(d.black(), `別の人・別のシーズン・白の模擬のカードで S1 を白にしている (${JSON.stringify(mh)})`);
    }
    const e = runHero({ now: PRE1 }); await e.render({ id: 7 });
    assert.equal(e.st().setup, false, 'B2 なのに S1 / S2 の印を立てている');
    // 通知・時間の確認を待つ間に模擬のカードが黒になった (その間はヒーローの印が下りているので、模擬のカードからの描き直しは来ない) → 待ったあとに読んで白にする
    let f = null;
    f = runHero({ setup: { needPush: true }, onSetup: () => f.setMocksHero({ pid: 7, seasonId: 42, black: true }) });
    await f.render({ id: 7 });
    assert.ok(f.card.innerHTML.includes('🔔 通知を設定しよう') && !f.black(), '待つ間に模擬のカードが黒になったのに S1 も黒 (黒が 2 枚)');
});
await test('★ 運営のヒーローも模擬を読まない・模擬の文を出さない (カードが受け持つ): 前日は「運営 › 🧱 組む で決めます」/ ⏰ は自分の参加可能時間 / 🔔 ⏰ の黒は模擬のカードと受け渡す', async () => {
    for (const now of [PRE3, PRE1, AFTER]) {
        const a = runHero({ lite: false, now, damages: [] }); await a.render({ id: 7 });
        assert.equal(a.holder.loadDamages, 0, '運営のヒーローが模擬を読んでいる');
        assert.ok(!/模擬|部隊|_gotoOpsMockIntake|openMySelfMock/.test(a.card.innerHTML), `運営のヒーローに模擬の文・ボタンがある (${new Date(now).toISOString()})`);
    }
    const b = runHero({ lite: false, now: PRE1 }); await b.render({ id: 7 });
    assert.ok(b.card.innerHTML.includes('⏰ 明日が本番です') && b.card.innerHTML.includes('凸は 運営 › 🧱 組む で決めます。'), '運営の前日の B2 が違う');
    const c = runHero({ lite: false, setup: { needTime: true } }); await c.render({ id: 7 });
    assert.ok(c.card.innerHTML.includes('⏰ 参加可能時間を教えてください') && c.card.innerHTML.includes('_heroOpenMyOpsAvail()') && c.black(), '運営の S2 が違う');
    assert.equal(c.st().setup, true, '運営の S2 で印を立てていない (模擬のカードの黒と受け渡せない)');
    const d = runHero({ lite: false, setup: { needPush: true }, mocksHero: { pid: 7, seasonId: 42, black: true } }); await d.render({ id: 7 });
    assert.ok(d.card.innerHTML.includes('🔔 通知を設定しよう') && !d.black(), '運営でも模擬のカードが黒なら S1 は白 (黒は 1 枚)');
});

await test('★ 公開の直後に古い selfMock.js がキャッシュに残っている (homeSummary / homePhase / maxDisjoint が無い): 落とさない — 模擬のカードは隠す・ヒーローは描く', async () => {
    const old = { ...globalThis.selfMockDomain }; delete old.homeSummary; delete old.homePhase; delete old.maxDisjoint;
    const t = runMocks({ rows: THREE, sm: old });
    t.body.classList.add('mym-pre');
    await t.render({ id: 7 });
    assert.equal(t.card.style.display, 'none', '古い JS のまま模擬のカードを描こうとした'); assert.equal(t.place(), null);
    for (const lite of [true, false]) {
        const h = runHero({ lite, sm: old, now: PRE1, damages: [] });
        await h.render({ id: 7 });   // 落ちない
        assert.ok(h.card.innerHTML.length > 0 || h.card.style.display === 'none', 'ヒーローが描けない');
    }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
