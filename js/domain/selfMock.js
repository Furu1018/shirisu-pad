// ============================================================================
// 📸 自分の模擬を登録する — 純ロジック (2026-12-06 ふるり 第47回の依頼「メンバーが自分で模擬を登録できるように」・
//   モック docs/模擬登録の入り口モック_2026-12-06.html の §2〜§5・決めたこと ①〜⑧)
// ----------------------------------------------------------------------------
// 1 属性ずつ、模擬戦の 結果画面 (ボス名・TOTAL DAMAGE) と 戦闘履歴 (5 人の名前) の 2 枚を読み取って保存する。
// スクショが無い人は同じシートの ✏️ 手で入力 (ダメージ + 5 人)。ここは「どの属性が済んだか・次はどれか・読み取りで何が足りないか・
// 保存してよいか・どの枠 (編成①②③) に入れるか・打ち間違いの確認・候補の編成」を決めるだけ。
// 読み取り (AI)・保存 (_saveMockFor)・削除 (_deleteMockFor) は index.html の今の経路をそのまま使う。
// DOM 非依存。node tests/run-tests.mjs で検証
// ============================================================================
(function (root) {
    'use strict';
    const ATTR_KEYS = ['fire', 'water', 'electric', 'iron', 'wind'];
    const ATTR_JP = { fire: '灼熱', water: '水冷', electric: '電撃', iron: '鉄甲', wind: '風圧' };
    const SLOTS = [1, 2, 3];
    const isAttr = (a) => ATTR_KEYS.includes(a);
    const names = (arr) => (Array.isArray(arr) ? arr : []).filter(c => typeof c === 'string' && c.trim()).map(c => c.trim());
    const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

    /**
     * いまの登録 (player_damages の行) を属性ごとの編成にする。ダメージの無い行は登録として数えない (ホームのヒーローと同じ: mockDamageOf > 0)。
     *   運営除外の印 (excluded_at) の付いた行は画面に出ていない = 数えない。枠は ①〜③ だけ
     * @param {Array<Object>} rows  player_damages の行 { attribute, slot, characters, excluded_at, ... }
     * @param {(row:Object)=>number} damageOf  代表のダメージ (B)。index.html の mockDamageOf
     * @returns {Object<string, Array<{slot:number, team:string[], dmgB:number}>>}  5 属性すべての鍵を持つ (無い属性は [])
     */
    function teamsOf(rows, damageOf) {
        const dmg = typeof damageOf === 'function' ? damageOf : (r) => Number(r && r.damage_b) || 0;
        const out = {};
        ATTR_KEYS.forEach(a => { out[a] = []; });
        for (const r of (Array.isArray(rows) ? rows : [])) {
            if (!r || r.excluded_at != null) continue;
            const a = String(r.attribute || '').toLowerCase();
            const slot = Number(r.slot) || 1;
            if (!isAttr(a) || !SLOTS.includes(slot)) continue;
            const d = Number(dmg(r)) || 0;
            if (!(d > 0)) continue;
            out[a].push({ slot, team: names(r.characters), dmgB: d });
        }
        ATTR_KEYS.forEach(a => out[a].sort((x, y) => x.slot - y.slot));
        return out;
    }

    /**
     * シートの上の進み具合 (ボスの順)。done = 登録あり / skip = このシートで飛ばした / now = いま選んでいる属性。
     * @returns {Array<{key, jp, done:boolean, skip:boolean, now:boolean, count:number, bestB:number}>}
     */
    function progress({ order, teams, skipped, now } = {}) {
        const ord = (Array.isArray(order) && order.length ? order : ATTR_KEYS).filter(isAttr);
        const sk = skipped instanceof Set ? skipped : new Set(Array.isArray(skipped) ? skipped : []);
        return ord.map(key => {
            const list = (teams && Array.isArray(teams[key])) ? teams[key] : [];
            return { key, jp: ATTR_JP[key], done: list.length > 0, skip: list.length === 0 && sk.has(key), now: key === now,
                count: list.length, bestB: list.reduce((m, t) => Math.max(m, Number(t.dmgB) || 0), 0) };
        });
    }

    /**
     * 次にやる属性 = まだ登録が無く・飛ばしていない属性のうち、ボスの順で最初。except は「いま保存している属性」(保存の前に次を決めるため)。
     * @returns {string|null}  全部済み (か飛ばした) なら null
     */
    function nextAttr({ order, teams, skipped, except = null } = {}) {
        const p = progress({ order, teams, skipped });
        const hit = p.find(x => !x.done && !x.skip && x.key !== except);
        return hit ? hit.key : null;
    }

    /**
     * 読み取りの結果 (ocrDomain.mergeOcrAttackResults の形 + ボス名から決めた属性) を、確かめる画面の下書きにする。
     *   属性: ボス名が決めた属性 (撮った属性が「いま」と違っても、それで受ける) → 読めなければ いま選んでいる属性。
     *   足りない 1 枚 (need): キャラが 1 人も無い = 戦闘履歴が無い ('history') / ダメージが無い = 結果画面が無い ('result') / どちらも無い ('both' = 読めていない)。
     *   ★ 読めなかったキャラは '' (画面は「？」)。5 人そろうまで保存しない (saveCheck) — 「同じキャラは 1 日 1 回」の判定が欠けるため (決めたこと ②)
     * @param {{ bossName?:string|null, totalDamage?:number|null, characters?:string[]|null, ptAttr?:string|null, nowAttr?:string|null }} r
     */
    function readOutcome(r = {}) {
        const chars = names(r.characters).slice(0, 5);
        const dmg = Number(r.totalDamage);
        const damageB = Number.isFinite(dmg) && dmg > 0 ? dmg / 1e9 : null;
        const fromBoss = isAttr(r.ptAttr);
        const attr = fromBoss ? r.ptAttr : (isAttr(r.nowAttr) ? r.nowAttr : null);
        const bossName = r.bossName ? String(r.bossName) : null;
        const need = chars.length === 0 && damageB == null ? 'both' : chars.length === 0 ? 'history' : damageB == null ? 'result' : null;
        return {
            attr, attrFrom: fromBoss ? 'boss' : (attr ? 'now' : null),
            // ボス名は読めたのに今回のボスに見当たらない (別の回のスクショ・読み違い) と、ボス名が読めなかった、を言い分ける
            bossNote: fromBoss ? null : (bossName ? 'unknown' : 'unread'),
            bossName, damageB,
            chars: Array.from({ length: 5 }, (_, i) => chars[i] || ''),
            missing: 5 - chars.length, need, readAny: chars.length > 0 || damageB != null,
        };
    }

    /**
     * 「1 枚足す」で足した画像が、いま読んでいる模擬と同じものか (別の属性の画像を混ぜない — Codex 監査 2026-12-06)。
     *   'boss'  : 前の読み取りでボスから属性が決まっていて (prevFromBoss)、足した画像のボスの属性がそれと違う
     *             (前がボスを読めていない = 戦闘履歴だけ なら、足した結果画面のボスで属性を決め直してよい = 止めない)
     *   'damage': 前と足した画像の両方に TOTAL DAMAGE があって 0.5% より違う (同じ戦闘なら同じ数字)
     *   'team'  : 前に読めたキャラがあり、足した画像から 3 人以上読めたのに顔ぶれが合わない
     *             (前が 2 人までなら全員・3 人以上なら読み違いの 1 人を除いて全員が入っていること)
     *   'few'   : 前に読めたキャラがあり、足した画像からは 1〜2 人しか読めず、その中に前に読めていない人がいる
     *             (同じ模擬か確かめられない — 混ぜずに「？」で選んでもらう。新しい人を足さない読み取りは混ぜても変わらないので通す)
     *   合っていれば null。★ 前に読めたキャラが 0〜1 人だと見分けられないことがある (承知: 1 人 = 支援キャラ 1 人の重なり・0 人 = 比べる相手が無い)
     *     — 保存の前の確かめる画面で、ボス・ダメージ・5 人を本人が見る
     * @returns {null|'boss'|'damage'|'team'|'few'}
     */
    function addMismatch({ prevAttr, prevFromBoss = false, prevChars, prevDamage = null, newPtAttrs, newChars, newDamage = null } = {}) {
        if (prevFromBoss && isAttr(prevAttr) && (Array.isArray(newPtAttrs) ? newPtAttrs : []).some(a => isAttr(a) && a !== prevAttr)) return 'boss';
        const pd = Number(prevDamage), nd = Number(newDamage);
        if (pd > 0 && nd > 0 && Math.abs(pd - nd) > Math.max(pd, nd) * 0.005) return 'damage';
        const prev = [...new Set(names(prevChars))], next = [...new Set(names(newChars))];
        if (prev.length >= 1 && next.length >= 3) {
            const need = prev.length <= 2 ? prev.length : prev.length - 1;
            if (prev.filter(c => next.includes(c)).length < need) return 'team';
        } else if (prev.length >= 1 && next.length >= 1 && next.some(c => !prev.includes(c))) return 'few';
        return null;
    }

    /**
     * 保存してよいか。属性・ダメージ・5 人 (欠けなし・同じキャラが 2 回でない) がそろったときだけ。
     * @returns {{ ok:boolean, why?:'attr'|'damage'|'chars'|'dup', missing?:number, dup?:string }}
     */
    function saveCheck({ attr, damageB, chars } = {}) {
        if (!isAttr(attr)) return { ok: false, why: 'attr' };
        if (!(Number(damageB) > 0)) return { ok: false, why: 'damage' };
        const list = Array.from({ length: 5 }, (_, i) => (Array.isArray(chars) && typeof chars[i] === 'string') ? chars[i].trim() : '');
        const missing = list.filter(c => !c).length;
        if (missing) return { ok: false, why: 'chars', missing };
        const seen = new Set();
        for (const c of list) { if (seen.has(c)) return { ok: false, why: 'dup', dup: c }; seen.add(c); }
        return { ok: true };
    }

    /**
     * 保存先の枠 (編成①②③ — メンバーには見せない・決めたこと ③)。
     *   edit = 「直す」で開いた枠 → その枠 / 同じ編成がもうある → その枠 (ダメージの更新) / その属性に登録が無い → ① /
     *   ほかの編成がある → 聞く (「第1編成を置き換える / 第2編成として足す」= 実際の枠の番号・2026-12-08 から。§2-2 ④)。足せるのは空いている枠があるとき (1 属性 3 つまで)
     *   ★ 同じ = 新しい 5 人 (3 人以上読めていれば) が全員その編成に入っている (mockIntakeDomain.defaultSlot と同じ決め方。保存の関数も同じ編成の枠へ寄せる)
     * @param {{ existing: Array<{slot, team, dmgB}>, chars: string[], editSlot?: number|null }} a
     * @returns {{ mode:'edit'|'same'|'new'|'ask', slot?:number, replace?:Array<{slot, team, dmgB, nth:number}>, add?:number|null }}
     */
    function slotPlan({ existing, chars, editSlot = null } = {}) {
        const list = (Array.isArray(existing) ? existing : []).filter(e => e && SLOTS.includes(Number(e.slot)))
            .map(e => ({ slot: Number(e.slot), team: names(e.team), dmgB: Number(e.dmgB) || 0 })).sort((x, y) => x.slot - y.slot);
        // 「直す」の枠は中身 (編成・ダメージ) も持つ — 押した時点に読み直して開いたときと比べるので、別の端末 (運営) がその枠を直していたら気づける (Codex 監査 2026-12-06)
        if (SLOTS.includes(Number(editSlot))) {
            const e = list.find(x => x.slot === Number(editSlot));
            return { mode: 'edit', slot: Number(editSlot), team: e ? e.team : null, dmgB: e ? e.dmgB : null };
        }
        const mine = [...new Set(names(chars))];
        if (mine.length >= 3) {
            const same = list.filter(e => e.team.length && mine.every(c => e.team.includes(c)));
            if (same.length === 1) return { mode: 'same', slot: same[0].slot, dmgB: same[0].dmgB };
        }
        if (!list.length) return { mode: 'new', slot: 1 };
        const add = SLOTS.find(n => !list.some(e => e.slot === n)) || null;
        return { mode: 'ask', replace: list.map((e, i) => ({ ...e, nth: i + 1 })), add };
    }
    /** 聞いた答え (選んだ枠の番号) から保存先を決める。聞かない形ならその枠。答えが今の選択肢に無ければ null (= 選び直してもらう) */
    function slotOf(plan, choice) {
        if (!plan) return null;
        if (plan.mode !== 'ask') return SLOTS.includes(Number(plan.slot)) ? Number(plan.slot) : null;
        const n = Number(choice);
        if (!SLOTS.includes(n)) return null;
        if (plan.replace.some(e => e.slot === n)) return n;
        return plan.add === n ? n : null;
    }

    /**
     * ✏️ 手で入力のダメージ。TOTAL DAMAGE の数字は「25.87」(B) でも「25,865,531,810」(桁そのまま) でも読む
     *   (運営の ✏️ まとめて入力と同じ読み方: 1,000,000 以上は桁)。全角・カンマ・空白・末尾の B を許す。数字として読めなければ null
     * @returns {number|null}  B
     */
    function parseDamage(text) {
        const s = String(text == null ? '' : text).normalize('NFKC').replace(/[,\s、，]/g, '').replace(/[bB]$/, '');
        if (!/^\d+(\.\d+)?$/.test(s)) return null;
        const n = Number(s);
        if (!(n > 0)) return null;
        return n >= 1e6 ? n / 1e9 : n;
    }

    /**
     * 打ち間違いの確認の物差し = あなたのほかの模擬のダメージの真ん中 (いま直している枠は除く)。ほかに無ければ null (= 聞かない)
     */
    function refOf({ teams, except } = {}) {
        const v = [];
        for (const a of ATTR_KEYS) {
            for (const t of ((teams && teams[a]) || [])) {
                if (except && except.attr === a && Number(except.slot) === Number(t.slot)) continue;
                if (Number(t.dmgB) > 0) v.push(Number(t.dmgB));
            }
        }
        if (!v.length) return null;
        v.sort((x, y) => x - y);
        const m = Math.floor(v.length / 2);
        return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    }
    /** 物差しの 2 倍以上・半分以下なら 1 回だけ聞く (止めない)。聞くときは { refB, ratio } */
    function sanity({ damageB, refB } = {}) {
        const d = Number(damageB), r = Number(refB);
        if (!(d > 0) || !(r > 0)) return null;
        return (d >= r * 2 || d <= r / 2) ? { refB: round2(r), ratio: round2(d / r) } : null;
    }

    /**
     * ✏️ 手で入力の候補 (3 つまで): 前回のあなた (前のレイドのこの属性の凸) → よく使われる編成 (ユニオンの今回の模擬 + 過去の凸の人数順) 2 つ。
     *   並べ方と被りの印は運営の ✏️ まとめて入力と同じ mockIntakeDomain.presetsFor。同じ属性のほかの枠とキャラが被る候補は出さない (blocked)・
     *   別の属性と被る候補は印 (dup) を付けて出す (支援キャラは複数の属性に入るのが普通)
     * @returns {Array<{ key, team:string[], mine:boolean, count:number, dup:boolean, dupWith:string[] }>}
     */
    function presets({ popular, lastRaid, others, blockers } = {}) {
        const mi = root.mockIntakeDomain;
        if (!mi || typeof mi.presetsFor !== 'function') return [];
        const all = mi.presetsFor({ popular, lastRaid, others, blockers, limit: 6 }).filter(p => !p.blocked);
        const mine = all.filter(p => p.mine).slice(0, 1);
        const rest = all.filter(p => !mine.includes(p)).slice(0, 3 - mine.length);
        return [...mine, ...rest].map(p => ({ key: p.key, team: p.team.slice(), mine: !!p.mine, count: Number(p.count) || 0, dup: !!p.dup, dupWith: (p.dupWith || []).slice() }));
    }

    /**
     * 📸 あなたの模擬 の注意: 別の属性の編成どうしで同じキャラ (同じキャラは 1 日 1 回 → 本番ではどちらか 1 つしか使えない)。
     *   属性の組ごとに 1 行・ボスの順。同じ属性の中 (2 編成目) は数えない (2 編成目は両方使う前提)
     * @returns {Array<{ a:string, b:string, chars:string[] }>}
     */
    function crossDups({ teams, order } = {}) {
        const ord = (Array.isArray(order) && order.length ? order : ATTR_KEYS).filter(isAttr);
        const set = (a) => new Set(((teams && teams[a]) || []).flatMap(t => names(t.team)));
        const out = [];
        for (let i = 0; i < ord.length; i++) {
            const A = set(ord[i]);
            if (!A.size) continue;
            for (let j = i + 1; j < ord.length; j++) {
                const chars = [...set(ord[j])].filter(c => A.has(c));
                if (chars.length) out.push({ a: ord[i], b: ord[j], chars });
            }
        }
        return out;
    }

    // ------------------------------------------------------------------------
    // 📸 ホームの「あなたの模擬」(2026-12-07 ふるり「模擬の精度・組み合わせの多さ・対応属性の多さが大事」・
    //   モック docs/ホームの模擬カードモック_2026-12-07.html・決めたこと ①〜⑤)
    // ------------------------------------------------------------------------
    const normChar = (c) => String(c == null ? '' : c).normalize('NFKC').trim().toLowerCase();

    /**
     * キャラ被りなしで同時に選べる編成の数 (0〜3 で打ち切り)。★ キャラの無い編成は「被らない」と数える (緩い側に倒す — ユーザー決定 2026-07-24)。
     *   属性・枠は見ない (同じ属性の別の編成も 1 凸)。ホームの模擬のカード (homeSummary) だけが使う (2026-12-08 から運営のヒーローも模擬を読まない)
     * @param {Array<{chars:string[]}>} list
     */
    function maxDisjoint(list) {
        const sq = Array.isArray(list) ? list : [];
        const n = sq.length;
        if (n === 0) return 0;
        const ch = (x) => (x && Array.isArray(x.chars) ? x.chars : []);
        const compat = (a, b) => ch(a).length === 0 || ch(b).length === 0 || !ch(a).some(c => ch(b).includes(c));
        let best = 1;
        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                if (!compat(sq[i], sq[j])) continue;
                best = Math.max(best, 2);
                for (let k = j + 1; k < n; k++) {
                    if (compat(sq[i], sq[k]) && compat(sq[j], sq[k])) return 3;
                }
            }
        }
        return best;
    }

    /**
     * ホームの模擬のカードの中身。段は ① 3 凸ぶん (キャラ被りなしで 3 編成) → ② ボス 5 用の 2 編成 (18 時以降に出られる人だけ) → ③ 5 属性。
     *   いま (current) = 済んでいない最初の段 (順番どおりでなくてよい: 5 属性が先に済んでいれば ③ ✓ のまま ② がいま)。
     *   ★ 属性の指定はしない (「次は 水冷」を付けない — ふるり ⑤「属性は好きな模擬をあげてもらえばいい」)。
     *   ★ squads と triples は別の数え方: squads はキャラの無い編成も「被らない」と数える (いままでのヒーローと同じ)・
     *     triples (キャラの被らない 3 編成の組の数) はキャラの無い編成が 1 つでもあれば null (数えられない = 出さない)
     * @param {{ order?:string[], teams:Object, b5Weak?:string|null, late?:boolean, resolve?:(name:string)=>string }} p
     *   teams = teamsOf の形 (運営除外・ダメージの無い行は除いたもの)。late = 18 時以降に出られる (mockIntakeDomain.b5SecondOf が null でない)。
     *   resolve = キャラの名前の正規化 (index.html の fuzzyResolveCharacter。無ければそのまま)
     * @returns {{ squads:number, attrs:number, missing:string[], steps:Array<{key:'three'|'b5'|'five', done:boolean, have:number, need:number}>,
     *             current:'three'|'b5'|'five'|null, triples:number|null, complete:boolean, b5:{have:number, need:number, overlap:boolean}|null, counts:Object<string, number> }}
     *   counts = 属性ごとの編成の数 (同じ顔ぶれは 1 つ — タイルの「N 編成」と b5.have を同じ数え方にする: Codex 2026-12-07)
     *   b5.overlap = ボス 5 の弱点に編成 (枠) が 2 つ以上あるのに、キャラが被っていて 2 つそろわない (同じ顔ぶれが 2 つの枠にある場合も)
     *   ★ squads / triples は Lv1〜3 で使える編成だけ (ボス 5 の弱点に 2 編成以上あれば枠 ② 以降を除く = ソルバーの secondB5Lv4Only)
     */
    // homeSummary と dupMarks が同じ一覧を使う (同じ顔ぶれは 1 つ・名前は正規化・Lv1〜3 で使える編成 = early)
    function homeLists({ order, teams, b5Weak = null, resolve = null } = {}) {
        const ord = (Array.isArray(order) && order.length ? order : ATTR_KEYS).filter(isAttr);
        const ordAll = [...ord, ...ATTR_KEYS.filter(a => !ord.includes(a))];
        const res = typeof resolve === 'function' ? resolve : (c) => c;
        const tm = (a) => (teams && Array.isArray(teams[a]) ? teams[a] : []);
        // 編成の一覧: 同じ属性の同じ顔ぶれは 1 つ (旧データ・まとめ損ねた行で数が狂わないように)。キャラの無い編成は照合できないのでまとめない
        //   raw = まとめる前の枠ごとの編成 (ボス 5 の弱点の被りの判定と印に使う — 同じ顔ぶれを ① と ② に入れると、まとめた一覧では 1 つになり「被り」が見えなかった: Codex 2026-12-08)
        const list = [], raw = [];
        const seen = new Set();
        for (const a of ordAll) {
            for (const t of tm(a)) {
                const chars = [...new Set(names(t && t.team).map(c => normChar(res(c) || c)).filter(Boolean))];
                raw.push({ attr: a, chars, slot: Number(t && t.slot) || 1 });
                if (chars.length) {
                    const key = a + '|' + [...chars].sort().join('|');
                    if (seen.has(key)) continue;
                    seen.add(key);
                }
                list.push({ attr: a, chars, slot: Number(t && t.slot) || 1 });
            }
        }
        // ① と組の数は Lv1〜3 で使える編成だけで数える: ボス 5 の弱点に 2 編成以上あると、枠 ② 以降は Lv4 (ボス 5 だけ・HP 無限) でだけ使う
        //   (ソルバーの secondB5Lv4Only・段階 5 — 数え方は行の数 = optimal-plan.js の clean.length >= 2 と同じ)。数えると、朝しか出られない人が「3 凸ぶん ✓」なのに 2 凸しか組まれない
        const b5Rows = isAttr(b5Weak) ? tm(b5Weak).length : 0;
        const early = list.filter(x => !(b5Rows >= 2 && x.attr === b5Weak && x.slot >= 2));
        return { ord, ordAll, res, tm, list, raw, early, b5Rows };
    }

    function homeSummary({ order, teams, b5Weak = null, late = false, resolve = null } = {}) {
        const { ordAll, tm, list, raw, early, b5Rows } = homeLists({ order, teams, b5Weak, resolve });
        const squads = maxDisjoint(early);
        const counts = {};
        for (const x of list) counts[x.attr] = (counts[x.attr] || 0) + 1;
        let triples = null;
        if (!early.some(x => x.chars.length === 0)) {
            const dis = (x, y) => !x.chars.some(c => y.chars.includes(c));
            triples = 0;
            for (let i = 0; i < early.length; i++) for (let j = i + 1; j < early.length; j++) {
                if (!dis(early[i], early[j])) continue;
                for (let k = j + 1; k < early.length; k++) if (dis(early[i], early[k]) && dis(early[j], early[k])) triples++;
            }
        }
        const attrs = ATTR_KEYS.filter(a => tm(a).length > 0).length;
        const missing = ordAll.filter(a => tm(a).length === 0);
        const steps = [{ key: 'three', have: squads, need: 3, done: squads >= 3 }];
        let b5 = null;
        if (late && isAttr(b5Weak)) {
            // ボス 5 用の 2 編成 = キャラの被らない 2 つ (同じキャラは 1 日 1 回 — 被っていると Lv4 の 2 凸目に使えない)。
            //   まとめる前の枠ごとの行で見る: 同じ顔ぶれが ① と ② にあると 2 行 (ソルバーは ② を Lv4 だけで使う) なのに 2 つそろわない = 被り (have は同じ顔ぶれをまとめても同じ数)
            const b5List = raw.filter(x => x.attr === b5Weak);
            const have = Math.min(2, maxDisjoint(b5List));
            b5 = { have, need: 2, overlap: b5List.length >= 2 && have < 2 };
            steps.push({ key: 'b5', have, need: 2, done: have >= 2 });
        }
        steps.push({ key: 'five', have: attrs, need: 5, done: attrs >= 5 });
        const cur = steps.find(s => !s.done) || null;
        // lv4 = 枠 ② 以降を Lv4 だけで使う属性 (ボス 5 の弱点に 2 行以上) か null。カードの「第2編成からは Lv4 で使います」と同じ判定 (枠の番号で見る)
        const lv4 = (isAttr(b5Weak) && b5Rows >= 2) ? b5Weak : null;
        return { squads, attrs, missing, steps, current: cur ? cur.key : null, triples, complete: !cur, b5, counts, lv4 };
    }

    /**
     * 📸 あなたの模擬 の「同じキャラ」の印 (2026-12-08 ふるり: 足りない理由のときだけ)。
     *   ① 3 凸ぶんに足りない (sum.attrs > 0 かつ sum.squads < 3) → Lv1〜3 で使う編成 (homeSummary の early) の中で 2 つ以上に入るキャラ
     *   ② ボス 5 の編成どうしが被る (sum.b5.overlap) → ボス 5 の弱点の編成の中で 2 つ以上に入るキャラ
     *   支援キャラが複数の属性に入るのは普通なので、いつもは付けない。① では同じ顔ぶれの重なり (同じ属性・同じ 5 人) は 1 つとして数える (sameMemo が別に言う)。
     *   ② はまとめる前の枠ごと (ボス 5 の弱点の ① と ② が同じ顔ぶれなら両方に印 — 2 行あるのに 2 つそろわない理由がそれ)
     * @returns {{ has:(attr:string, slot:number, name:string)=>boolean, size:number }}
     */
    function dupMarks({ order, teams, b5Weak = null, resolve = null, sum = null } = {}) {
        const { res, raw, early } = homeLists({ order, teams, b5Weak, resolve });
        const out = new Set();
        const mark = (rows) => {
            const cnt = new Map();
            rows.forEach(x => x.chars.forEach(c => cnt.set(c, (cnt.get(c) || 0) + 1)));
            rows.forEach(x => x.chars.forEach(c => { if (cnt.get(c) > 1) out.add(`${x.attr}|${x.slot}|${c}`); }));
        };
        if (sum && sum.attrs > 0 && sum.squads < 3) mark(early);
        if (sum && sum.b5 && sum.b5.overlap && isAttr(b5Weak)) mark(raw.filter(x => x.attr === b5Weak));   // まとめる前の枠ごと (同じ顔ぶれの ① と ② の両方に印)
        return {
            has: (attr, slot, name) => out.has(`${attr}|${Number(slot) || 1}|${normChar(res(name) || name)}`),
            size: out.size,
        };
    }

    /**
     * ホームの模擬のカードの位置と札に使う「レイドまでのどこにいるか」。
     *   phase: 'none' (シーズン無し) / 'pre' (レイド日より前) / 'day' (レイド日 = ハード日 5 時〜翌 4 時) / 'after' (レイド日のあと)。
     *   days: 'pre' のとき、暦の上でハード日まであと何日か (JST の日付で数える: 1 = 明日・0 = きょうの 5 時から = ハード日の 0〜4 時)。ハード日が無ければ null
     * @param {{ season:Object|null, dayKey:string, today:string }} p  dayKey = opsStageDomain.raidDayKey(now) / today = opsStageDomain.jstDate(now) (どちらも 'YYYY-MM-DD')
     */
    function homePhase({ season, dayKey, today } = {}) {
        if (!season) return { phase: 'none', days: null };
        const hd = season.hard_date ? String(season.hard_date).slice(0, 10) : '';
        // 暦にある日だけ (2026-02-30 のような日は「分からない」= pre / days null に倒す: Codex 2026-12-07)
        const ok = (d) => {
            const t = String(d || '');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
            const ms = Date.parse(`${t}T00:00:00Z`);
            return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === t;
        };
        if (!ok(hd) || !ok(dayKey)) return { phase: 'pre', days: null };
        if (dayKey === hd) return { phase: 'day', days: 0 };
        if (dayKey > hd) return { phase: 'after', days: null };
        const a = ok(today) ? Date.parse(`${today}T00:00:00Z`) : NaN, b = Date.parse(`${hd}T00:00:00Z`);
        const days = (Number.isFinite(a) && Number.isFinite(b)) ? Math.max(0, Math.round((b - a) / 86400000)) : null;
        return { phase: 'pre', days };
    }

    root.selfMockDomain = { ATTR_KEYS, ATTR_JP, teamsOf, progress, nextAttr, readOutcome, addMismatch, saveCheck, slotPlan, slotOf, parseDamage, refOf, sanity, presets, crossDups, maxDisjoint, homeSummary, dupMarks, homePhase };
})(typeof window !== 'undefined' ? window : globalThis);
