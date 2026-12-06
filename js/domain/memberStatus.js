// ============================================================================
// ドメイン: メンバー状況ボード (運営改修 #1 — 2026-09-01)
// ----------------------------------------------------------------------------
// 戦況タブ「👥 メンバー状況」カードの純ロジック。運営が「次に誰へ何を頼むか」を
// 1画面で判断できるよう、前日 (模擬・SLv・時間帯・通知) と当日 (凸・代理・締め凸返答) の
// 状態を1人1行にまとめ、「要対応」の理由を機械的に付ける。
//
// 入力は opsStore の盤面 (players[] — damagesByAttr / attacks / availableSlots / syncLevel /
// flexTime / notifyAllHours) と、追加取得した extras (通知購読・今期SLv登録・締め凸依頼・代理凸ログ)。
// 「要対応」の定義はここが唯一の置き場所 — 画面側で判定を書き足さないこと。
//
// optimal-plan.js と同じ規約: IIFE + root 直付け。DOM 非依存で node からテスト可能:
//   node tests/run-tests.mjs
// ============================================================================
(function (root) {
    'use strict';

    const ATTR_KEYS = ['fire', 'water', 'electric', 'iron', 'wind'];
    const ATTR_JP = { fire: '灼熱', water: '水冷', electric: '電撃', iron: '鉄甲', wind: '風圧' };
    const MAX_ATTACKS = 3;
    // 模擬の必要範囲は「キャラ被りなしで3属性」(= 3凸を別キャラで回せる)。5属性は運営が助かる加点扱いで強制しない
    // (2026-09-01 ユーザー判断)。同じキャラは1日1回しか使えないため、提出属性数ではなく
    // 「互いにキャラが被らない属性の最大数」で判定する
    const MOCK_REQUIRED = 3;

    // キャラ照合キーは模擬・ソルバー側 (mockLevelsDomain.charKey / optimal-plan.js) と同じ規則を使う。
    // 独自に空白除去などを足すと「同一キャラ」の判定が画面ごとにズレる (Codex指摘) — 実体があれば委譲
    const charKey = (c) => {
        const shared = root.mockLevelsDomain && root.mockLevelsDomain.charKey;
        return shared ? shared(c) : (typeof c === 'string' ? c : '').normalize('NFKC').trim().toLowerCase();
    };

    /**
     * 提出済み属性のうち、互いにキャラが被らない属性の最大数。
     * 各属性は複数の編成 (slot 1/2 = loadoutsByAttr) を持ちうるので、「属性ごとにどの編成を採るか」も
     * 含めて総当たりする (5属性 × 最大2編成 なので十分小さい)。slot1 同士が被っていても slot2 で
     * 回せるなら OK にする (代表編成だけ見ると偽陰性になる — Codex指摘)。
     * 編成が未記録の属性は「被り判定できない」= どの属性とも両立するものとして数える
     * (提出自体は済んでいるのに、記録の欠落で要対応にしない)。
     * @param {string[]} mockAttrs
     * @param {Record<string, {team?:string[]}[]>=} loadoutsByAttr  opsStore 盤面の loadoutsByAttr (優先)
     * @param {Record<string, string[]>=} teamsByAttr  代表編成 (loadouts が無い環境の後方互換)
     */
    function maxDisjointAttrs(mockAttrs, loadoutsByAttr, teamsByAttr) {
        const attrs = Array.isArray(mockAttrs) ? mockAttrs : [];
        const toSet = (chars) => new Set((Array.isArray(chars) ? chars : []).map(charKey).filter(Boolean));
        // 属性ごとの候補編成 (Set の配列)。候補が無い = ワイルドカード。
        // 編成が未記録の slot が1つでもあれば、その属性は「被り判定できない」= ワイルドカード
        // (記録の欠落で要対応にしない — 空編成を候補から捨てると slot1 被り・slot2 未記録の人を誤判定する。Codex指摘)
        const cands = attrs.map(a => {
            const lo = Array.isArray(loadoutsByAttr?.[a]) ? loadoutsByAttr[a].map(l => toSet(l?.team)) : [];
            if (lo.length) return lo.some(s => s.size === 0) ? [] : lo;
            const t = toSet(teamsByAttr?.[a]);
            return t.size ? [t] : [];
        });
        const disjoint = (a, b) => { for (const c of a) if (b.has(c)) return false; return true; };
        // idx の属性群について、各属性から編成を1つずつ選んで互いに被らない組合せがあるか (バックトラック)
        const feasible = (idx) => {
            const chosen = [];
            const rec = (k) => {
                if (k === idx.length) return true;
                const options = cands[idx[k]];
                if (!options.length) return rec(k + 1);          // ワイルドカード
                for (const s of options) {
                    if (chosen.every(c => disjoint(c, s))) { chosen.push(s); if (rec(k + 1)) return true; chosen.pop(); }
                }
                return false;
            };
            return rec(0);
        };
        let best = 0;
        for (let mask = 1; mask < (1 << attrs.length); mask++) {
            const idx = []; for (let i = 0; i < attrs.length; i++) if (mask & (1 << i)) idx.push(i);
            if (idx.length <= best) continue;
            if (feasible(idx)) best = idx.length;
        }
        return best;
    }

    /** ローカル日付 YYYY-MM-DD (hard_date との比較用。運用は日本時間の端末前提) */
    function localDateStr(d) {
        const x = d instanceof Date ? d : new Date(d);
        const p = (n) => String(n).padStart(2, '0');
        return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
    }

    /**
     * 自動フェーズ判定: ハード日当日以降は 'day'、それより前は 'pre'。
     * @param {string|null|undefined} hardDate  'YYYY-MM-DD'
     * @param {Date|number=} now
     */
    function phaseFor(hardDate, now) {
        if (!hardDate) return 'pre';
        const today = localDateStr(now == null ? new Date() : now);
        return today >= String(hardDate).slice(0, 10) ? 'day' : 'pre';
    }

    const toIdSet = (v) => new Set((v instanceof Set ? [...v] : Array.isArray(v) ? v : []).map(Number));

    /**
     * 1人1行の状態を組み立てる。
     * @param {Object} args
     * @param {Object[]} args.players  opsStore 盤面の players
     * @param {{pushPlayerIds?:any, pushCheck?:({sentAt:string|null, confirmed:{player_id:number, at?:string}[]}|null), slvThisSeasonIds?:any, proxyEvents?:{player_id:number}[], availConfirmations?:({player_id:number,confirmed_at?:string,unavailable?:boolean,slot_count?:number}[]|null)}=} args.extras
     *   ★ 各項目は 配列 = 分かっている ([] は本当に誰もいない) / null・省略 = 取得できなかった (分からない)。
     *     分からないものは理由に積まない・集計にも数えない (availConfirmations が先に採っていた契約。全体監査 2026-09-14 #4)
     * @param {'pre'|'day'} args.phase
     * @returns {Object[]} rows (未ソート)
     */
    function buildRows({ players, extras, phase } = {}) {
        const ex = extras || {};
        // ★ null・省略 = 取得できなかった (分からない)。[] = 本当に誰もいない。
        //   分からないものは「未登録」と言わない — [] に潰すと通信断のたびに全員が未登録に化ける (全体監査 2026-09-14 #4)
        const known = (v) => Array.isArray(v) || v instanceof Set;
        const pushKnown = known(ex.pushPlayerIds);
        const slvListKnown = known(ex.slvThisSeasonIds);
        const proxyKnown = Array.isArray(ex.proxyEvents);
        const pushSet = toIdSet(ex.pushPlayerIds);
        const slvSet = toIdSet(ex.slvThisSeasonIds);
        // 今期の戦闘可能時間の確認 (37)。★ 未確認は「空欄」と同じ **未確定** として扱う —
        // 前月の設定が残っているだけの人を「登録済み」と数えると、当日いない人が候補に出る。
        // ★★ availConfirmations が null = **機能そのものが未適用**。この場合は
        //   「全員が未確認」ではないので、確認の理由も催促も出さない (Codex指摘 2026-09-07)
        const availSupported = Array.isArray(ex.availConfirmations);
        const availBy = new Map();
        for (const c of (availSupported ? ex.availConfirmations : [])) {
            const pid = Number(c?.player_id);
            if (Number.isFinite(pid)) availBy.set(pid, c);
        }
        // 🔔 通知の疎通確認 (2026-10-07): 運営が確認の通知を送り、届いた人がタップすると記録される。
        //   pushCheck: { sentAt, confirmed:[{player_id, at}] } / null・省略 = 取れなかった (分からない)
        const checkKnown = !!ex.pushCheck && Array.isArray(ex.pushCheck.confirmed);
        const checkSent = checkKnown && !!ex.pushCheck.sentAt;
        const checkBy = new Map();
        for (const c of (checkKnown ? ex.pushCheck.confirmed : [])) {
            const pid = Number(c?.player_id);
            if (Number.isFinite(pid)) checkBy.set(pid, c.at || null);
        }
        // 📱 端末の状態 (49・2026-10-08): 本人の端末が報告した 許可 / 拒否 と最後に開いた日時。配列 = 分かっている / null = 未適用・取れなかった
        const devKnown = Array.isArray(ex.memberDevices);
        const devBy = latestDeviceByPlayer(devKnown ? ex.memberDevices : []);
        const proxyBy = new Map();
        for (const e of (Array.isArray(ex.proxyEvents) ? ex.proxyEvents : [])) {
            const pid = Number(e?.player_id);
            if (!Number.isFinite(pid)) continue;
            proxyBy.set(pid, (proxyBy.get(pid) || 0) + 1);
        }
        const isDay = phase === 'day';
        return (Array.isArray(players) ? players : []).map(p => {
            const id = Number(p.id);
            const dmg = p.damagesByAttr || {};
            const mockAttrs = ATTR_KEYS.filter(a => (Number(dmg[a]) || 0) > 0);
            const missingAttrs = ATTR_KEYS.filter(a => !mockAttrs.includes(a));
            const mockUsable = maxDisjointAttrs(mockAttrs, p.loadoutsByAttr, p.teamsByAttr);   // キャラ被りなしで回せる属性数 (全編成を考慮)
            const mockOk = mockUsable >= MOCK_REQUIRED;
            const slots = Array.isArray(p.availableSlots) ? p.availableSlots : [];
            const flex = !!p.flexTime;
            const slvKnown = !p.syncLevelEstimated && Number(p.syncLevel) > 0;
            // 今季の登録リストが取れていないときは「今季」「前回」のどちらとも言えない (両方 null・理由も積まない)
            const slvNow = slvListKnown && slvSet.has(id) && slvKnown ? Number(p.syncLevel) : null;
            const slvPrev = slvListKnown && slvNow == null && slvKnown ? Number(p.syncLevel) : null;
            const attacks = (Array.isArray(p.attacks) ? p.attacks : []).map(a => ({
                level: a?.level == null ? null : Number(a.level),
                bossNumber: a?.boss_number == null ? null : Number(a.boss_number),
            }));
            const atkCount = Math.min(attacks.length, MAX_ATTACKS);
            const push = pushKnown ? pushSet.has(id) : null;          // null = 分からない
            const proxyCount = proxyKnown ? (proxyBy.get(id) || 0) : 0;
            // ★ 当日は 3 凸を済ませた時点でその人は終わり (2026-10-31 ふるり「3回凸が完了した時点でその人の凸は終了としたい」)。
            //   模擬・SLv・時間帯・通知が残っていても当日の要対応にしない (SLv はレイドのあとに月次 JSON で一気に取り込む)。
            //   前日 (pre) は従来どおり。チップ (模擬・SLv など) は事実なのでそのまま出す
            const finished = isDay && atkCount >= MAX_ATTACKS;

            const reasons = [];
            if (isDay && atkCount < MAX_ATTACKS) reasons.push({ key: 'attacks', label: `凸 残${MAX_ATTACKS - atkCount}` });
            if (!mockOk) {
                reasons.push({
                    key: 'mock',
                    label: mockUsable < mockAttrs.length
                        ? `模擬 被りなし${mockUsable}/${MOCK_REQUIRED} (提出${mockAttrs.length}属性・キャラ被り)`
                        : `模擬 被りなし${mockUsable}/${MOCK_REQUIRED}`,
                });
            }
            if (slvListKnown && slvNow == null) reasons.push({ key: 'slv', label: slvPrev ? `SLv未登録 (前回 ${slvPrev})` : 'SLv未登録' });
            // 時間帯の状態は3つ: 未登録 / 登録はあるが今期未確認 / 今期確認済み。
            // ★ 「今回は難しい」と申告した人は**確認済み**として扱う (催促の対象から外す) —
            //   出られないことが分かっているのは、分からないより運営にとって良い状態
            const confirm = availBy.get(id) || null;
            const availConfirmed = !!confirm;
            const availUnavailable = !!(confirm && confirm.unavailable);
            // 確認した時点から時間帯が変わっている = 確認後に本人が触った。
            // ★ 枠**数**だけだと h21→h22 の付け替えを見逃す。確認時の枠そのもの (slots_snapshot)
            //   があればそれで比べ、無い旧行 (37 初期の記録) は枠数で見る (Codex指摘 2026-09-07)
            const confSlots = Array.isArray(confirm && confirm.slots_snapshot) ? confirm.slots_snapshot : null;
            const availChanged = !!confirm && !confirm.unavailable && (confSlots
                ? (confSlots.length !== slots.length || [...confSlots].sort().join(',') !== [...slots].sort().join(','))
                : (confirm.slot_count != null && Number(confirm.slot_count) !== slots.length));
            if (!slots.length && !flex && !availUnavailable) {
                reasons.push({ key: 'slots', label: '時間帯未登録' });
            } else if (!availSupported) {
                /* 機能未適用: 確認まわりの理由は積まない */
            } else if (!availConfirmed) {
                reasons.push({ key: 'availConfirm', label: '時間帯 今期未確認' });
            } else if (availChanged) {
                const before = confSlots ? confSlots.length : confirm.slot_count;
                reasons.push({
                    key: 'availChanged',
                    label: (before === slots.length)
                        ? `時間帯を確認後に変更 (${slots.length}枠のまま中身が変化)`
                        : `時間帯を確認後に変更 (${before}→${slots.length}枠)`,
                });
            }
            if (pushKnown && !push) reasons.push({ key: 'push', label: '通知購読なし' });
            // 📱 最後に開いた端末で通知が「拒否」。購読が (別の端末や古い行で) 残っていても、その端末には出ない。
            //   購読なしの人は「通知購読なし」が理由 (重ねて言わない)。49 未適用 (devKnown=false) は何も言わない (分からない)
            const dev = devBy.get(id) || null;
            const device = dev ? { permission: String(dev.push_permission || 'unknown'), kind: deviceKind(dev.ua), lastSeenAt: dev.last_seen_at || null, appBuild: dev.app_build || null, endpoint: dev.push_endpoint || null } : null;
            const pushDenied = !!device && device.permission === 'denied';
            if (pushDenied && push) reasons.push({ key: 'pushDenied', label: '通知 端末で拒否' });
            // 疎通確認: 'ok' = 届いた / 'wait' = 送ったがまだ / 'none' = まだ送っていない / null = 分からない。
            // ★ 届いた記録があれば 'ok' (送った印が読めなくても、届いた事実は変わらない)。
            // ★ 購読なしの人は「通知購読なし」が理由 (届くはずがないので「未確認」を重ねて言わない)
            const pushCheck = !checkKnown ? null : checkBy.has(id) ? 'ok' : checkSent ? 'wait' : 'none';
            if (pushCheck === 'wait' && push !== false) reasons.push({ key: 'pushcheck', label: '通知 未確認' });

            return {
                id, name: String(p.name ?? ''),
                avatarChar: p.avatar_character || null,
                avatarUrl: p.avatar_url || null,
                strong: Array.isArray(p.strong_attributes) ? p.strong_attributes : [],
                mockCount: mockAttrs.length, missingAttrs, mockUsable, mockOk,
                slvNow, slvPrev,
                slots, flex, allHours: !!p.notifyAllHours,
                availSupported, availConfirmed, availUnavailable, availChanged,
                availConfirmedAt: confirm ? (confirm.confirmed_at || null) : null,
                push, pushCheck, pushCheckAt: checkBy.get(id) || null,
                device, pushDenied, deviceUnknown: !devKnown,
                attacks, atkCount, proxyCount,
                // 取得できなかった項目 (画面は「?」を出し、集計は「—」にする)
                pushUnknown: !pushKnown, slvUnknown: !slvListKnown, proxyUnknown: !proxyKnown,
                finished,
                reasons: finished ? [] : reasons, todo: !finished && reasons.length > 0,
            };
        });
    }

    /**
     * ⑤ 時間がまだの人 (2026-11-27 ふるり「時間帯 登録 n/31 を押すと時間がまだの人だけ」)。理由「時間帯未登録」と同じ物差し:
     *   時間が無く・⏳隙間型でもなく・「今回は難しい」でもない人 (今回は難しいと申告した人は催促しない)
     */
    const isTimeMissing = (r) => !!r && !(Array.isArray(r.slots) && r.slots.length) && !r.flex && !r.availUnavailable;

    /**
     * 表示順: 'why' = 要対応の順 / 'name' = 名前順。
     * ★ 'why' は理由の**数**ではなく、順に比べる (2026-12-03 ふるり「通知購読の可否は優先度を一番下げて。時間を設定していない人を上に残し、設定した人は下、
     *   中でも通知 ON の人は下・OFF は上」)。数で比べると「時間が未設定」と「通知購読なし」が同じ 1 つになり、模擬が出せない間 (全員に模擬の理由が 1 つ) は
     *   時間を入れた人と入れていない人が混ざっていた:
     *   ① 参加可能時間 (未登録 → 今期の確認がまだ → 確認のあとに変えた → 問題なし) → ② ほかの理由 (模擬・SLv・当日の残り凸) が多い順 →
     *   ③ 通知 (購読なし → 端末で拒否 → 疎通確認がまだ → 問題なし) → ④ 名前。どれも理由 (reasons) から決める (当日に 3 凸を済ませた人は理由が空 = いちばん下)
     */
    //   ★ 段に入れるのは知っている理由だけ (Codex 監査 65cab49): 知らない理由・壊れた要素は並びに使わない、同じ理由は 1 回と数える。
    //   buildRows に理由を足したら、ここで段を決める (決め忘れはテストが落とす = SORT_KEYS に無い key を buildRows が作ると落ちる)
    const SORT_TIME = { slots: 0, availConfirm: 1, availChanged: 2 };
    const SORT_PUSH = { push: 0, pushDenied: 1, pushcheck: 2 };
    const SORT_OTHER = new Set(['attacks', 'mock', 'slv']);
    const SORT_KEYS = [...Object.keys(SORT_TIME), ...Object.keys(SORT_PUSH), ...SORT_OTHER];
    function sortKeyOf(r) {
        const keys = new Set((Array.isArray(r && r.reasons) ? r.reasons : []).map(w => w && w.key).filter(k => typeof k === 'string'));
        const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
        let time = 3, push = 3, other = 0;
        for (const k of keys) {
            if (has(SORT_TIME, k)) time = Math.min(time, SORT_TIME[k]);
            else if (has(SORT_PUSH, k)) push = Math.min(push, SORT_PUSH[k]);
            else if (SORT_OTHER.has(k)) other++;
        }
        return { time, other, push };
    }
    function sortRows(rows, mode) {
        const out = [...(Array.isArray(rows) ? rows : [])];
        const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'ja');
        if (mode === 'name') return out.sort(byName);
        const key = new Map(out.map(r => [r, sortKeyOf(r)]));
        return out.sort((a, b) => { const x = key.get(a), y = key.get(b); return (x.time - y.time) || (y.other - x.other) || (x.push - y.push) || byName(a, b); });
    }

    /** 上段の集計。value/total、bad = 注意色にするか */
    function summarize(rows, phase) {
        const rs = Array.isArray(rows) ? rows : [];
        const n = rs.length;
        const cnt = (f) => rs.filter(f).length;
        // ★ 取得できなかった欄は「—」+ 取得失敗 (0 と出すと「全員済み」に見える。全体監査 2026-09-14 #4)
        const unknown = (k) => rs.some(r => r && r[k]);
        const na = { value: '—', total: null, bad: false, sub: '取得失敗' };
        if (phase === 'day') {
            const done = cnt(r => r.atkCount >= MAX_ATTACKS);
            const remaining = rs.reduce((s, r) => s + (MAX_ATTACKS - r.atkCount), 0);
            return [
                { key: 'done', label: '3凸 完了', value: done, total: n, bad: done < n },
                { key: 'remaining', label: '残凸 合計', value: remaining, total: null, bad: remaining > 0 },
                { key: 'proxy', label: '代理 登録', ...(unknown('proxyUnknown') ? na : { value: cnt(r => r.proxyCount > 0), total: null, bad: false }) },
            ];
        }
        const mock = cnt(r => r.mockOk);
        const mockFull = cnt(r => r.mockCount >= ATTR_KEYS.length);
        const slv = cnt(r => r.slvNow != null);
        const slots = cnt(r => r.slots.length > 0 || r.flex);
        // ★ 「今期確認した人」を別に数える。登録があるだけの人と区別しないと、
        //   前月の設定が残っているだけの人まで「登録済み」に見える
        const availOk = cnt(r => r.availConfirmed);
        const availSupported = rows.some(r => r.availSupported);
        const push = cnt(r => r.push);
        return [
            { key: 'mock', label: '模擬 3属性 (被りなし)', value: mock, total: n, bad: mock < n, sub: `5属性 ${mockFull}` },
            { key: 'slv', label: 'SLv 登録', ...(unknown('slvUnknown') ? na : { value: slv, total: n, bad: slv < n }) },
            { key: 'slots', label: '時間帯 登録', value: slots, total: n, bad: slots < n },
            // 機能未適用の環境では欄ごと出さない (0/30 と出ると誤解を招く)
            ...(availSupported ? [{ key: 'availConfirm', label: '時間帯 今期確認', value: availOk, total: n, bad: availOk < n }] : []),
            { key: 'push', label: '通知 購読', ...(unknown('pushUnknown') ? na : { value: push, total: n, bad: push < n }) },
            // 📱 最後に開いた端末で通知が「拒否」の人数 (49)。分からない (未適用) ときは欄ごと出さない
            ...(!rs.length || rs.every(r => r.deviceUnknown) ? [] : [{ key: 'pushDenied', label: '通知 端末で拒否', value: cnt(r => r.pushDenied), total: n, bad: cnt(r => r.pushDenied) > 0 }]),
            // 疎通確認を送ったあとだけ出す (送る前に 0/31 と出すと「誰にも届いていない」に見える)
            ...(rs.some(r => r.pushCheck === 'ok' || r.pushCheck === 'wait')
                ? [{ key: 'pushcheck', label: '通知 届いた', value: cnt(r => r.pushCheck === 'ok'), total: n, bad: cnt(r => r.pushCheck === 'ok') < n }] : []),
        ];
    }

    /** 📱 UA から端末の種類 (運営が「どの端末か」を読むためだけ。判定はここが唯一) */
    function deviceKind(ua) {
        const s = String(ua || '');
        if (/iPhone|iPod/.test(s)) return 'iPhone';
        if (/iPad/.test(s)) return 'iPad';
        if (/Android/.test(s)) return 'Android';
        if (/Windows|Macintosh|CrOS|Linux/.test(s)) return 'PC';
        return '?';
    }
    /** 📱 人ごとに最後に開いた端末 (last_seen_at が最大の行)。配列以外は空の Map */
    function latestDeviceByPlayer(devices) {
        const by = new Map();
        // 時刻で比べる (文字列の辞書順だと +09:00 などのオフセット表記で逆転する: Codex指摘)。読めない時刻は最も古い扱い
        const ts = (v) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : -Infinity; };
        for (const d of (Array.isArray(devices) ? devices : [])) {
            const pid = Number(d && d.player_id);
            if (!Number.isFinite(pid)) continue;
            const cur = by.get(pid);
            if (!cur || ts(d.last_seen_at) > ts(cur.last_seen_at)) by.set(pid, d);
        }
        return by;
    }

    /**
     * 催促Push の文面 (その人の要対応理由から組み立てる)。届かない人 (通知未購読) は null
     * @returns {{title:string, body:string, url:string}|null}
     */
    function nudgeMessage(row, phase) {
        if (!row || !row.push) return null;
        // ★ 「今回は難しい」と申告した人には催促を送らない。
        //   出られないと分かっている人に模擬やSLvの督促を送るのは筋が悪い (Codex指摘 2026-09-07)
        if (row.availUnavailable) return null;
        const keys = new Set((row.reasons || []).map(r => r.key));
        if (phase === 'day' && keys.has('attacks')) {
            return { title: '📷 凸の結果のお願い', body: `凸が残り${MAX_ATTACKS - row.atkCount}件です。凸したら結果のスクショを Discord に貼ってください🙏 (運営が PAD に登録します)`, url: './?tab=mypage' };
        }
        const parts = [];
        if (keys.has('mock')) {
            const need = Math.max(0, MOCK_REQUIRED - (row.mockUsable || 0));
            parts.push(row.mockUsable < row.mockCount
                ? `模擬 (キャラ被りなしで${MOCK_REQUIRED}属性必要・あと${need}属性。未登録: ${row.missingAttrs.map(a => ATTR_JP[a]).join('・') || 'なし'})`
                : `模擬 (キャラ被りなしで${MOCK_REQUIRED}属性必要・あと${need}属性: ${row.missingAttrs.map(a => ATTR_JP[a]).join('・')})`);
        }
        if (keys.has('slv')) parts.push('シンクロレベル');
        if (keys.has('slots')) parts.push('参加可能時間');
        if (!parts.length) {
            // 未登録は無いが「今期まだ確認していない」だけの人には、確認のお願いを送る
            if (keys.has('availConfirm')) {
                return {
                    title: '⏰ 参加可能時間の確認をお願いします',
                    body: '今回のレイドに出られるブロックと凸数を Discord で運営に伝えてください🙏 前回と同じなら「同じ」で OK です (運営が登録します)。',
                    url: './?tab=mypage',
                };
            }
            if (keys.has('availChanged')) {
                return {
                    title: '⏰ 参加可能時間が変わっています',
                    body: '登録されている参加可能時間が、確認したあとに変わっています。いまの時間でよいか Discord で運営に伝えてください🙏 (運営が確認を付けます)',
                    url: './?tab=mypage',
                };
            }
            return null;
        }
        return { title: '🪞 レイド前の登録のお願い', body: `${parts.join(' / ')} が未登録です。模擬は PAD のホームの「📸 スクショから登録する」から (難しければ Discord にスクショを貼れば運営が登録します)。参加可能時間 (出られるブロックと凸数) も Discord で運営に伝えてください🙏 (運営が登録します)`, url: './?tab=mypage' };
    }

    root.memberStatusDomain = { ATTR_KEYS, ATTR_JP, MAX_ATTACKS, MOCK_REQUIRED, phaseFor, buildRows, sortRows, SORT_KEYS, summarize, isTimeMissing, nudgeMessage, localDateStr, maxDisjointAttrs, deviceKind, latestDeviceByPlayer };
})(typeof window !== 'undefined' ? window : globalThis);
