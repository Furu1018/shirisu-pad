// ============================================================================
// 戦況の変化 (ボス撃破 / レベル開放 / 残り 1 体) の検知と、戦況のまとめの文面 — 純ロジック
// ----------------------------------------------------------------------------
// 「前回見た盤面」と「いまの盤面」を比べて、通知すべき変化だけを返す。
// DOM も通信も触らないので単体テストできる (tests/run-tests.mjs)。
//
// なぜ差分で見るのか:
//   「残HPが0のボス」を毎回そのまま通知対象にすると、アプリを開いた時点で
//   既に倒れているボスを一斉に「撃破!」と流してしまう。
//   テストシーズンのシード (残HPを0にする) でも誤爆する。
//
// なぜ総HP0のボスを除くのか:
//   total_hp_raw が未記録 (0) だと「撃破」と「まだHPを入れていない」を区別できない。
//   古いシーズンは5体とも未記録なので、これを撃破扱いすると全部誤爆する。
// ============================================================================
(function (root) {
    'use strict';

    // 盤面から「倒れているボス番号の集合」を作る
    function deadBossNumbers(bosses) {
        const out = new Set();
        (bosses || []).forEach(b => {
            const total = Number(b.total_hp_raw) || 0;
            const rem = Number(b.remaining_hp_raw) || 0;
            if (total > 0 && rem <= 0) out.add(Number(b.boss_number));
        });
        return out;
    }

    // まだ生きているボス番号 (総HPが入っていて残りがある)。総HP 0 = 未設定のボスは数えない
    function aliveBossNumbers(bosses) {
        const out = [];
        (bosses || []).forEach(b => {
            const total = Number(b.total_hp_raw) || 0;
            const rem = Number(b.remaining_hp_raw) || 0;
            if (total > 0 && rem > 0) out.push(Number(b.boss_number));
        });
        return out.sort((a, b) => a - b);
    }

    // 盤面のスナップショット (前回との比較に使う最小限)
    function snapshotBoard(season, bosses) {
        return {
            seasonId: season ? season.id : null,
            level: Number(season && season.current_level) || 1,
            dead: deadBossNumbers(bosses),
            alive: aliveBossNumbers(bosses),
        };
    }

    /**
     * 前回と今回を比べて、通知すべき変化を返す。
     * @param {{seasonId:*, level:number, dead:Set<number>, alive?:number[]}|null} prev 前回のスナップショット
     * @param {{seasonId:*, level:number, dead:Set<number>, alive?:number[]}} cur いまのスナップショット
     * @returns {{defeated:number[], levelOpened:number|null, from:number|null, lastBoss:number|null}}
     *   prev が無い / シーズンが違う場合は何も返さない (初回観測は記録だけ)
     *   lastBoss = 「このレベルは残り 1 体」になったときの、その 1 体のボス番号 (チームの状況として全員に知らせる節目)。
     *     ★ **いま誰かが倒した結果**として 1 体になったときだけ (defeated があるとき)。
     *       レベルが開いた直後に運営がボスHPを 1 体ずつ入れている途中 (生きているのが 1 体) を「残り 1 体」と言わない。
     *     ★ レベルが上がった差分では出さない (新しいレベルの話なのか前のレベルの話なのか決まらない)。
     *     ★ もともと 1 体しか居ないレベル (Lv4 = ボス5 だけ) では出さない (倒れた + 生きている が 2 体以上のときだけ)
     */
    function diffRaidEvents(prev, cur) {
        const none = { defeated: [], levelOpened: null, from: null, lastBoss: null };
        if (!prev || !cur) return none;
        if (String(prev.seasonId) !== String(cur.seasonId)) return none;   // シーズンが変わった
        const defeated = [...cur.dead].filter(n => !prev.dead.has(n)).sort((a, b) => a - b);
        const up = Number(cur.level) > Number(prev.level);
        const alive = Array.isArray(cur.alive) ? cur.alive : null;
        const lastBoss = (!up && defeated.length > 0 && alive && alive.length === 1 && (cur.dead.size + alive.length) >= 2)
            ? alive[0] : null;
        return {
            defeated,
            levelOpened: up ? Number(cur.level) : null,
            from: up ? Number(prev.level) : null,
            lastBoss,
        };
    }

    // ---- 戦況のまとめ (チームの状況・2026-10-07 ユーザー決定「節目だけ全員に」) ----
    // 2026-11-27 から定時 (12・18・21・24 時) に自動で送らない — ⚔️ 戦況の「📣 当日の知らせ」で運営が押したときに送る (ふるり「通知は運営がボタンを押したときだけ」)。
    //   定時の印 (DIGEST_HOURS / digestSlot) はそのとき撤去した

    /**
     * 戦況のまとめの文面 (hourJst = 送る時刻)。★ 数字は盤面そのもの (運営の HP 更新と凸報告) — 画面と別の数え方をしない
     * @param {Object} a
     * @param {number} a.hourJst      0-23
     * @param {number} a.level        いまのレベル
     * @param {{boss_number:number, name?:string, total_hp_raw:number, remaining_hp_raw:number}[]} a.bosses
     * @param {number} a.done         報告された凸の数
     * @param {number} a.capacity     定員 (「今回は難しい」でない人 × 3)
     * @returns {{title:string, body:string}}
     */
    function digestText({ hourJst, level, bosses, done, capacity } = {}) {
        const h = Number(hourJst) || 0;
        const lv = Number(level) || 1;
        const d = Math.max(0, Number(done) || 0);
        const cap = Math.max(d, Number(capacity) || 0);
        const left = cap - d;
        const list = (Array.isArray(bosses) ? bosses : []).slice().sort((x, y) => Number(x.boss_number) - Number(y.boss_number));
        let line;
        if (lv >= 4) {
            // Lv4 = ボス5 だけ・HP 無限。割合は出せない
            line = 'Lv4: ボス5 に入れた分がそのまま与ダメになります';
        } else {
            line = list.map(b => {
                const total = Number(b.total_hp_raw) || 0, rem = Number(b.remaining_hp_raw) || 0;
                if (!(total > 0)) return `B${b.boss_number} —`;
                if (rem <= 0) return `B${b.boss_number} 撃破`;
                return `B${b.boss_number} 残${Math.max(1, Math.round(rem / total * 100))}%`;
            }).join(' · ');
        }
        return {
            title: `📊 戦況まとめ (${h === 0 ? 24 : h}時) — Lv${lv}・残り ${left} 凸`,
            body: `凸 ${d}/${cap}${left === 0 ? ' (全員完了)' : ''}\n${line}`,
        };
    }

    /**
     * ④ 予定とのずれ (2026-11-27 ふるり「入れる」・見本 88yepqLS55WK18h7j37nwi ④): いまのレベルの生きているボスごとに、実際に減った HP と
     *   凸の予定 (✓ の凸 = ✓ を付けたときの予定ダメージ planned_damage_raw / 数字で取り込んだ凸 = その数字 damage_raw) を比べる。
     *   ★ 撃破したボスは数えない (残り HP を超えたぶんが記録されないので、予定より少なく見える)。数えられる凸が 1 つも無いボスも数えない
     *   ★ HP は運営が 🎯 で合わせた値 — ✓ がまだの凸のぶんが HP に入っていると高く出る / HP が古いと低く出る (画面が言う)
     *   ★ 見せるだけ (🧮 の見込みには掛けない: ふるり 11/27「まず見せるだけ」)
     * @param {{ level:number, bosses:{boss_number:number,total_hp_raw:number,remaining_hp_raw:number}[], attacks:{boss_number:number,level:number,damage_raw?:number,planned_damage_raw?:number}[] }} a
     * @returns {{ rows:{bossNumber:number,expectedB:number,actualB:number,ratio:number,n:number}[], expectedB:number, actualB:number, ratio:number|null, n:number, killed:number[], unknown:number, infinite?:boolean }}
     */
    function planGap({ level, bosses, attacks } = {}) {
        const lv = Number(level) || 1;
        if (lv >= 4) return { rows: [], expectedB: 0, actualB: 0, ratio: null, n: 0, killed: [], unknown: 0, est: 0, infinite: true };   // Lv4 は HP 無限 = 削った量で比べられない
        const by = new Map(); let unknown = 0, est = 0;
        // ✓ の見込みで減らした HP (61・hp_applied_raw) のうち、ボスの HP を 🎯 で合わせたあと (bosses.updated_at より後) に減らしたものは
        //   「実際に減った HP」ではない → その凸は予定にも数えず、減らしたぶんを HP の減りから引く (見込みで減らした凸を数えると、いつも 100% に寄る)
        const updAt = new Map((Array.isArray(bosses) ? bosses : []).map(b => [Number(b && b.boss_number), Date.parse(b && b.updated_at)]));
        const estBy = new Map();
        for (const a of (Array.isArray(attacks) ? attacks : [])) {
            if (!a || (Number(a.level) || 1) !== lv || a.boss_number == null) continue;
            const applied = Number(a.hp_applied_raw) || 0;
            if (applied > 0) {
                const u = updAt.get(Number(a.boss_number)), t = Date.parse(a.reported_at);
                if (!Number.isFinite(u) || !Number.isFinite(t) || t > u) { estBy.set(Number(a.boss_number), (estBy.get(Number(a.boss_number)) || 0) + applied); est += 1; continue; }
            }
            const real = Number(a.damage_raw) || 0, plan = Number(a.planned_damage_raw) || 0;
            const v = real > 0 ? real : plan;
            if (!(v > 0)) { unknown += 1; continue; }   // 予定も数字も無い凸 (56 より前の ✓ など) は数えない
            const b = Number(a.boss_number), x = by.get(b) || { sum: 0, n: 0 };
            x.sum += v; x.n += 1; by.set(b, x);
        }
        const rows = [], killed = [];
        for (const b of (Array.isArray(bosses) ? bosses : []).slice().sort((x, y) => Number(x.boss_number) - Number(y.boss_number))) {
            const total = Number(b.total_hp_raw) || 0, rem = Number(b.remaining_hp_raw) || 0, x = by.get(Number(b.boss_number));
            if (!(total > 0) || !x) continue;
            if (rem <= 0) { killed.push(Number(b.boss_number)); continue; }
            const actual = Math.max(0, total - rem - (estBy.get(Number(b.boss_number)) || 0));
            rows.push({ bossNumber: Number(b.boss_number), expectedB: x.sum / 1e9, actualB: actual / 1e9, ratio: actual / x.sum, n: x.n });
        }
        const e = rows.reduce((t, r) => t + r.expectedB, 0), ac = rows.reduce((t, r) => t + r.actualB, 0);
        return { rows, expectedB: e, actualB: ac, ratio: e > 0 ? ac / e : null, n: rows.reduce((t, r) => t + r.n, 0), killed, unknown, est };
    }

    /**
     * 🗣 9e (2026-10-24): ボス HP の照合 — スクショから読み取った値と いまの値 の差分。保存の前に「何が変わるか」を 1 行で見せるため。
     * rows = [{ bossNumber, curB, nextB }] (nextB が null = 読めなかった)。B 単位・小数 2 桁で比べる (入力欄と同じ丸め)。
     * up = 残 HP が増えている (レベルが開いた直後でなければ読み違いの疑い)
     * @returns {{ rows: Array<{bossNumber:number, curB:number, nextB:number|null, deltaB:number, changed:boolean, read:boolean, up:boolean, label:string}>, changed:number, read:number, unread:number }}
     */
    function bossHpDiff(rows) {
        // 丸めは入力欄の表示 (toFixed(2)) と同じ式で (Math.round(v*100)/100 とは 2.675 のような値でずれ得る: Codex 9e A)
        const r2 = (v) => Number(Number(v).toFixed(2));
        const fmt = (v) => r2(v).toFixed(2).replace(/\.?0+$/, '');
        const out = (Array.isArray(rows) ? rows : []).map(x => {
            const curOk = x.curB != null && String(x.curB).trim() !== '' && Number.isFinite(Number(x.curB));
            const curB = curOk ? r2(x.curB) : null;
            const read = x.nextB != null && Number.isFinite(Number(x.nextB));
            const nextB = read ? r2(x.nextB) : null;
            const deltaB = (read && curOk) ? r2(nextB - curB) : 0;
            const changed = read && (!curOk || Math.abs(deltaB) >= 0.005);   // いまの値が分からなければ、読めた値で上書きされる = 変わる
            const up = changed && curOk && deltaB > 0;
            const label = !read ? '読めず (手で入力)'
                : !curOk ? `いまの値が不明 → ${fmt(nextB)}B`
                : !changed ? `${fmt(curB)}B のまま`
                : `${fmt(curB)} → ${fmt(nextB)}B (${up ? '+' : '−'}${fmt(Math.abs(deltaB))})`;
            return { bossNumber: Number(x.bossNumber), curB, curOk, nextB, deltaB, changed, read, up, label };
        });
        return { rows: out, changed: out.filter(x => x.changed).length, read: out.filter(x => x.read).length, unread: out.filter(x => !x.read).length };
    }

    root.raidEventsDomain = { deadBossNumbers, aliveBossNumbers, snapshotBoard, diffRaidEvents, digestText, planGap, bossHpDiff };
})(typeof globalThis !== 'undefined' ? globalThis : this);
