// ============================================================================
// ドメイン: ふるり値計算 (リアーキ ステップ2 — ARCHITECTURE-AUDIT.md §4-2)
// ----------------------------------------------------------------------------
// index.html の calculateFururiScore / buildFururiBaseMap 等から純ロジックを抽出。
// アプリ状態 (currentData / slvRatioTable 等のグローバル) は一切読まず、全て引数で受ける。
// index.html 側は同名の薄いアダプタが残り、グローバルを集めてここへ渡すだけ。
//
// ふるり値 = プレイヤーのダメージ ÷ 「基準が同じ SLv で出すはずのダメージ」。SLv の差は slvRatioTable (SLv→倍率) で正規化する。
//
// ★ 基準は 3 つ (2026-12-06 ふるり「私が基準になるよりもユニオンの各属性の中央値が基準になるというのはどうでしょうか」):
//   - union  (既定) : ユニオンの属性別中央値 = 各人の「締め凸を除くベスト 1 凸」を SLv 換算した中央値 (5 人以上・GB の union-base と同じ定義)。
//                     1.0 = ユニオンの真ん中。基準者 (ふるり) が居なくても作れる
//   - classic (対ふるり・参考) : ふるり本人の bossCode別ダメージ。登録値 (fururi_simulation_scores) があれば優先。
//                     ふるりの締め凸は基準にしない (登録値 → 同じボスの非締め → ユニオンの中央値 の順で置き換え)
//   - mean   (均整・参考) : classic の 5 属性平均を全属性の共通基準に
//
// ★ 締め凸 (そのボスを倒した凸・attacks[].isKill === true) はふるり値に入れない (ふるり「締凸の数値はのぞいてほしい」)。
//   ゲームは残りHPを超えたダメージを記録しないので、締め凸の数字は実力より小さい。分子にも分母 (中央値の票) にも入れない。
//   isKill が無い過去の回 (2026-08 以前) は null = 不明 → 締めではない扱い (unionRef.hasKillFlags=false を画面で注記する)
//
// optimal-plan.js と同じ規約: IIFE + root 直付け。DOM 非依存で node からテスト可能:
//   node tests/run-tests.mjs
// ============================================================================
(function (root) {
    'use strict';

    /**
     * @typedef {Object<string, number>} SlvRatioTable  SLv(文字列キー) → 補正倍率
     * @typedef {{damage:number, slv:number, source?:'own'|'sim'|'union', sampleSize?:number}} FururiBaseEntry
     *   damage は slv 時点の値。source: own = 基準者の実凸 (非締め) / sim = 登録値 / union = ユニオンの中央値 (sampleSize = 票の人数)
     * @typedef {Object<string, FururiBaseEntry>} FururiBaseMap  bossCode → 基準エントリ
     * @typedef {{total:number, perAttack:number, slots:number, expected:number, sources:{own:number, sim:number, union:number, skipped:number}}} FururiClassicTotals
     *   対ふるり の全体 (3凸合計) 用の基準。基準者の凸した枠ごとに値を足す (締め凸の枠は置き換え・代わりが無い締め凸は数えない)。total = perAttack × expected
     * @typedef {{slv:number|null, minMembers:number, hasKillFlags:boolean}} FururiUnionRef
     *   union の表示用 SLv (600 = GB と同じ → 補正表に無ければ基準者の SLv → メンバーの SLv の中央値。どれも無ければ null = union 無し) / 最少人数 / 締め凸の印がある回か
     * @typedef {{classic:FururiBaseMap|null, mean:FururiBaseMap|null, union:FururiBaseMap|null, classicTotals?:FururiClassicTotals|null, unionRef?:FururiUnionRef}} FururiBaseMaps
     */

    /** 締め凸か。BlaBlaLINK が赤字で出している事実 (月次JSON の isKill === true) だけを信じる。null / undefined = 不明 → 締めではない扱い */
    function isKillAttack(a) {
        return !!(a && a.isKill === true);
    }

    /** 締め凸の印を持つ回か (1 凸でも isKill が true / false なら印のある回。無い回は締め凸を見分けられない) */
    function hasKillFlags(players) {
        return (Array.isArray(players) ? players : []).some(p => (p && Array.isArray(p.attacks) ? p.attacks : []).some(a => a && typeof a.isKill === 'boolean'));
    }

    /**
     * SLv 換算係数を返す。基準SLv のダメージを playerSLv 相当に直すには damage * playerRatio / baseRatio。
     * テーブルに無い SLv は null (計算不能を呼び出し側で null 伝播させる)。
     */
    function slvRatioPair(slvRatioTable, baseSlv, playerSlv) {
        if (!slvRatioTable || !playerSlv || playerSlv <= 0) return null;
        const baseRatio = slvRatioTable[String(baseSlv)];
        const playerRatio = slvRatioTable[String(playerSlv)];
        if (!baseRatio || !playerRatio) return null;
        return { baseRatio, playerRatio };
    }

    /**
     * bossCode ごとに「各プレイヤーの最大 1 凸」を集める (1 人 1 票)。値は damage ÷ ratio(SLv) = SLv に依らない単位。
     * 締め凸・0 以下・SLv が補正表に無い人は入れない。
     * @returns {Object<string, Map<string, number>>}  code → Map<playerName, neutral>
     */
    function bestNeutralByCode(players, slvRatioTable) {
        const out = {};
        if (!slvRatioTable) return out;
        (Array.isArray(players) ? players : []).forEach(p => {
            if (!p || !p.syncLevel || p.syncLevel <= 0) return;
            const pr = slvRatioTable[String(p.syncLevel)];
            if (!pr) return;
            (p.attacks || []).forEach(a => {
                if (!a || !a.bossCode || !(a.damage > 0) || isKillAttack(a)) return;   // 締め凸は火力ではない
                const v = a.damage / pr;
                if (!out[a.bossCode]) out[a.bossCode] = new Map();
                const prev = out[a.bossCode].get(p.player) || 0;
                if (v > prev) out[a.bossCode].set(p.player, v);
            });
        });
        return out;
    }

    function medianOf(values) {
        const arr = [...values].sort((a, b) => a - b);
        const n = arr.length;
        if (n === 0) return null;
        return n % 2 ? arr[(n - 1) / 2] : (arr[n / 2 - 1] + arr[n / 2]) / 2;
    }

    /**
     * 基準マップを構築する (旧 buildFururiBaseMap の純粋部分)。
     * @param {Object} args
     * @param {{player:string, syncLevel:number, damage:number, attacks?:{bossCode?:string, damage:number, isKill?:boolean|null}[]}[]} args.players
     * @param {string} args.basePlayerName        基準者 (ふるり) の表示名 (対ふるり・均整 に使う。居なくても union は作る)
     * @param {Object<string, number>=} args.simulationScores  bossCode→登録値。対ふるり で登録がある bossCode は実凸より優先
     * @param {SlvRatioTable|null} args.slvRatioTable
     * @param {number=} args.unionMinMembers      ユニオン中央値を作る最少人数 (既定5・GB の union-base と同じ)
     * @param {number=} args.unionRefSlv          ユニオン中央値の表示用 SLv (既定600・GB と同じ。補正表に無ければ基準者の SLv → メンバーの SLv の中央値)
     * @returns {FururiBaseMaps & {basePlayer: object|null}}
     */
    function buildFururiBaseMaps({ players, basePlayerName, simulationScores, slvRatioTable, unionMinMembers = 5, unionRefSlv = 600 }) {
        const list = Array.isArray(players) ? players : [];
        const basePlayer = list.find(p => p && p.player === basePlayerName && p.syncLevel > 0) || null;
        const neutral = bestNeutralByCode(list, slvRatioTable);

        // --- union (既定): ユニオンの属性別中央値 ---
        //     換算先の SLv: 600 (GB と同じ) → 補正表に無ければ基準者の SLv → それも無ければ補正表にある SLv を持つメンバーの SLv の中央値
        //     (union は基準者が居なくても作る — Codex 監査 f1346e2)。換算先はただの表示用で、ふるり値そのものは変わらない
        let refSlv = null, refRatio = null;
        if (slvRatioTable) {
            const candidates = [unionRefSlv, basePlayer ? basePlayer.syncLevel : null];
            const memberSlvs = list.filter(p => p && p.syncLevel > 0 && slvRatioTable[String(p.syncLevel)]).map(p => Number(p.syncLevel)).sort((a, b) => a - b);
            if (memberSlvs.length > 0) candidates.push(memberSlvs[Math.floor(memberSlvs.length / 2)]);
            for (const slv of candidates) {
                if (slv > 0 && slvRatioTable[String(slv)]) { refSlv = Number(slv); refRatio = slvRatioTable[String(slv)]; break; }
            }
        }
        let union = null;
        if (refRatio) {
            union = {};
            Object.keys(neutral).forEach(code => {
                const mp = neutral[code];
                if (mp.size < unionMinMembers) return;   // 人数が足りない属性は作らない (基準なし)
                union[code] = { damage: medianOf(mp.values()) * refRatio, slv: refSlv, source: 'union', sampleSize: mp.size };
            });
        }
        const unionRef = { slv: refSlv, minMembers: unionMinMembers, hasKillFlags: hasKillFlags(list) };

        if (!basePlayer) return { classic: null, mean: null, union, classicTotals: null, unionRef, basePlayer: null };
        const baseAttacks = Array.isArray(basePlayer.attacks) ? basePlayer.attacks : [];

        // --- classic (対ふるり): ふるりの bossCode別 max (締め凸は入れない — 残りHPぶんしか記録されないので基準にならない) ---
        const classic = {};
        baseAttacks.forEach(a => {
            if (!a || !a.bossCode || isKillAttack(a)) return;
            if (!classic[a.bossCode] || a.damage > classic[a.bossCode].damage) {
                classic[a.bossCode] = { damage: a.damage, slv: basePlayer.syncLevel, source: 'own' };
            }
        });
        // 登録値の運用ルール: 登録がある boss_code は登録値を採用 (未凸属性の補完・基準者が締め凸だった回の差し替え)
        const sim = simulationScores || {};
        Object.keys(sim).forEach(code => {
            if (typeof sim[code] === 'number' && sim[code] > 0) {
                classic[code] = { damage: sim[code], slv: basePlayer.syncLevel, source: 'sim' };
            }
        });
        // 基準者が締め凸しかしていないボス (登録値も無い) は、ユニオンの中央値 (基準者の SLv 換算) で埋める
        const baseRatio = slvRatioTable && slvRatioTable[String(basePlayer.syncLevel)];
        if (baseRatio) {
            baseAttacks.forEach(a => {
                if (!a || !a.bossCode || !isKillAttack(a) || classic[a.bossCode]) return;
                const mp = neutral[a.bossCode];
                if (!mp || mp.size < unionMinMembers) return;
                classic[a.bossCode] = { damage: medianOf(mp.values()) * baseRatio, slv: basePlayer.syncLevel, source: 'union', sampleSize: mp.size };
            });
        }

        // --- 対ふるり の全体 (3凸合計) 用の基準: 基準者の凸した枠ごとに足す ---
        //     実凸 (非締め) はそのまま・登録値 / ユニオン中央値のあるボスはその値 (属性別と同じ基準に揃える)・
        //     締め凸の枠は同じボスの非締めの max で置き換え・代わりが無い締め凸の枠は数えない (枠数を減らして expected 枠ぶんに直す)
        const expected = baseAttacks.length || 3;
        const sources = { own: 0, sim: 0, union: 0, skipped: 0 };
        let sum = 0, slots = 0;
        baseAttacks.forEach(a => {
            const c = a && a.bossCode ? classic[a.bossCode] : null;
            if (c && c.source !== 'own') { sum += c.damage; slots++; sources[c.source]++; }
            else if (!isKillAttack(a)) { sum += (Number(a && a.damage) || 0); slots++; sources.own++; }
            else if (c) { sum += c.damage; slots++; sources.own++; }
            else { sources.skipped++; }
        });
        const classicTotals = slots > 0
            ? { total: (sum / slots) * expected, perAttack: sum / slots, slots, expected, sources }
            : null;

        // --- mean (均整): ふるりの5属性平均を全 bossCode 共通基準に ---
        let mean = null;
        const vals = Object.values(classic).map(v => v.damage).filter(v => v > 0);
        if (vals.length > 0) {
            const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
            mean = {};
            Object.keys(classic).forEach(code => { mean[code] = { damage: avg, slv: basePlayer.syncLevel }; });
        }

        return { classic, mean, union, classicTotals, unionRef, basePlayer };
    }

    /** モードに応じた基準マップを選ぶ。union は無ければ null (ふるり本人に落とすと意味が変わる)。mean は無ければ classic */
    function fururiBaseMapByMode(maps, mode) {
        if (!maps) return null;
        if (mode === 'union') return maps.union || null;
        if (mode === 'mean') return maps.mean || maps.classic;
        return maps.classic;
    }

    /** 対ふるり / 均整 の全体(3凸合計)用の基準合計 (旧 getFururiBaseTotalsByMode)。expected 枠 (通常 3) ぶんの合計 */
    function fururiBaseTotalsByMode({ basePlayer, mode, maps }) {
        if (mode === 'mean' && maps?.mean) {
            const vals = Object.values(maps.mean).map(v => v.damage);
            if (vals.length > 0) return vals[0] * 3;   // 全bossCode同値
        }
        // classic: 枠ごとの基準 (締め凸の枠を置き換えたもの)。無ければ基準者の実凸合計
        if (maps?.classicTotals && maps.classicTotals.total > 0) return maps.classicTotals.total;
        return basePlayer.damage;
    }

    /**
     * 凸ごとに基準と比べる全体のふるり値 (union の全体はこれ)。
     * 分子 = 締め凸を除いた凸のダメージの合計、分母 = その凸ごとの「属性の基準をプレイヤーの SLv に直した値」の合計。
     * 締め凸と基準の無い属性の凸は数えない。数えられる凸が無ければ score null (kills / noBase で理由が分かる)。
     * 計算の前提が無い (補正表なし・SLv 不明・基準マップなし) ときは null。
     * @returns {{score:number|null, counted:number, kills:number, noBase:number}|null}
     */
    function calcFururiScoreFromAttacks({ playerAttacks, playerSLv, mode, maps, slvRatioTable }) {
        const baseMap = fururiBaseMapByMode(maps, mode || 'union');
        if (!baseMap || !slvRatioTable || !playerSLv || playerSLv <= 0 || !Array.isArray(playerAttacks)) return null;
        const pr = slvRatioTable[String(playerSLv)];
        if (!pr) return null;
        let numer = 0, denom = 0, counted = 0, kills = 0, noBase = 0;
        playerAttacks.forEach(a => {
            if (!a) return;
            if (isKillAttack(a)) { kills++; return; }
            const base = a.bossCode ? baseMap[a.bossCode] : null;
            const br = base ? slvRatioTable[String(base.slv)] : null;
            if (!base || !br || !(base.damage > 0)) { noBase++; return; }
            numer += Number(a.damage) || 0;
            denom += base.damage * pr / br;
            counted++;
        });
        if (counted === 0 || !(denom > 0)) return { score: null, counted, kills, noBase };
        return { score: numer / denom, counted, kills, noBase };
    }

    /**
     * 全体(3凸合計)のふるり値 (旧 calculateFururiScore)。
     * mode 'union' は calcFururiScoreFromAttacks に委ねる (playerAttacks 必須・基準者は不要)。
     * それ以外 (classic / mean): playerAttacks を渡すと締め凸を数えない — 分子 = 合計 − 締め凸のダメージ、
     * 分母 = 1 枠ぶんの基準 × (枠数 − 締め凸の数)。全部締め凸なら null。渡さなければ従来どおり 合計 ÷ 基準合計。
     */
    function calcFururiScore({ playerDamage, playerSLv, playerAttacks, basePlayer, mode, maps, slvRatioTable }) {
        if ((mode || 'classic') === 'union') {
            const r = calcFururiScoreFromAttacks({ playerAttacks, playerSLv, mode: 'union', maps, slvRatioTable });
            return r ? r.score : null;
        }
        if (!slvRatioTable || !basePlayer) return null;
        const pair = slvRatioPair(slvRatioTable, basePlayer.syncLevel, playerSLv);
        if (!pair) return null;
        const baseTotal = fururiBaseTotalsByMode({ basePlayer, mode: mode || 'classic', maps });
        const expected = (maps?.classicTotals && maps.classicTotals.expected) || (basePlayer.attacks || []).length || 3;
        let numer = playerDamage, slots = expected;
        if (Array.isArray(playerAttacks)) {
            const kills = playerAttacks.filter(isKillAttack);
            if (kills.length > 0) {
                numer = playerDamage - kills.reduce((s, a) => s + (Number(a.damage) || 0), 0);
                slots = expected - kills.length;
                if (slots <= 0) return null;   // 3 凸とも締め凸 → ふるり値は測れない
            }
        }
        const baseScaled = (baseTotal / expected) * slots * pair.playerRatio / pair.baseRatio;
        if (!(baseScaled > 0)) return null;
        return numer / baseScaled;
    }

    /** 凸単位のふるり値 (旧 calculatePerAttackFururi)。締め凸を渡さないのは呼び出し側の責任 (印を付けて「—」にする) */
    function calcPerAttackFururi({ damage, playerSLv, bossCode, mode, maps, slvRatioTable }) {
        const baseMap = fururiBaseMapByMode(maps, mode || 'classic');
        if (!baseMap || !bossCode || !baseMap[bossCode]) return null;
        const base = baseMap[bossCode];
        const pair = slvRatioPair(slvRatioTable, base.slv, playerSLv);
        if (!pair) return null;
        const baseScaled = base.damage * pair.playerRatio / pair.baseRatio;
        return damage / baseScaled;
    }

    root.fururiDomain = {
        isKillAttack,
        hasKillFlags,
        buildFururiBaseMaps,
        fururiBaseMapByMode,
        fururiBaseTotalsByMode,
        calcFururiScoreFromAttacks,
        calcFururiScore,
        calcPerAttackFururi,
    };
})(typeof window !== 'undefined' ? window : globalThis);
