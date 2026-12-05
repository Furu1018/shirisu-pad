// ============================================================================
// キャラを選ぶ画面 (アイコンピッカー) の並び — ユニオンで使われた数 (2026-12-05 ふるり)
// ----------------------------------------------------------------------------
// ふるり「B1B2 のキャラはバッファーに使われているため、どの属性でも使用率が上がる。B1B2 は属性に限らず使用率で選択肢の上に」
//       「人気キャラは属性に限らず選択肢の上位に来ると選びやすい」。決めたこと (2026-12-05・おすすめ):
//   ① B1・B2・BΛ (支援) は**全属性**で使われた数の順 / B3 とバースト未設定は**その属性**で使われた数 → 同じなら全属性
//      (火力役は属性の有利で選ぶので、別の属性で人気の火力役を上に出さない)
//   ② 数えるもの = 今回の模擬 (player_damages の編成・1 提出 1 回) + 直近 3 回のレイドの実際の凸 (attacks の編成・1 凸 1 回)
//      (以前は今回の模擬だけ = シーズンを作ると模擬が空になり、集まるまで名前順だった)
// 純ロジック。名前の解決 (表記ゆれ・画像パス → キャラ名) は呼ぶ側が渡す。node tests/run-tests.mjs で検証
// ============================================================================
(function (root) {
    'use strict';
    const SUPPORT = new Set(['B1', 'B2', 'BΛ']);
    const RECENT = 3;

    /**
     * 使われた数を数える。1 提出 (1 凸) で同じキャラは 1 回 (表記ゆれは解決してから数える)。
     * 凸 = **今回 (currentSeasonId = いま動いているシーズン) の凸はいつも** + **終わったレイドの直近 recent 回** (今回を除いたシーズンを id の大きい順に recent 個)。
     *   今回を 3 回のうちに数えない (Codex 監査 f6fe189: レイドの朝は今回の凸が少なく、その分だけ終わった回が 1 つ押し出されていた)。
     *   凸の無い回はシーズンに数えない (テストのシーズンは読み込みで外れている・本番のレイドには必ず凸がある = 2026-12-05 に本番で確かめた)
     * subs / attacks / currentAttacks = キャラが 1 人でも分かった提出・凸の数 (画面の説明の件数)
     * @param {{ subs?: Array<{attribute:string, characters:string[]}>, hist?: Array<{attribute:string, characters:string[], season_id:number}>,
     *           recent?: number, currentSeasonId?: number|null, resolveSub?: (c:string)=>string|null, resolveHist?: (c:string)=>string|null }} a
     * @returns {{ byAttr: Map<string, Map<string, number>>, all: Map<string, number>, seasons: number[], current: number|null, subs: number, attacks: number, currentAttacks: number }}
     */
    function count({ subs = [], hist = [], recent = RECENT, currentSeasonId = null, resolveSub = (c) => c, resolveHist = (c) => c } = {}) {
        const byAttr = new Map(), all = new Map();
        const add = (attr, raw, resolve) => {
            const names = [...new Set((Array.isArray(raw) ? raw : []).filter(Boolean).map(c => resolve(String(c))).filter(n => typeof n === 'string' && n))];
            if (!names.length) return false;
            if (!byAttr.has(attr)) byAttr.set(attr, new Map());
            const m = byAttr.get(attr);
            for (const n of names) { m.set(n, (m.get(n) || 0) + 1); all.set(n, (all.get(n) || 0) + 1); }
            return true;
        };
        let nSubs = 0, nAtk = 0;
        for (const r of (Array.isArray(subs) ? subs : [])) {
            if (r && r.attribute && add(String(r.attribute), r.characters, resolveSub)) nSubs++;
        }
        const histRows = (Array.isArray(hist) ? hist : []).filter(r => r && r.attribute && Number.isFinite(Number(r.season_id)));
        const n = Math.max(0, Math.floor(Number(recent)) || 0);
        const cur = (currentSeasonId != null && Number.isFinite(Number(currentSeasonId))) ? Number(currentSeasonId) : null;
        const seasons = [...new Set(histRows.map(r => Number(r.season_id)))].filter(id => id !== cur).sort((a, b) => b - a).slice(0, n);
        const keep = new Set(seasons);
        let nCur = 0;
        for (const r of histRows) {
            const sid = Number(r.season_id);
            if (sid === cur) { if (add(String(r.attribute), r.characters, resolveHist)) nCur++; }
            else if (keep.has(sid) && add(String(r.attribute), r.characters, resolveHist)) nAtk++;
        }
        return { byAttr, all, seasons, current: cur, subs: nSubs, attacks: nAtk, currentAttacks: nCur };
    }

    /** 並びの数: 支援 (B1・B2・BΛ) = 全属性 (同じならその属性) / それ以外 = その属性 (同じなら全属性)。here / all は画面の説明 (title) 用 */
    function keyFor(usage, attr, name, burst) {
        const all = (usage && usage.all && usage.all.get(name)) || 0;
        const m = usage && usage.byAttr && attr ? usage.byAttr.get(attr) : null;
        const here = (m && m.get(name)) || 0;
        return SUPPORT.has(burst) ? { primary: all, secondary: here, here, all, support: true } : { primary: here, secondary: all, here, all, support: false };
    }

    /**
     * 並べる (多い順・同じなら名前順)。元の配列は変えない
     * @param {Array} list
     * @param {{ usage:Object, attr:string|null, nameOf:(x)=>string, burstOf:(x)=>string|null }} o
     */
    function sort(list, { usage, attr, nameOf, burstOf }) {
        const key = new Map((Array.isArray(list) ? list : []).map(x => [x, keyFor(usage, attr, nameOf(x), burstOf(x))]));
        return [...key.keys()].sort((a, b) => {
            const x = key.get(a), y = key.get(b);
            return (y.primary - x.primary) || (y.secondary - x.secondary) || String(nameOf(a)).localeCompare(String(nameOf(b)), 'ja');
        });
    }

    root.charUsageDomain = { SUPPORT, RECENT, count, keyFor, sort };
})(typeof window !== 'undefined' ? window : globalThis);
