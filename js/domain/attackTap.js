// ============================================================================
// ⚔️ ✓ 凸の記録の確かめ — 純ロジック (2026-12-07 ふるり「凸報告するブロックを押した時に凸予定の編成とダメージをだして、
//   それに対して変更があるかどうかを確認するワンクッションが欲しい」・モック docs/凸の記録_確認モック_2026-12-07.html・Q1〜Q3 は全部おすすめ)
// ----------------------------------------------------------------------------
// 札を押す → 予定の 5 人とダメージを見せて「予定どおり / 変更あり」を選ぶ → 記録 (supabase/61: 使ったキャラ・ダメージ・HP の見込みを 1 回で)。
// ここは「HP をどう動かすか (減らす / 撃破 / 動かさない理由)」「予定とどこが違うか」「実際に使ったキャラで、後の凸・きょうの凸とぶつかるか」を決めるだけ。
//   ★ 「きょう使ったキャラ」は凸の記録 (attacks.characters) から数える (js/domain/blockBuild.js の trayPieces) — 模擬を直さなくても、記録を実際の 5 人にすれば
//     使っていないキャラが「使った」にならない (12/5 のめいでんさんの件の元)
// DOM 非依存。node tests/run-tests.mjs で検証
// ============================================================================
(function (root) {
    'use strict';
    const names = (arr) => (Array.isArray(arr) ? arr : []).filter(c => typeof c === 'string' && c.trim()).map(c => c.trim());
    const B = (raw) => (Number(raw) || 0) / 1e9;
    const fmtB = (raw) => { const b = B(raw); return b >= 100 ? b.toFixed(0) : b.toFixed(1); };

    /**
     * ✓ を付けるときにボスの HP をどう動かすか (Q1: 減らす・撃破になるときだけ聞く)。
     *   ★ 動かさないのは: Lv4 (HP 無限) / いまの盤のレベルと違う凸 (残り HP は別のレベルのもの) / もう撃破済み / HP が読めない
     *   ★ 減らすと 0 になる (= 撃破) ときは聞く (ask)。見込みのダメージで 0 にすると、倒していないのに撃破の通知が全員に飛ぶ。
     *     答え kill=true → 0 にする (撃破の通知) / kill=false → 減らさない (🎯 で合わせる)
     * @param {{ boss:{remaining_hp_raw:number,total_hp_raw:number}|null, seasonLevel:number, level:number, dmgRaw:number, hpOn?:boolean, kill?:boolean|null }} p
     * @returns {{ can:boolean, why:string|null, remRaw?:number, afterRaw?:number, mode:'sub'|'kill'|null, amountRaw?:number, ask:boolean, declined?:boolean }}
     *   why: 'lv4' | 'level' | 'dead' | 'noboss' | 'nodmg' (can のまま、ダメージが無いので減らさない) | null
     */
    function hpPlan({ boss, seasonLevel, level, dmgRaw, hpOn = true, kill = null } = {}) {
        const lv = Number(level) || 1;
        if (lv >= 4) return { can: false, why: 'lv4', mode: null, ask: false };
        const total = boss ? Number(boss.total_hp_raw) || 0 : 0, rem = boss ? Math.max(0, Number(boss.remaining_hp_raw) || 0) : 0;
        if (!boss || !(total > 0)) return { can: false, why: 'noboss', mode: null, ask: false };
        if ((Number(seasonLevel) || 1) !== lv) return { can: false, why: 'level', mode: null, ask: false };
        if (!(rem > 0)) return { can: false, why: 'dead', mode: null, ask: false, remRaw: 0, afterRaw: 0 };
        const base = { can: true, why: null, remRaw: rem };
        if (!hpOn) return { ...base, mode: null, ask: false, afterRaw: rem };
        if (kill === true) return { ...base, mode: 'kill', ask: false, afterRaw: 0, amountRaw: rem };
        const d = Math.max(0, Math.round(Number(dmgRaw) || 0));
        if (!(d > 0)) return { ...base, why: 'nodmg', mode: null, ask: false, afterRaw: rem };
        if (d >= rem) return kill === false ? { ...base, mode: null, ask: false, afterRaw: rem, declined: true } : { ...base, mode: null, ask: true, afterRaw: 0 };
        return { ...base, mode: 'sub', ask: false, afterRaw: rem - d, amountRaw: d };
    }

    /**
     * 予定とどこが違うか (記録の 1 行・盤の「✓ 完了 · 変更」・活動ログ)。ダメージは 0.01B 単位で比べる (入力の丸め)。
     *   damageRaw が 0 / 無い = 実際のダメージは分からない (予定どおり) → ダメージの違いには数えない
     * @returns {{ changed:boolean, teamChanged:boolean, dmgChanged:boolean, gone:string[], came:string[], text:string }}
     */
    function diffOf({ planTeam, team, plannedRaw, damageRaw } = {}) {
        const pt = names(planTeam), t = names(team);
        const gone = t.length ? pt.filter(c => !t.includes(c)) : [];
        const came = t.length ? t.filter(c => !pt.includes(c)) : [];
        const teamChanged = gone.length > 0 || came.length > 0;
        const d = Number(damageRaw) || 0, p = Number(plannedRaw) || 0;
        const dmgChanged = d > 0 && Math.round(d / 1e7) !== Math.round(p / 1e7);
        const parts = [];
        if (teamChanged) parts.push(`編成 ${gone.join('・') || '—'} → ${came.join('・') || '—'}`);
        if (dmgChanged) parts.push(`${fmtB(p)}B → ${fmtB(d)}B`);
        return { changed: teamChanged || dmgChanged, teamChanged, dmgChanged, gone, came, text: parts.join(' / ') };
    }

    /**
     * ✓ の行 (attacks) が予定 (決定の凸) と違うか — 盤の札「✓ 完了 · 変更」。キャラの無い行 (古い ✓) は編成を比べない
     * @param {{characters?:string[], damage_raw?:number, planned_damage_raw?:number}} row
     * @param {{team?:string[], dmgB?:number}} entry
     */
    function changeOf(row, entry) {
        if (!row || !entry) return { changed: false, teamChanged: false, dmgChanged: false, gone: [], came: [], text: '' };
        const chars = names(row.characters);
        const planned = Number(row.planned_damage_raw) > 0 ? Number(row.planned_damage_raw) : (Number(entry.dmgB) || 0) * 1e9;
        return diffOf({ planTeam: entry.team, team: chars.length ? chars : entry.team, plannedRaw: planned, damageRaw: row.damage_raw });
    }

    /**
     * 実際に使ったキャラで、その人の**後の凸** (決定のうち まだ済んでいない凸) ができなくなるか。
     *   予定の 5 人は決定のときに被らないよう組んである → 新しく入ったキャラ (予定に無かった人) だけを見る
     * @param {{ rows:Array<{idx:number, short?:string, name?:string, entries:Array<{planKey:string, memberId:any, team?:string[], done?:boolean, bossNumber:number, weakness?:string, level?:number}>}>, memberId:any, planKey:string, planTeam:string[], team:string[] }} p
     * @returns {Array<{ idx:number, label:string, bossNumber:number, weakness:string|null, level:number|null, chars:string[] }>}
     */
    function laterConflicts({ rows, memberId, planKey, planTeam, team } = {}) {
        const came = names(team).filter(c => !names(planTeam).includes(c));
        if (!came.length) return [];
        const out = [];
        for (const r of (Array.isArray(rows) ? rows : [])) for (const e of (r && Array.isArray(r.entries) ? r.entries : [])) {
            if (!e || e.done || e.planKey === planKey || String(e.memberId) !== String(memberId)) continue;
            const hit = names(e.team).filter(c => came.includes(c));
            if (hit.length) out.push({ idx: Number(r.idx), label: String(r.short || r.name || ''), bossNumber: Number(e.bossNumber), weakness: e.weakness || null, level: Number(e.level) || null, chars: hit });
        }
        return out;
    }

    /**
     * 記録する 5 人のうち、その人のきょうの**ほかの凸**でもう使ったキャラ (同じキャラは 1 日 1 回 = どちらかの記録が違う)。
     *   予定どおりのときに出れば「予定と違う編成で凸したかも → 変更あり」の合図 (12/5 の件)
     * @param {{ attacks:Array<{id?:any, plan_key?:string, boss_number?:number, characters?:string[]}>, planKey?:string, team:string[] }} p
     * @returns {Array<{ bossNumber:number|null, chars:string[] }>}
     */
    function usedToday({ attacks, planKey = null, team } = {}) {
        const t = names(team);
        if (!t.length) return [];
        const out = [];
        for (const a of (Array.isArray(attacks) ? attacks : [])) {
            if (!a || (planKey && a.plan_key === planKey)) continue;
            const hit = names(a.characters).filter(c => t.includes(c));
            if (hit.length) out.push({ bossNumber: a.boss_number != null ? Number(a.boss_number) : null, chars: hit });
        }
        return out;
    }

    /** 記録してよい 5 人か (変更あり): 5 人そろう・同じキャラ 2 回でない */
    function teamOk(team) {
        const t = names(team);
        if (t.length !== 5 || (Array.isArray(team) && team.length !== 5)) return { ok: false, why: 'count' };
        if (new Set(t).size !== 5) return { ok: false, why: 'dup' };
        return { ok: true, why: null };
    }

    root.attackTapDomain = { hpPlan, diffOf, changeOf, laterConflicts, usedToday, teamOk, fmtB };
})(typeof window !== 'undefined' ? window : globalThis);
