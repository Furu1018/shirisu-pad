(function (root) {
const ATTR_KEYS = ["fire","water","electric","iron","wind"];
const isAttr = (a) => ATTR_KEYS.includes(a);
const names = (arr) => (Array.isArray(arr) ? arr : []).filter(c => typeof c === 'string' && c.trim()).map(c => c.trim());
const normChar = (c) => String(c == null ? '' : c).normalize('NFKC').trim().toLowerCase();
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
function homeSummary({ order, teams, b5Weak = null, late = false, resolve = null } = {}) {
        const ord = (Array.isArray(order) && order.length ? order : ATTR_KEYS).filter(isAttr);
        const ordAll = [...ord, ...ATTR_KEYS.filter(a => !ord.includes(a))];
        const res = typeof resolve === 'function' ? resolve : (c) => c;
        const tm = (a) => (teams && Array.isArray(teams[a]) ? teams[a] : []);
        const list = [];
        const seen = new Set();
        for (const a of ordAll) {
            for (const t of tm(a)) {
                const chars = [...new Set(names(t && t.team).map(c => normChar(res(c) || c)).filter(Boolean))];
                if (chars.length) {
                    const key = a + '|' + [...chars].sort().join('|');
                    if (seen.has(key)) continue;
                    seen.add(key);
                }
                list.push({ attr: a, chars, slot: Number(t && t.slot) || 1 });
            }
        }
        const b5Rows = isAttr(b5Weak) ? tm(b5Weak).length : 0;
        const early = list.filter(x => !(b5Rows >= 2 && x.attr === b5Weak && x.slot >= 2));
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
            const b5List = list.filter(x => x.attr === b5Weak);
            const have = Math.min(2, maxDisjoint(b5List));
            b5 = { have, need: 2, overlap: b5List.length >= 2 && have < 2 };
            steps.push({ key: 'b5', have, need: 2, done: have >= 2 });
        }
        steps.push({ key: 'five', have: attrs, need: 5, done: attrs >= 5 });
        const cur = steps.find(s => !s.done) || null;
        return { squads, attrs, missing, steps, current: cur ? cur.key : null, triples, complete: !cur, b5, counts };
    }
root.selfMockDomain = { maxDisjoint, crossDups, homeSummary };
})(window);
