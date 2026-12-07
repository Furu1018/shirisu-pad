// ============================================================================
// 🎮 練習モードの実行テスト
//   node tests/practice.mjs
// ----------------------------------------------------------------------------
// 練習モードは「本番の画面と js/supabase-client.js の関数をそのまま動かし、通信だけ端末の中の偽のサーバで受ける」。
// ここでは実際に動かして、次の約束を固定する:
//   1. 偽のサーバ (js/practice/server.js) が、本番のサーバと同じ答えを返す
//      (問い合わせの口 / 主キー・一意制約 / 予約のトリガー / RPC = supabase/39・40・45・47 の写し)
//   2. **本物の** js/supabase-client.js の関数が、偽のサーバ相手に最後まで動く (時間の確認 → 模擬 → 予約 → 承認 → 凸報告 → 締め凸)
//   3. 練習中は本物の DB へ書かない (本物のクライアントを作らない・通信は GET 1 回だけ・端末の通知設定に触れない)
//   4. 起動 (js/practice/boot.js) が、印が無ければ何もせず、あれば 端末の記憶・時計 を練習用に差し替える
// ★ ブラウザでの通し確認 (案内の枠だけを押して最後まで進める) は tests/practice-e2e.mjs (Chrome が要る)
// ============================================================================
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

// js/ は package.json を持たない (ブラウザ用)。ESM として読むために、型つきの一時フォルダへ写してから import する
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pad-practice-'));
fs.mkdirSync(path.join(TMP, 'js/practice'), { recursive: true });
fs.writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');
for (const f of ['js/supabase-client.js', 'js/practice/session.js', 'js/practice/server.js', 'js/practice/seed.js']) {
    fs.copyFileSync(path.join(ROOT, f), path.join(TMP, f));
}
const imp = (f) => import(pathToFileURL(path.join(TMP, f)).href);
const { createPracticeClient, SCHEMA, BUILDER_METHODS } = await imp('js/practice/server.js');
const { buildSeed, IDS, ME_NAME, OPS_NAME, NOT_SUBMITTED, FALLBACK_CHARACTERS } = await imp('js/practice/seed.js');

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const clean = (v) => { const s = JSON.stringify(v); assert.ok(!/undefined|NaN/.test(s), `undefined / NaN が混ざっている: ${s.slice(0, 200)}`); return v; };

// ---- 小さな盤面 ----
const T0 = 1790000000000;   // 練習の時計 (固定)
const mini = () => createPracticeClient({
    now: () => T0,
    tables: {
        seasons: [{ id: 1, month_key: '2026-10', hard_date: '2026-10-03', is_active: true }],
        players: [{ id: 10, name: 'あ' }, { id: 11, name: 'い' }, { id: 12, name: 'う', archived: true }],
        bosses: [1, 2, 3, 4, 5].map(n => ({ season_id: 1, boss_number: n, boss_code: 'B' + n, attribute: 'fire', weakness: 'water', tier: 'lord', total_hp_raw: 100e9, remaining_hp_raw: 100e9 })),
    },
});
const resvRow = (o = {}) => ({ season_id: 1, player_id: 10, boss_number: 1, loadout_slot: 1, time_mode: 'fixed', time_slot: 'h21', requested_by: 'あ', ...o });

// ============================== 1. 問い合わせの口 ==============================
test('select: 絞り込み・並び・件数・1件取り (本番の PostgREST と同じ答え)', async () => {
    const sb = mini();
    let r = await sb.from('players').select('id, name').eq('archived', false).order('id', { ascending: false });
    assert.deepEqual(r.data, [{ id: 11, name: 'い' }, { id: 10, name: 'あ' }]);
    assert.equal(r.error, null);
    r = await sb.from('players').select('*').eq('id', '10').single();          // 数字の文字列でも一致する
    assert.equal(r.data.name, 'あ');
    assert.equal(r.data.finish_alert, true, '既定値が入っていない');
    r = await sb.from('players').select('id').eq('id', 999).maybeSingle();
    assert.deepEqual([r.data, r.error], [null, null], 'maybeSingle は 0 件でエラーにしない');
    r = await sb.from('players').select('id').eq('id', 999).single();
    assert.equal(r.error.code, 'PGRST116', 'single は 0 件でエラー');
    r = await sb.from('players').select('id').single();
    assert.equal(r.error.code, 'PGRST116', 'single は 複数件でエラー');
    r = await sb.from('bosses').select('id', { count: 'exact', head: true }).eq('season_id', 1);
    assert.deepEqual([r.data, r.count], [null, 5], 'head:true は件数だけ');
    r = await sb.from('bosses').select('boss_number').order('boss_number').range(1, 2);
    assert.deepEqual(r.data.map(x => x.boss_number), [2, 3]);
    r = await sb.from('bosses').select('boss_number').order('boss_number', { ascending: false }).limit(2);
    assert.deepEqual(r.data.map(x => x.boss_number), [5, 4]);
    r = await sb.from('bosses').select('boss_number').in('boss_number', [2, '4', 9]).gt('boss_number', 2).lte('boss_number', 4);
    assert.deepEqual(r.data.map(x => x.boss_number), [4]);
    r = await sb.from('players').select('id').neq('name', 'あ').lt('id', 12).gte('id', 11);
    assert.deepEqual(r.data, [{ id: 11 }]);
    r = await sb.from('players').select('id').or('archived.is.null,archived.eq.true');
    assert.deepEqual(r.data, [{ id: 12 }]);
    r = await sb.from('players').select('id').is('notes', null).eq('id', 10);
    assert.equal(r.data.length, 1);
    r = await sb.from('players').select('id').eq('notes', null);
    assert.equal(r.data.length, 0, 'eq(列, null) は SQL と同じく何にも一致しない');
});
test('select: 埋め込み players(name)・無い列は null・返した行を書き換えても DB は変わらない', async () => {
    const sb = mini();
    await sb.from('attacks').insert({ season_id: 1, player_id: 11, attack_date: '2026-10-03', attack_number: 1, damage_raw: 5 });
    let r = await sb.from('attacks').select('attack_number, nope, players(name)');
    assert.deepEqual(r.data, [{ attack_number: 1, nope: null, players: { name: 'い' } }]);
    r = await sb.from('players').select('strong_attributes').eq('id', 10).single();
    r.data.strong_attributes.push('fire');
    const again = await sb.from('players').select('strong_attributes').eq('id', 10).single();
    assert.deepEqual(again.data.strong_attributes, [], '返した配列が DB の中身とつながっている');
    const all = await sb.from('players').select('*').eq('id', 10).single();          // 列を選ばない (*) ときも同じ
    all.data.strong_attributes.push('water');
    assert.deepEqual((await sb.from('players').select('*').eq('id', 10).single()).data.strong_attributes, [], 'select(*) で返した配列が DB の中身とつながっている');
    r = await sb.from('nikke_characters').insert({ canonical_name: 'X', icon_paths: ['a.webp', 'b.webp'] });
    r = await sb.from('nikke_characters').select('canonical_name').contains('icon_paths', ['b.webp']);
    assert.equal(r.data.length, 1);
    r = await sb.from('attacks').select('id, seasons(month_key), bosses(name)');
    assert.equal(r.error.code, 'PGRST200', '知らない埋め込みを黙って通している');
});
test('書き込み: 連番・既定値・必須の列・一意制約・upsert・絞り込みの無い更新/削除は拒否', async () => {
    const sb = mini();
    let r = await sb.from('players').insert({ name: 'え' }).select().single();
    assert.equal(r.data.id, 13, '連番が種データの続きになっていない');
    assert.equal(r.data.created_at, new Date(T0).toISOString(), '時刻が練習の時計でない');
    r = await sb.from('players').insert({ name: 'あ' });
    assert.equal(r.error.code, '23505', '名前の重複を通している');
    r = await sb.from('players').insert({ notes: 'x' });
    assert.equal(r.error.code, '23502', '必須の列 (name) が無いのに通している');
    r = await sb.from('players').insert([{ name: 'お' }, { name: 'お' }]);
    assert.equal(r.error.code, '23505');
    assert.equal((await sb.from('players').select('id').eq('name', 'お')).data.length, 0, '失敗した 1 文の途中までが残っている (巻き戻していない)');
    // upsert: 主キーで / onConflict で
    r = await sb.from('player_sync_levels').upsert({ season_id: 1, player_id: 10, sync_level: 600 });
    r = await sb.from('player_sync_levels').upsert({ season_id: 1, player_id: 10, sync_level: 610 }).select().single();
    assert.equal(r.data.sync_level, 610);
    assert.equal((await sb.from('player_sync_levels').select('*')).data.length, 1, 'upsert が 2 行にしている');
    await sb.from('push_subscriptions').upsert({ player_id: 10, endpoint: 'e1', p256dh: 'a', auth: 'a' }, { onConflict: 'endpoint' });
    await sb.from('push_subscriptions').upsert({ player_id: 11, endpoint: 'e1', p256dh: 'b', auth: 'b' }, { onConflict: 'endpoint' });
    r = await sb.from('push_subscriptions').select('player_id, p256dh');
    assert.deepEqual(r.data, [{ player_id: 11, p256dh: 'b' }]);
    // update / delete
    r = await sb.from('players').update({ notes: 'memo' }).eq('id', 10).select('notes, updated_at').single();
    assert.equal(r.data.notes, 'memo');
    r = await sb.from('players').update({ notes: 'all' });
    assert.equal(r.error.code, '21000', '絞り込みの無い update を通している');
    r = await sb.from('players').delete();
    assert.equal(r.error.code, '21000', '絞り込みの無い delete を通している');
    r = await sb.from('players').update({ name: 'い' }).eq('id', 10);
    assert.equal(r.error.code, '23505', '更新での重複を通している');
    // 親を消したら子も消える (ON DELETE CASCADE)
    await sb.from('attacks').insert({ season_id: 1, player_id: 11, attack_date: '2026-10-03', attack_number: 1 });
    await sb.from('players').delete().eq('id', 11);
    assert.equal((await sb.from('attacks').select('id')).data.length, 0, 'プレイヤーを消しても凸が残っている');
    // 知らない表 / 知らない RPC は本番と同じコードで返す (クライアントの「未適用」判定が読む)
    assert.equal((await sb.from('no_such_table').select('*')).error.code, 'PGRST205');
    assert.equal((await sb.rpc('no_such_fn', {})).error.code, 'PGRST202');
});

// ============================== 2. 予約のトリガーと RPC ==============================
test('予約: 残凸の枠 (生きている予約 + 実凸 ≤ 3) を超えたら断る (39 capacity)', async () => {
    const sb = mini();
    for (const b of [1, 2, 3]) assert.equal((await sb.from('plan_reservations').insert(resvRow({ boss_number: b }))).error, null);
    let r = await sb.from('plan_reservations').insert(resvRow({ boss_number: 4 }));
    assert.equal(r.error.code, '23514');
    assert.match(r.error.message, /残凸を超える予約はできません \(生きている予約 3 件 \+ 実凸 0 件\)/);
    // 実凸も数える
    const sb2 = mini();
    await sb2.from('attacks').insert({ season_id: 1, player_id: 10, attack_date: '2026-10-03', attack_number: 1 });
    await sb2.from('attacks').insert({ season_id: 1, player_id: 10, attack_date: '2026-10-03', attack_number: 2 });
    assert.equal((await sb2.from('plan_reservations').insert(resvRow({ boss_number: 1 }))).error, null);
    r = await sb2.from('plan_reservations').insert(resvRow({ boss_number: 2 }));
    assert.match(r.error.message, /生きている予約 1 件 \+ 実凸 2 件/);
    // 同じカード (同じ人・ボス・編成枠) に生きている予約は 1 つ
    const sb3 = mini();
    await sb3.from('plan_reservations').insert(resvRow());
    assert.equal((await sb3.from('plan_reservations').insert(resvRow({ time_slot: 'h22' }))).error.code, '23505');
    // 時刻の形
    assert.equal((await sb3.from('plan_reservations').insert(resvRow({ boss_number: 2, time_slot: '21時' }))).error.code, '23514');
    assert.equal((await sb3.from('plan_reservations').insert(resvRow({ boss_number: 2, time_mode: 'flex', time_slot: null }))).error, null);
});
test('予約: 状態は RPC 経由でしか変えられない / 遷移表は 47 と同じ / 承認後は中身を変えられない', async () => {
    const sb = mini();
    const id = (await sb.from('plan_reservations').insert(resvRow()).select('id').single()).data.id;
    let r = await sb.from('plan_reservations').update({ status: 'approved' }).eq('id', id);
    assert.match(r.error.message, /reservation_set_status\(\) 経由で変更してください/);
    r = await sb.rpc('reservation_set_status', { p_id: id, p_to: 'approved' });
    assert.match(r.error.message, /p_expect_from\) は必須/);
    r = await sb.rpc('reservation_set_status', { p_id: id, p_to: 'approved', p_expect_from: 'approved' });
    assert.equal(r.error.code, '40001', '期待と違う状態からの遷移を通している');
    r = await sb.rpc('reservation_set_status', { p_id: id, p_to: 'fulfilled', p_expect_from: 'requested' });
    assert.match(r.error.message, /許可されていない状態遷移です \(requested → fulfilled\)/);
    r = await sb.rpc('reservation_set_status', { p_id: 999, p_to: 'approved', p_expect_from: 'requested' });
    assert.equal(r.error.code, 'P0002');
    r = await sb.rpc('reservation_set_status', { p_id: id, p_to: 'approved', p_expect_from: 'requested', p_actor: '運営', p_expected_b: 30.5, p_characters: ['a', 'b'] });
    assert.equal(r.error, null);
    assert.deepEqual([r.data.status, r.data.approved_by, r.data.expected_damage_b, r.data.characters_snapshot], ['approved', '運営', 30.5, ['a', 'b']]);
    assert.equal(r.data.approved_at, new Date(T0).toISOString());
    // 履歴: 作成 + 承認
    const ev = (await sb.from('plan_reservation_events').select('from_status, to_status, actor_name, reason').order('id')).data;
    assert.deepEqual(ev, [{ from_status: null, to_status: 'requested', actor_name: 'あ', reason: 'created' }, { from_status: 'requested', to_status: 'approved', actor_name: '運営', reason: null }]);
    assert.equal((await sb.from('plan_reservation_events').update({ reason: 'x' }).eq('reservation_id', id)).error.code, '23514', '履歴を書き換えられる');
    assert.equal((await sb.from('plan_reservation_events').delete().eq('reservation_id', id)).error.code, '23514', '履歴を消せる');
    // 承認後は 誰が・ボス・時刻・編成 を変えられない
    r = await sb.from('plan_reservations').update({ time_slot: 'h22' }).eq('id', id);
    assert.match(r.error.message, /承認済みの予約の内容/);
    assert.equal((await sb.from('plan_reservations').update({ asked_at: new Date(T0).toISOString() }).eq('id', id)).error, null, '約束に関係ない列まで止めている');
    // 全ての組み合わせを 47 の表と突き合わせる
    const ALLOW = { requested: ['approved', 'rejected', 'cancel_requested'], approved: ['cancel_requested', 'fulfilled', 'released'], cancel_requested: ['released', 'approved'], pinned: ['approved', 'released'] };
    const ALL = ['requested', 'approved', 'cancel_requested', 'fulfilled', 'released', 'rejected', 'pinned'];
    for (const from of ALL) for (const to of ALL) {
        const s = createPracticeClient({ now: () => T0, tables: { seasons: [{ id: 1, month_key: 'm', hard_date: '2026-10-03' }], players: [{ id: 10, name: 'あ' }],
            plan_reservations: [resvRow({ id: 1, status: from, approved_at: from === 'cancel_requested' ? null : undefined })] } });
        const res = await s.rpc('reservation_set_status', { p_id: 1, p_to: to, p_expect_from: from, p_actor: 'x' });
        assert.equal(!res.error, (ALLOW[from] || []).includes(to), `${from} → ${to} の扱いが 47 と違う`);
    }
});
test('📌 運営の仮置き: 約束 + 固定 + 実凸 ≤ 3 (47 pin_check) / 承認の瞬間に同じカードの 📌 を外す', async () => {
    const sb = mini();
    const pin = (b, extra = {}) => sb.from('plan_reservations').insert(resvRow({ boss_number: b, status: 'pinned', pinned_by: '運営', ...extra })).select('id').single();
    for (const b of [1, 2, 3]) assert.equal((await pin(b)).error, null);
    let r = await pin(4);
    assert.match(r.error.message, /運営の固定が残凸を超えます \(約束・固定 3 件 \+ 実凸 0 件\)/);
    // 同じカードに 📌 は 1 つ (枠に余裕がある盤面で見る — 枠が埋まっていると pin_check が先に断る。本番もトリガーが一意索引より先)
    const sbDup = mini();
    await sbDup.from('plan_reservations').insert(resvRow({ status: 'pinned', pinned_by: '運営' }));
    assert.equal((await sbDup.from('plan_reservations').insert(resvRow({ status: 'pinned', pinned_by: '運営', time_slot: 'h22' }))).error.code, '23505', '同じカードに 📌 を 2 つ置ける');
    // 固定は動かせる (約束ではない)
    assert.equal((await sb.from('plan_reservations').update({ time_slot: 'h23' }).eq('boss_number', 1)).error, null);
    // 本人の申請を承認 → 同じカードの 📌 は同じ処理の中で外れる (約束 1 + 📌 3 を 4 件と数えない)
    const req = (await sb.from('plan_reservations').insert(resvRow({ boss_number: 1 })).select('id').single()).data.id;
    r = await sb.rpc('reservation_set_status', { p_id: req, p_to: 'approved', p_expect_from: 'requested', p_actor: '運営' });
    assert.equal(r.error, null, `同じカードの 📌 を数えて承認を断っている: ${r.error?.message}`);
    const rows = (await sb.from('plan_reservations').select('boss_number, status, release_reason').order('id')).data;
    assert.deepEqual(rows.filter(x => x.boss_number === 1).map(x => [x.status, x.release_reason]), [['released', 'superseded'], ['approved', null]]);
    // 別のカードの 📌 が埋まっていれば、承認は断る
    const req4 = (await sb.from('plan_reservations').insert(resvRow({ boss_number: 4 })).select('id').single()).data.id;
    r = await sb.rpc('reservation_set_status', { p_id: req4, p_to: 'approved', p_expect_from: 'requested', p_actor: '運営' });
    assert.match(r.error.message, /約束が残凸を超えます/);
    assert.equal((await sb.from('plan_reservations').select('status').eq('id', req4).single()).data.status, 'requested', '断った承認の途中までが残っている');
});
test('凸報告 (report_attack): 採番・残HP・予約の消し込み・3凸済み・予約とのずれ (40 の写し)', async () => {
    const sb = mini();
    const args = (o = {}) => ({ p_season_id: 1, p_player_id: 10, p_attack_date: '2026-10-03', p_boss_number: 1, p_boss_code: 'B1', p_damage_raw: 30e9, p_level: 1, p_characters: ['a', 'b'], ...o });
    const rid = (await sb.from('plan_reservations').insert(resvRow({ characters_snapshot: ['b', 'a'] })).select('id').single()).data.id;
    let r = await sb.rpc('report_attack', args({ p_reservation_id: rid }));
    assert.match(r.error.message, /固定されている予約ではありません \(いま requested\)/);
    await sb.rpc('reservation_set_status', { p_id: rid, p_to: 'approved', p_expect_from: 'requested', p_actor: '運営' });
    r = await sb.rpc('report_attack', args({ p_reservation_id: rid, p_boss_number: 2 }));
    assert.match(r.error.message, /予約のボス \(B1\) と凸のボス \(B2\) が違います/);
    r = await sb.rpc('report_attack', args({ p_reservation_id: rid, p_actor: 'あ' }));
    clean(r.data);
    assert.deepEqual([r.data.attack_number, r.data.hp_after, r.data.reservation_id, r.data.over_capacity], [1, 70e9, rid, 0]);
    assert.equal(r.data.mismatch, 'レベルが違う (予約 Lv / 実際 Lv1)'.replace('Lv /', 'Lv /'), 'レベル無しの予約は「レベルが違う」と記録される (本番の IS DISTINCT FROM と同じ)');
    const res = (await sb.from('plan_reservations').select('status, release_reason').eq('id', rid).single()).data;
    assert.deepEqual(res, { status: 'fulfilled', release_reason: 'fulfilled' });
    assert.equal((await sb.from('attacks').select('reservation_id').single()).data.reservation_id, rid);
    // 残HP は 0 で止まる / 減らさない指定
    r = await sb.rpc('report_attack', args({ p_damage_raw: 999e9 }));
    assert.deepEqual([r.data.attack_number, r.data.hp_after], [2, 0]);
    r = await sb.rpc('report_attack', args({ p_boss_number: 2, p_boss_code: 'B2', p_skip_hp_decrement: true }));
    assert.deepEqual([r.data.attack_number, r.data.hp_after], [3, null]);
    assert.equal((await sb.from('bosses').select('remaining_hp_raw').eq('boss_number', 2).single()).data.remaining_hp_raw, 100e9);
    r = await sb.rpc('report_attack', args());
    assert.match(r.error.message, /既に3凸済みです/);
    assert.equal((await sb.from('attacks').select('id')).data.length, 3, '断った凸が入っている');
    // 予約を押さえたまま別の凸をしたら、守れなくなる予約を返す (新しいものから)
    const sb2 = mini();
    for (const b of [1, 2, 3]) await sb2.from('plan_reservations').insert(resvRow({ boss_number: b }));
    r = await sb2.rpc('report_attack', args({ p_boss_number: 4, p_boss_code: 'B4' }));
    assert.deepEqual([r.data.over_capacity, r.data.reservations_at_risk], [1, [3]]);
    // 編成が違えば記録に残る
    const sb3 = mini();
    const id3 = (await sb3.from('plan_reservations').insert(resvRow({ raid_level: 1, characters_snapshot: ['x', 'y'] })).select('id').single()).data.id;
    await sb3.rpc('reservation_set_status', { p_id: id3, p_to: 'approved', p_expect_from: 'requested' });
    r = await sb3.rpc('report_attack', args({ p_reservation_id: id3 }));
    assert.equal(r.data.mismatch, '編成が違う');
    assert.equal((await sb3.from('plan_reservation_events').select('reason').eq('to_status', 'fulfilled').single()).data.reason, '凸報告により実行済み (編成が違う)');
});
test('✓ 凸しました (mark_attack_done): ダメージ 0・HP は動かさない・予定のダメージと鍵を控える・二重押しは 1 行・3 凸済み・📌 は外し約束は実行済み (56 の写し)', async () => {
    const sb = mini();
    const args = (o = {}) => ({ p_season_id: 1, p_player_id: 10, p_attack_date: '2026-10-03', p_boss_number: 1, p_boss_code: 'B1', p_level: 1, p_characters: ['a', 'b'],
        p_planned_damage_raw: 30e9, p_plan_key: '5-8|L1|B1|10|S1', p_source: 'tap', ...o });
    const hp0 = (await sb.from('bosses').select('remaining_hp_raw').eq('boss_number', 1).single()).data.remaining_hp_raw;
    let r = await sb.rpc('mark_attack_done', args());
    clean(r.data);
    assert.deepEqual([r.data.attack_number, r.data.already, r.data.reservation], [1, false, null]);
    const row = (await sb.from('attacks').select('damage_raw, planned_damage_raw, plan_key, source, characters').single()).data;
    assert.deepEqual(row, { damage_raw: 0, planned_damage_raw: 30e9, plan_key: '5-8|L1|B1|10|S1', source: 'tap', characters: ['a', 'b'] });
    assert.equal((await sb.from('bosses').select('remaining_hp_raw').eq('boss_number', 1).single()).data.remaining_hp_raw, hp0, 'HP を動かした');
    r = await sb.rpc('mark_attack_done', args());
    assert.deepEqual([r.data.attack_number, r.data.already], [1, true], '二重押しで 2 行目を作った');
    assert.match((await sb.rpc('mark_attack_done', args({ p_plan_key: '' }))).error.message, /どの凸の ✓ か分かりません/);
    assert.match((await sb.rpc('mark_attack_done', args({ p_source: 'x', p_plan_key: 'k' }))).error.message, /✓ の種類が不正です/);
    assert.match((await sb.rpc('mark_attack_done', args({ p_source: null, p_plan_key: 'k' }))).error.message, /✓ の種類が不正です/, '明示の null を tap にした (SQL の DEFAULT は省いたときだけ)');
    // 📌 は外す / 約束は実行済み / 合わない駒には触らない
    const pin = (await sb.from('plan_reservations').insert(resvRow({ boss_number: 2, status: 'pinned', pinned_by: '運営' })).select('id').single()).data.id;
    r = await sb.rpc('mark_attack_done', args({ p_boss_number: 2, p_boss_code: 'B2', p_plan_key: 'k2', p_reservation_id: pin, p_source: 'ops_tap' }));
    assert.equal(r.data.reservation, 'released');
    assert.equal((await sb.from('plan_reservations').select('status').eq('id', pin).single()).data.status, 'released');
    assert.equal((await sb.from('attacks').select('source, reservation_id').eq('plan_key', 'k2').single()).data.source, 'ops_tap');
    const other = (await sb.from('plan_reservations').insert(resvRow({ boss_number: 4 })).select('id').single()).data.id;
    r = await sb.rpc('mark_attack_done', args({ p_boss_number: 3, p_boss_code: 'B3', p_plan_key: 'k3', p_reservation_id: other }));
    assert.equal(r.data.reservation, null, 'ボスの違う駒に触った');
    assert.equal(r.data.attack_number, 3);
    assert.match((await sb.rpc('mark_attack_done', args({ p_plan_key: 'k4' }))).error.message, /既に3凸済みです/);
    // 凸は拒まず、生きている予約 + 済んだ凸 + この凸 が 3 を超えるぶんの予約を返す (report_attack と同じ・S4 Codex 監査 C)
    const sb2 = mini();
    const r1 = (await sb2.from('plan_reservations').insert(resvRow({ boss_number: 4 })).select('id').single()).data.id;
    const r2 = (await sb2.from('plan_reservations').insert(resvRow({ boss_number: 5 })).select('id').single()).data.id;
    assert.deepEqual((await sb2.rpc('mark_attack_done', args({ p_plan_key: 'a1' }))).data.reservations_at_risk, [], '1 凸目で予約を危ないとした');
    const over = (await sb2.rpc('mark_attack_done', args({ p_plan_key: 'a2', p_boss_number: 2, p_boss_code: 'B2' }))).data;
    assert.deepEqual([over.over_capacity, over.reservations_at_risk.length], [1, 1], '予約 2 + 済み 1 + この凸 = 4 なのに守れなくなる予約を返さない');
    assert.ok([r1, r2].includes(over.reservations_at_risk[0]));
    assert.deepEqual((await sb2.rpc('mark_attack_done', args({ p_plan_key: 'a3', p_boss_number: 4, p_boss_code: 'B4', p_reservation_id: r1 }))).data.reservations_at_risk.length, 1, 'その凸の予約を数えている');
});
test('✓ の確かめ (mark_attack_done / undo_attack_done・61 の写し): 使ったキャラと実際のダメージ / sub は soft (HP の鮮度は 🎯 のまま) / 0 になるなら動かさない / kill は 0 / レベル違いは動かさない / 取り消しで戻す・🎯 のあとは戻さない', async () => {
    const sb = mini();
    const OLD = '2026-09-01T00:00:00.000Z';   // 🎯 で合わせた時刻 (T0 より前)
    for (const n of [1, 2, 3, 4]) await sb.from('bosses').update({ updated_at: OLD }).eq('boss_number', n);
    const args = (o = {}) => ({ p_season_id: 1, p_player_id: 10, p_attack_date: '2026-10-03', p_boss_number: 1, p_boss_code: 'B1', p_level: 1, p_characters: ['a', 'b', 'c', 'd', 'e'],
        p_planned_damage_raw: 30e9, p_plan_key: 'k1', p_source: 'ops_tap', ...o });
    const boss = async (n) => (await sb.from('bosses').select('remaining_hp_raw, updated_at').eq('boss_number', n).single()).data;
    // 名前の編集では HP の鮮度 (updated_at) を進めない (61 の UPDATE OF remaining_hp_raw, total_hp_raw・Codex 監査 2026-12-07)
    await sb.from('bosses').update({ name: '名前だけ直す' }).eq('boss_number', 4);
    assert.equal((await boss(4)).updated_at, OLD, '名前の編集で HP の鮮度を進めた (✓ の HP が既定 OFF になる)');
    // HP の列と updated_at を一緒に書いても、トリガが上書きする (SQL の BEFORE UPDATE OF と同じ・Codex 再監査 2026-12-07)
    await sb.from('bosses').update({ remaining_hp_raw: 100e9, updated_at: '2000-01-01T00:00:00.000Z' }).eq('boss_number', 4);
    const b4 = await boss(4);
    assert.ok(b4.updated_at !== '2000-01-01T00:00:00.000Z' && b4.updated_at !== OLD, 'HP の更新で書いた updated_at がそのまま残った (SQL はトリガがいまの時刻にする)');
    await sb.from('bosses').update({ updated_at: OLD }).eq('boss_number', 4);   // 元に戻す (updated_at だけの更新は書いた値のまま)
    assert.equal((await boss(4)).updated_at, OLD);
    // 変更あり: 使ったキャラ・実際のダメージ 25B・HP を 25B 減らす (soft = updated_at は 🎯 のまま)
    let r = await sb.rpc('mark_attack_done', args({ p_characters: ['a', 'b', 'c', 'd', 'x'], p_damage_raw: 25e9, p_hp_mode: 'sub', p_hp_raw: 25e9 }));
    assert.deepEqual(clean(r.data).hp, { mode: 'sub', applied: 25e9, after: 75e9, note: null });
    assert.deepEqual(await boss(1), { remaining_hp_raw: 75e9, updated_at: OLD }, '✓ の見込みで HP の鮮度 (updated_at) を進めた');
    const row1 = (await sb.from('attacks').select('id, characters, damage_raw, planned_damage_raw, hp_applied_raw').eq('plan_key', 'k1').single()).data;
    assert.deepEqual([row1.characters, row1.damage_raw, row1.planned_damage_raw, row1.hp_applied_raw], [['a', 'b', 'c', 'd', 'x'], 25e9, 30e9, 25e9]);
    // 二重押し: HP をもう一度減らさない
    r = await sb.rpc('mark_attack_done', args({ p_hp_mode: 'sub', p_hp_raw: 25e9 }));
    assert.deepEqual([r.data.already, r.data.hp.note, (await boss(1)).remaining_hp_raw], [true, 'already', 75e9], '二重押しで HP を 2 回減らした');
    // 0 になる見込み → 動かさない (撃破は 'kill' で明示する)
    r = await sb.rpc('mark_attack_done', args({ p_plan_key: 'k2', p_boss_number: 2, p_boss_code: 'B2', p_hp_mode: 'sub', p_hp_raw: 100e9 }));
    assert.deepEqual([r.data.hp.mode, r.data.hp.note, (await boss(2)).remaining_hp_raw], [null, 'would_kill', 100e9], '見込みのダメージで 0 にした (倒していないのに撃破の通知が飛ぶ)');
    assert.equal((await sb.from('attacks').select('hp_applied_raw').eq('plan_key', 'k2').single()).data.hp_applied_raw, null);
    // 撃破した → 0 (updated_at も進む = 事実)
    r = await sb.rpc('mark_attack_done', args({ p_plan_key: 'k3', p_boss_number: 3, p_boss_code: 'B3', p_hp_mode: 'kill' }));
    assert.deepEqual([r.data.hp.mode, r.data.hp.applied, r.data.hp.after], ['kill', 100e9, 0]);
    const b3 = await boss(3);
    assert.ok(b3.remaining_hp_raw === 0 && b3.updated_at !== OLD, '撃破で HP の更新時刻を進めていない');
    assert.match((await sb.rpc('mark_attack_done', args({ p_player_id: 11, p_plan_key: 'k9', p_hp_mode: 'x' }))).error.message, /HP の動かし方が不正です/);
    // レベル違い (いまの盤は Lv1) → 動かさない
    r = await sb.rpc('mark_attack_done', args({ p_player_id: 11, p_plan_key: 'k5', p_boss_number: 4, p_boss_code: 'B4', p_level: 2, p_hp_mode: 'sub', p_hp_raw: 10e9 }));
    assert.deepEqual([r.data.hp.note, (await boss(4)).remaining_hp_raw], ['level', 100e9], '別のレベルの凸でいまのボスの HP を減らした');
    // 取り消し: 減らした HP を戻す (soft)・行を消す
    r = await sb.rpc('undo_attack_done', { p_attack_id: row1.id, p_actor: '運営' });
    assert.deepEqual(clean(r.data), { deleted: true, restored: 25e9, after: 100e9, note: null });
    assert.deepEqual(await boss(1), { remaining_hp_raw: 100e9, updated_at: OLD }, '取り消しで HP を戻していない / 鮮度を進めた');
    assert.equal((await sb.from('attacks').select('id').eq('plan_key', 'k1')).data.length, 0);
    // ✓ のあとに 🎯 で合わせた → 戻さない (合わせた値が正しい)
    r = await sb.rpc('mark_attack_done', args({ p_player_id: 11, p_plan_key: 'k6', p_boss_number: 4, p_boss_code: 'B4', p_hp_mode: 'sub', p_hp_raw: 10e9 }));
    const id6 = r.data.id;
    await sb.from('attacks').update({ reported_at: '2026-09-10T00:00:00.000Z' }).eq('id', id6);
    await sb.from('bosses').update({ remaining_hp_raw: 50e9 }).eq('boss_number', 4);   // 🎯 (updated_at が進む)
    r = await sb.rpc('undo_attack_done', { p_attack_id: id6 });
    assert.deepEqual([r.data.note, r.data.restored, (await boss(4)).remaining_hp_raw], ['hp_newer', 0, 50e9], '🎯 で合わせたあとの取り消しで HP を戻した');
    assert.equal((await sb.from('attacks').select('id').eq('id', id6)).data.length, 0, '🎯 のあとでも ✓ の行は消す');
    // 数字で報告した凸は取り消さない / もう無い行は gone
    const rep = (await sb.rpc('report_attack', { p_season_id: 1, p_player_id: 11, p_attack_date: '2026-10-03', p_boss_number: 5, p_boss_code: 'B5', p_damage_raw: 1e9, p_level: 1, p_characters: [] })).data;
    assert.match((await sb.rpc('undo_attack_done', { p_attack_id: rep.id })).error.message, /この凸は ✓ の記録ではありません/);
    assert.equal((await sb.rpc('undo_attack_done', { p_attack_id: 99999 })).data.note, 'gone');
});
test('✅ 決定の配信 (publish_decided_plan): 押したときの最新の決定がまだ最新のときだけ入る / 決定のあるシーズンに従来の配信は入らない (56 の写し・S4 Codex 監査 A・B)', async () => {
    const sb = mini();
    const dec = (k) => ({ levels: [], decided: { blocks: [{ key: k }] } });
    const legacy = await sb.from('published_plans').insert({ season_id: 1, plan: { levels: [] } }).select('id').single();
    assert.ok(legacy.data && legacy.data.id, '決定の前の従来の配信が入らない');
    const d1 = await sb.rpc('publish_decided_plan', { p_season_id: 1, p_plan: dec('5-8'), p_published_by: 10, p_published_by_name: 'あ', p_plan_schema: 4, p_expected_decision_id: null });
    assert.ok(d1.data && d1.data.id, '最初の決定が入らない');
    const stale = await sb.rpc('publish_decided_plan', { p_season_id: 1, p_plan: dec('9-12'), p_published_by: 11, p_published_by_name: 'い', p_plan_schema: 4, p_expected_decision_id: null });
    assert.match(stale.error.message, /別の運営が先に決定しました/, '同じ前提の 2 つ目の決定が入った');
    const d2 = await sb.rpc('publish_decided_plan', { p_season_id: 1, p_plan: dec('9-12'), p_published_by: 11, p_published_by_name: 'い', p_plan_schema: 4, p_expected_decision_id: d1.data.id });
    assert.ok(d2.data && d2.data.id > d1.data.id);
    assert.match((await sb.rpc('publish_decided_plan', { p_season_id: 1, p_plan: { levels: [], decided: { blocks: [] } }, p_expected_decision_id: d2.data.id })).error.message, /決定の中身がありません/);
    const leg2 = await sb.from('published_plans').insert({ season_id: 1, plan: { levels: [] } }).select('id').single();
    assert.match(String(leg2.error && leg2.error.message), /このシーズンは「決定」で配信しています/, '決定のあとに従来の配信が入った');
    // 形の崩れた決定は素の insert でも入らない (画面は決定と読まずサーバは数える → 以後の決定が止まり続ける)
    for (const bad of [{ decided: { blocks: [] } }, { decided: null }, { decided: { blocks: [{ key: 5 }] } }, { decided: { blocks: [{ key: '5-8' }] }, levels: {} }, { decided: { blocks: [[]] } }]) {
        const r = await sb.from('published_plans').insert({ season_id: 2, plan: bad }).select('id').single();
        assert.match(String(r.error && r.error.message), /決定の中身がありません/, `形の崩れた決定が入った: ${JSON.stringify(bad)}`);
        // 形は前提の照合より先に見る (食い違う前提でも「中身がありません」— トリガーの検査とは別に RPC の入口で止まる)
        assert.match((await sb.rpc('publish_decided_plan', { p_season_id: 2, p_plan: bad, p_expected_decision_id: 999 })).error.message, /決定の中身がありません/);
    }
    // jsonb の ? は配列の文字列の要素も見る: ["decided"] は「決定の鍵あり」→ 形が崩れているので入らない (偽サーバも同じ: Codex 再監査 E)
    assert.match(String((await sb.from('published_plans').insert({ season_id: 2, plan: ['decided'] }).select('id').single()).error?.message), /決定の中身がありません/);
    // 形の正しい決定でも、素の insert では入らない (前提の照合とロックを迂回させない: Codex 再監査 B)
    const raw = await sb.from('published_plans').insert({ season_id: 2, plan: dec('5-8') }).select('id').single();
    assert.match(String(raw.error && raw.error.message), /決定は publish_decided_plan で配信してください/, '決定の行が素の insert で入った');
    // 「後」は id で見る: 決定より id の小さい従来の行は通る / 大きい行は拒む
    const sb3 = mini();
    assert.ok((await sb3.from('published_plans').insert({ id: 100, season_id: 3, plan: { levels: [] } }).select('id').single()).data);
    const d3 = (await sb3.rpc('publish_decided_plan', { p_season_id: 3, p_plan: dec('5-8'), p_expected_decision_id: null })).data;
    assert.ok(d3 && d3.id > 100);
    assert.ok((await sb3.from('published_plans').insert({ id: 50, season_id: 3, plan: { levels: [] } }).select('id').single()).data, '決定より前 (id が小さい) の従来の行が入らない');
    assert.match(String((await sb3.from('published_plans').insert({ id: d3.id + 10, season_id: 3, plan: { levels: [] } }).select('id').single()).error?.message), /このシーズンは「決定」で配信しています/);
    // 鍵は文字列だけ (SQL の b ->> 'key' は ["5-8"] を '5-8' にしない)
    assert.match((await sb3.rpc('publish_decided_plan', { p_season_id: 3, p_plan: { levels: [], decided: { blocks: [{ key: ['5-8'] }] } }, p_expected_decision_id: d3.id })).error.message, /決定の中身がありません/);
    // 配信の中身 (plan・シーズン・id) は書き換えられない / 凍結と解除は通る (56 trg_published_plans_no_rewrite)
    for (const patch of [{ plan: { levels: [] } }, { plan: dec('9-12') }, { season_id: 4 }, { id: 999 }]) {
        const u = await sb3.from('published_plans').update(patch).eq('id', d3.id).select('id');
        assert.match(String(u.error && u.error.message), /配信の中身は書き換えられません/, `書き換えが通った: ${JSON.stringify(patch)}`);
    }
    assert.ok(!(await sb3.from('published_plans').update({ frozen_at: '2026-10-03T10:00:00Z', frozen_by: '運営' }).eq('id', d3.id).select('id')).error, '凍結が通らない');
    assert.ok(!(await sb3.from('published_plans').update({ frozen_at: null, frozen_by: null }).eq('id', d3.id).select('id')).error, '解除が通らない');
});
test('⏱ 再編成時間の保存 (ops_set_season_meta_key・59 の写し): 鍵は member_input と rebuild_minutes・0〜59 の整数か null・metadata が配列なら {} から・アクティブのときだけ', async () => {
    const sb = mini();
    let r = await sb.rpc('ops_set_season_meta_key', { p_season_id: 1, p_key: 'rebuild_minutes', p_value: 20 });
    assert.equal(r.error, null); assert.equal(r.data.rebuild_minutes, 20);
    for (const bad of [20.5, '20', -1, 60, true]) {
        r = await sb.rpc('ops_set_season_meta_key', { p_season_id: 1, p_key: 'rebuild_minutes', p_value: bad });
        assert.equal(r.error && r.error.message, 'rebuild_minutes は 0〜59 の整数か null です', `${String(bad)} を通した`);
    }
    r = await sb.rpc('ops_set_season_meta_key', { p_season_id: 1, p_key: 'member_input', p_value: 'full' });
    assert.deepEqual(r.data, { rebuild_minutes: 20, member_input: 'full' }, 'ほかの鍵を消した');
    r = await sb.rpc('ops_set_season_meta_key', { p_season_id: 1, p_key: 'rebuild_minutes', p_value: null });
    assert.deepEqual(r.data, { member_input: 'full' }, 'null で鍵を消していない');
    assert.equal((await sb.rpc('ops_set_season_meta_key', { p_season_id: 1, p_key: 'blocks', p_value: 1 })).error.message, 'この鍵は書けません: blocks');
    await sb.from('seasons').update({ metadata: [1, 2] }).eq('id', 1);
    r = await sb.rpc('ops_set_season_meta_key', { p_season_id: 1, p_key: 'rebuild_minutes', p_value: 15 });
    assert.deepEqual(r.data, { rebuild_minutes: 15 }, '配列の metadata を {} から作り直していない (SQL と違う)');
    assert.match((await sb.rpc('ops_set_season_meta_key', { p_season_id: 9, p_key: 'rebuild_minutes', p_value: 15 })).error.message, /アクティブではありません/);
});
test('通知 (send-push) は送ったことにして控える / 画像の読み取りと画像の保存は使えないと返す', async () => {
    const got = [];
    const sb = createPracticeClient({ now: () => T0, onPush: (x) => got.push(x), tables: { players: [{ id: 10, name: 'あ' }, { id: 11, name: 'い' }, { id: 12, name: 'う', archived: true }] } });
    let r = await sb.functions.invoke('send-push', { body: { title: 'T', body: 'B', playerIds: [11] } });
    assert.deepEqual(r, { data: { ok: true, sent: 1, target: 1, practice: true }, error: null });
    r = await sb.functions.invoke('send-push', { body: { title: '全員へ' } });
    assert.equal(r.data.target, 2, '全員あては書庫の人を除く');
    assert.deepEqual(got.map(x => [x.title, x.playerIds]), [['T', [11]], ['全員へ', null]]);
    assert.equal(sb.__db.outbox.length, 2);
    r = await sb.functions.invoke('dynamic-service', { body: {} });
    assert.ok(r.error && /練習モード/.test(r.error.message));
    assert.ok((await sb.storage.from('avatars').upload('a', 'b')).error);
});
test('途中経過: 書き込みのたびに知らせる / dump → restore で続きから (連番も)', async () => {
    let n = 0;
    const sb = createPracticeClient({ now: () => T0, onChange: () => n++, tables: { players: [{ id: 10, name: 'あ' }] } });
    await sb.from('players').insert({ name: 'い' });
    await sb.from('players').select('*');
    assert.equal(n, 1, '読むだけで「変わった」と知らせている / 書いても知らせていない');
    await sb.from('players').insert({ name: 'あ' });
    assert.equal(n, 1, '失敗した書き込みで知らせている');
    const sb2 = createPracticeClient({ now: () => T0 });
    assert.equal(sb2.__db.restore(sb.__db.dump()), true);
    assert.equal((await sb2.from('players').insert({ name: 'う' }).select('id').single()).data.id, 12);
    assert.equal(sb2.__db.restore('{"v":2}'), false, '形の違う控えを受け入れている');
    // ★ 送ったことにした通知 (outbox) も控えに入る (Codex指摘 2026-10-03): 「〜したことにする」が途中で失敗して戻したとき、送ったはずの通知だけ残らない
    await sb.functions.invoke('send-push', { body: { title: '控えの前' } });
    const snap = sb.__db.dump();
    await sb.functions.invoke('send-push', { body: { title: '控えのあと' } });
    assert.equal(sb.__db.outbox.length, 2);
    assert.equal(sb.__db.restore(snap), true);
    assert.deepEqual(sb.__db.outbox.map(x => x.title), ['控えの前'], '戻しても送ったはずの通知が残る');
    assert.equal(sb.__db.restore(JSON.stringify({ v: 1, T: {}, SEQ: {} })), true);
    assert.equal(sb.__db.outbox.length, 0, 'outbox の無い古い控えで空に戻らない');
});

// ============================== 3. 種データ ==============================
test('種データ: 架空の 31 人・何度作っても同じ・自分は灼熱だけ未提出・同じ人の編成はキャラが被らない', async () => {
    const a = buildSeed({ hardDate: '2026-10-03' }), b = buildSeed({ hardDate: '2026-10-03' });
    assert.deepEqual(a, b, '作るたびに違う盤面になる (乱数を使っている)');
    clean(a);
    assert.equal(a.players.length, 31);
    assert.deepEqual(a.players.slice(0, 2).map(p => [p.id, p.name]), [[IDS.me, ME_NAME], [IDS.ops, OPS_NAME]]);
    assert.equal(new Set(a.players.map(p => p.name)).size, 31, '名前が重なっている');
    assert.deepEqual(a.seasons[0], { id: IDS.season, month_key: '2026-10', hard_date: '2026-10-03', current_level: 1, is_active: true, is_test: false, metadata: {} });   // ③-d: 練習は模擬タブ・申請が出る設定
    const mine = a.player_damages.filter(d => d.player_id === IDS.me);
    assert.deepEqual(mine.map(d => d.attribute).sort(), ['electric', 'iron', 'water', 'wind'], '自分の模擬 (灼熱だけ未提出) が違う');
    assert.ok(!a.availability_confirmations.some(r => r.player_id === IDS.me), '自分の今期の確認が最初から済んでいる');
    assert.deepEqual(a.availability.filter(r => r.player_id === IDS.me).map(r => r.time_slot), ['h19', 'h20', 'h21', 'h22', 'h23']);
    // 模擬がまだの人 (運営編の催促の相手)
    const none = a.players.filter(p => p.id >= IDS.firstMember && !a.player_damages.some(d => d.player_id === p.id));
    assert.deepEqual(none.map(p => p.name), ['ミケ', 'ハチ', 'コトラ', 'シロ']);
    assert.equal(none.length, NOT_SUBMITTED);
    // 通知の購読は全員 (未提出の人が購読していないと、運営編の催促が押せない)
    assert.equal(a.push_subscriptions.length, 31, '通知を購読していない人がいる (運営編の催促の相手にならない)');
    assert.ok(none.every(p => a.push_subscriptions.some(s => s.player_id === p.id)), '模擬がまだの人が通知を購読していない');
    for (const p of a.players) {
        const teams = a.player_damages.filter(d => d.player_id === p.id);
        for (const t of teams) assert.equal(new Set(t.characters).size, 5, `${p.name} の ${t.attribute} が 5 人でない`);
        const all = teams.flatMap(t => t.characters);
        assert.equal(new Set(all).size, all.length, `${p.name} の編成どうしでキャラが被っている (3凸ぶん組めない)`);
    }
    // ボス: 弱点は js/supabase-client.js の表と同じ / HP はシーズン作成と同じ
    const client = rd('js/supabase-client.js');
    const attrOf = Function(`return ${client.match(/const SEASON_ATTR_FROM_CODE = (\{[^}]*\});/)[1]}`)();
    const weakOf = Function(`return ${client.match(/const SEASON_WEAKNESS_BY_ATTR = (\{[^}]*\});/)[1]}`)();
    const hp = Function(`return ${client.match(/const HARD_LV1_HP = (\{[^}]*\});/)[1]}`)();
    assert.equal(a.bosses.length, 5);
    for (const x of a.bosses) {
        assert.equal(x.attribute, attrOf[x.boss_code], `${x.boss_code} の属性が本番の表と違う`);
        assert.equal(x.weakness, weakOf[x.attribute], `${x.boss_code} の弱点が本番の表と違う`);
        assert.deepEqual([x.total_hp_raw, x.remaining_hp_raw], [hp[x.tier], hp[x.tier]]);
    }
    // そのまま偽のサーバに入る / 本物のキャラ表を渡せばそれを使う
    createPracticeClient({ tables: a });
    const real = FALLBACK_CHARACTERS.map((c, i) => ({ ...c, canonical_name: '本物' + i, icon_paths: ['./x.webp'] }));
    const c = buildSeed({ hardDate: '2026-10-03', characters: real });
    assert.ok(c.player_damages.every(d => d.characters.every(n => n.startsWith('本物'))));
    assert.throws(() => buildSeed({ hardDate: '10/3' }), /hardDate/);
});

// ============================== 4. 起動 (boot.js) ==============================
function bootEnv({ flag = null, realNow = Date.UTC(2026, 9, 2, 3, 0, 0), search = '', fullAt = null } = {}) {   // 2026-10-02 12:00 JST
    class Storage {
        constructor() { this._m = new Map(); }
        getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }
        // fullAt: この文字列を含む鍵への書き込みで「置き場が一杯」(QuotaExceededError) を起こす
        setItem(k, v) { if (fullAt && String(k).includes(fullAt)) throw new Error('QuotaExceededError'); this._m.set(k, String(v)); }
        removeItem(k) { this._m.delete(k); }
        key(i) { return [...this._m.keys()][i] ?? null; }
        get length() { return this._m.size; }
    }
    const RealDate = class extends Date { static now() { return realNow; } constructor(...a) { if (a.length) super(...a); else super(realNow); } };
    const written = [], navigated = [];
    const win = { Storage, localStorage: new Storage(), sessionStorage: new Storage(), Date: RealDate, URL,
        location: { href: 'https://example.test/app/index.html' + search, search, replace: (u) => navigated.push(['replace', u]), reload: () => navigated.push(['reload']) },
        document: { documentElement: { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }, write: (h) => written.push(h) } };
    win.window = win;
    if (flag) win.sessionStorage._m.set('shirisuko_practice_v1', flag);
    win.localStorage._m.set('shirisuPad.currentPlayer', JSON.stringify({ id: 24, name: '本物の人' }));
    win.localStorage._m.set('shirisuko_theme_v1', 'dark');
    const orig = { get: Storage.prototype.getItem, set: Storage.prototype.setItem, del: Storage.prototype.removeItem };
    vm.createContext(win);
    vm.runInContext(rd('js/practice/boot.js'), win);
    return { win, written, navigated, RealDate, realNow, Storage, orig };
}
test('起動: 印が無ければ何もしない (本番は 1 つも差し替えない)', () => {
    for (const flag of [null, 'yes', '1']) {
        const { win, written, RealDate } = bootEnv({ flag });
        assert.equal(win.PAD_PRACTICE, undefined, `印「${flag}」で練習モードに入っている`);
        assert.equal(win.Date, RealDate, '時計を差し替えている');
        assert.equal(JSON.parse(win.localStorage.getItem('shirisuPad.currentPlayer')).id, 24, '名乗りが変わっている');
        assert.deepEqual(written, []);
        assert.equal(win.document.documentElement.attrs['data-practice'], undefined);
    }
});
test('起動: 置き場が一杯などで準備に失敗したら、**何も差し替えずに**印を消して終わる (半端な差し替えで本物に繋がない)', () => {
    // ★ 途中で止まると「記憶は差し替わったのに PAD_PRACTICE が無い」→ js/supabase-client.js が本物のクライアントを作る (Codex指摘 2026-10-02)
    for (const fullAt of ['shirisuko_practice_v1:hard', 'shirisuko_practice_v1:clock', 'pm::shirisuPad.currentPlayer', 'pm::shirisuPad.tourCompleted']) {
        const { win, written, RealDate, Storage, orig } = bootEnv({ flag: 'member', fullAt });
        assert.equal(win.PAD_PRACTICE, undefined, `${fullAt} で失敗したのに練習モードになっている`);
        assert.equal(win.Date, RealDate, `${fullAt}: 時計だけ差し替わっている`);
        assert.deepEqual([Storage.prototype.getItem, Storage.prototype.setItem, Storage.prototype.removeItem], [orig.get, orig.set, orig.del], `${fullAt}: 端末の記憶だけ差し替わっている`);
        assert.equal(win.sessionStorage._m.has('shirisuko_practice_v1'), false, `${fullAt}: 印が残っている (次に開いても同じ失敗を繰り返す)`);
        assert.equal(JSON.parse(win.localStorage.getItem('shirisuPad.currentPlayer')).id, 24, `${fullAt}: 本物の名乗りが読めない`);
        assert.deepEqual(written, [], `${fullAt}: 案内を読み込んでいる`);
        assert.equal(win.document.documentElement.attrs['data-practice'], undefined);
    }
    // 時計を進めるときの控えに失敗しても、進めること自体は成功する
    const { win } = bootEnv({ flag: 'member' });
    const SS = win.sessionStorage; const set0 = SS._m.set.bind(SS._m);
    SS._m.set = (k, v) => { if (String(k).endsWith(':clock')) throw new Error('QuotaExceededError'); return set0(k, v); };
    win.PAD_PRACTICE.clock.set('hard', 21);
    assert.equal(new Date(win.Date.now() + 9 * 3600000).toISOString().slice(0, 13), '2026-10-03T21');
});
test('起動: 端末の記憶を分ける (本番の名乗り・設定に触れない) / 見た目だけは共有 / 練習の人で名乗る', () => {
    const { win, written } = bootEnv({ flag: 'member' });
    const P = win.PAD_PRACTICE;
    assert.equal(P.role, 'member');
    assert.deepEqual(JSON.parse(win.localStorage.getItem('shirisuPad.currentPlayer')), { id: IDS.me, name: ME_NAME }, '練習の人で名乗っていない');
    assert.deepEqual([P.me.id, P.me.name, P.ops.id, P.ops.name], [IDS.me, ME_NAME, IDS.ops, OPS_NAME], 'boot.js と seed.js で人の番号・名前が違う');
    assert.equal(win.localStorage.getItem('shirisuPad.tourCompleted'), '1', '練習中に使い方ツアーが自動で始まる');
    win.localStorage.setItem('shirisuko_ops_mode_v1', '1');
    win.localStorage.removeItem('shirisuko_sim_kill_v1');
    // 本物の置き場 (差し替え前の口で読む) には何も増えていない・消えていない
    const raw = win.localStorage._m;
    assert.deepEqual([...raw.keys()].sort(), ['shirisuPad.currentPlayer', 'shirisuko_theme_v1']);
    assert.equal(JSON.parse(raw.get('shirisuPad.currentPlayer')).id, 24, '本物の名乗りを書き換えた');
    assert.equal(win.sessionStorage._m.get('pm::shirisuko_ops_mode_v1'), '1', '練習の記憶が別の置き場に入っていない');
    // 見た目 (ライト/ダーク) だけは本番と共有する
    assert.equal(win.localStorage.getItem('shirisuko_theme_v1'), 'dark');
    win.localStorage.setItem('shirisuko_theme_v1', 'light');
    assert.equal(raw.get('shirisuko_theme_v1'), 'light');
    // sessionStorage そのものは差し替えない
    win.sessionStorage.setItem('k', 'v');
    assert.equal(win.sessionStorage._m.get('k'), 'v');
    assert.equal(win.document.documentElement.attrs['data-practice'], 'member');
    assert.ok(written.length === 1 && /<script defer src="\.\/js\/practice\/guide\.js"><\/script>/.test(written[0]), '案内 (guide.js) を読み込んでいない');
    // 運営役で入ったら運営役で名乗る
    assert.deepEqual(JSON.parse(bootEnv({ flag: 'ops' }).win.localStorage.getItem('shirisuPad.currentPlayer')), { id: IDS.ops, name: OPS_NAME });
});
test('起動: 練習の時計は「レイド前日の 20 時」から始まり、自分で進められる / 再読み込みしても続き', () => {
    const { win, realNow } = bootEnv({ flag: 'member' });
    const P = win.PAD_PRACTICE, D = win.Date;
    assert.equal(P.hardDate, '2026-10-03', 'レイド日 = 始めた日の翌日 でない');
    const jst = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(0, 16);
    assert.equal(jst(D.now()), '2026-10-02T20:00', '前日の 20 時から始まっていない');
    assert.equal(jst(new D().getTime()), '2026-10-02T20:00', '引数なしの new Date() が練習の時計でない');
    assert.equal(new D('2026-01-01T00:00:00Z').getTime(), Date.UTC(2026, 0, 1), '日時を指定した new Date は本物と同じはず');
    assert.equal(new D(2026, 0, 5).getDate(), 5);
    assert.ok(new D() instanceof D && D.parse('2026-01-01T00:00:00Z') === Date.UTC(2026, 0, 1), 'Date の基本の口が欠けている');
    P.clock.set('hard', 21);
    assert.equal(jst(D.now()), '2026-10-03T21:00', '当日の 21 時に進められない');
    P.clock.set('eve', 9);
    assert.equal(jst(D.now()), '2026-10-02T09:00');
    assert.equal(P.clock.RealDate.now(), realNow, '本物の時計を取り出せない');
    // ずれを読む / 戻す (「〜したことにする」が途中で失敗したとき、時計も押す前へ戻す)
    const was = P.clock.get();
    P.clock.set('hard', 21);
    P.clock.put(was);
    assert.equal(jst(D.now()), '2026-10-02T09:00', '時計を押す前へ戻せない');
    assert.equal(Number(win.sessionStorage.getItem('shirisuko_practice_v1:clock')), was, '戻した時計を控えていない');
    P.clock.put('abc'); assert.equal(P.clock.get(), was, '数でない値で時計を壊せる');
    // 再読み込み (同じ sessionStorage でもう一度起動) しても レイド日 と 時計 は変わらない
    P.clock.set('hard', 21);
    const ss = win.sessionStorage;
    const again = bootEnv({ flag: 'member', realNow: realNow + 3 * 86400000 });   // 3 日後に始めたら別のレイド日になる
    assert.equal(again.win.PAD_PRACTICE.hardDate, '2026-10-06');
    const keep = { hard: ss.getItem('shirisuko_practice_v1:hard'), clock: Number(ss.getItem('shirisuko_practice_v1:clock')) };
    assert.equal(keep.hard, '2026-10-03');
    assert.equal(jst(realNow + keep.clock), '2026-10-03T21:00', '時計を控えていない (再読み込みで前日に戻る)');
    // 深夜 (日付が変わった直後) に始めても、日本時間の「今日の翌日」
    assert.equal(bootEnv({ flag: 'member', realNow: Date.UTC(2026, 9, 2, 15, 30, 0) }).win.PAD_PRACTICE.hardDate, '2026-10-04', '日本時間で日付を見ていない');
});
test('起動: 印は編の id。役と開始時刻は編ごと (ops-eve = 運営役・前日 20 時 / ops-day = 運営役・当日 17 時) / 古い印 ops は ops-eve', () => {
    const jst = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(0, 16);
    let e = bootEnv({ flag: 'ops-eve' });
    assert.deepEqual([e.win.PAD_PRACTICE.role, e.win.PAD_PRACTICE.scenario, jst(e.win.Date.now())], ['ops', 'ops-eve', '2026-10-02T20:00']);
    assert.deepEqual(JSON.parse(e.win.localStorage.getItem('shirisuPad.currentPlayer')), { id: IDS.ops, name: OPS_NAME });
    e = bootEnv({ flag: 'ops-day' });
    assert.deepEqual([e.win.PAD_PRACTICE.role, e.win.PAD_PRACTICE.scenario, jst(e.win.Date.now())], ['ops', 'ops-day', '2026-10-03T17:00'], '当日の運営編が当日の 17 時 (夕方のブロックの頭) から始まらない');
    e = bootEnv({ flag: 'ops' });
    assert.deepEqual([e.win.PAD_PRACTICE.role, e.win.PAD_PRACTICE.scenario], ['ops', 'ops-eve'], '古い印 (ops) を前日の運営編と読めない');
    e = bootEnv({ flag: 'member' });
    assert.deepEqual([e.win.PAD_PRACTICE.role, e.win.PAD_PRACTICE.scenario, jst(e.win.Date.now())], ['member', 'member', '2026-10-02T20:00']);
    assert.equal(bootEnv({ flag: 'ops-night' }).win.PAD_PRACTICE, undefined, '知らない編で練習モードに入っている');
    // 途中の課題から: restart(編, 課題) が印の隣に start を置く
    e.win.PAD_PRACTICE.restart('member', 'attack');
    assert.equal(e.win.sessionStorage._m.get('shirisuko_practice_v1:start'), 'attack');
    assert.equal(e.win.sessionStorage._m.get('shirisuko_practice_v1'), 'member');
});
test('起動: やめる = 練習の記憶をすべて捨てて本番へ / やり直す = 印は残して最初から', () => {
    const { win, navigated } = bootEnv({ flag: 'member', search: '?practice=member&tab=ops' });
    const P = win.PAD_PRACTICE;
    win.localStorage.setItem('x', '1'); P.store.set('db', '{}'); win.sessionStorage.setItem('other', 'keep');
    P.restart('member');
    assert.deepEqual([...win.sessionStorage._m.keys()].sort(), ['other', 'shirisuko_practice_v1'], 'やり直しで練習の記憶が残っている');
    assert.deepEqual(navigated.pop(), ['reload']);
    win.localStorage.setItem('x', '1'); P.store.set('db', '{}');
    assert.equal(P.closed, true, 'やり直しのあと「閉じた」印が立っていない (画面を離れるときに途中経過を書き戻す)');
    P.closed = false;
    P.exit();
    assert.equal(P.closed, true, 'やめたあと「閉じた」印が立っていない');
    assert.deepEqual([...win.sessionStorage._m.keys()], ['other'], 'やめても練習の印や記憶が残っている (次に開いたときも練習のまま)');
    const [how, url] = navigated.pop();
    assert.equal(how, 'replace');
    assert.ok(!/practice=/.test(url) && /tab=ops/.test(url), `?practice= を付けたまま戻っている: ${url}`);
});

// ============================== 5. 本物の js/supabase-client.js を偽のサーバ相手に動かす ==============================
const fetched = [];
const mem = new Map();
let exited = 0;
globalThis.window = globalThis;
globalThis.PAD_PRACTICE = { role: 'member', hardDate: '2026-10-03', db: null, me: { id: IDS.me, name: ME_NAME }, ops: { id: IDS.ops, name: OPS_NAME },
    store: { get: (k) => mem.get(k) ?? null, set: (k, v) => mem.set(k, String(v)), del: (k) => mem.delete(k) }, exit() { exited++; } };
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
const listeners = {};
globalThis.addEventListener = (type, fn) => { listeners[type] = fn; };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.fetch = async (url, o) => { fetched.push({ url: String(url), o }); return { ok: true, status: 200, json: async () => FALLBACK_CHARACTERS.map(c => ({ ...c, icon_paths: ['./i.webp'] })) }; };
const origLog = console.log; console.log = () => { };   // 接続確認の 1 行を黙らせる
await import(pathToFileURL(path.join(ROOT, 'js/domain/notifyPolicy.js')).href);   // 🔔 通知の宛先の判定 (本番では index.html が読む)。sendPushNotification が必ず通す
for (const f of ['js/domain/raidBlocks.js', 'js/domain/publishedPlans.js', 'js/domain/testSeason.js']) await import(pathToFileURL(path.join(ROOT, f)).href);   // 🧱 段階 7: 撃破の通知の宛先が「ブロックごとに効いている配信」を読む (本番では index.html が読む)
await imp('js/supabase-client.js');
console.log = origLog;
const W = globalThis;
const DB = () => W.PAD_PRACTICE.db.tables;

test('本物のクライアント: 通信の関数 (117 個・2026-11-26 に使われていない 15 個を消した) がそろい、本物のクライアントは作らない / 通信は キャラ表の GET 1 回だけ', async () => {
    const fns = Object.keys(W).filter(k => k.startsWith('supabase') && typeof W[k] === 'function');
    const declared = (rd('js/supabase-client.js').match(/^window\.supabase[A-Za-z0-9_]* = /gm) || []).length;
    assert.equal(fns.length, declared, '練習モードで定義されない関数がある');
    assert.ok(declared >= 110);
    assert.equal(fetched.length, 1, `本物への通信が ${fetched.length} 回`);
    assert.match(fetched[0].url, /\/rest\/v1\/nikke_characters\?select=\*$/);
    assert.ok(!fetched[0].o.method && !fetched[0].o.body, 'GET 以外・本文つきの通信をしている');
    assert.equal(exited, 0);
    assert.equal(W.PAD_PRACTICE.db.isPractice, true);
    assert.ok(mem.get('db'), '最初の盤面を控えていない');
    const board = await W.supabaseLoadOpsDashboardData();
    assert.equal(board.players.length, 31);
    assert.equal(board.bosses.length, 5);
    assert.equal(board.season.id, IDS.season);
});
// 従来の形の配信の行を偽のサーバに入れる (アプリの従来の配信 supabasePublishPlan は 2026-11-26 に撤去。決定より前の行は本番に残り得るので、読む側の確かめに使う)
const insertLegacyPlan = async (plan, seasonId) => {
    const sb = (await imp('js/supabase-client.js')).supabase;
    const { data, error } = await sb.from('published_plans').insert({ season_id: seasonId, plan, published_by: IDS.ops, published_by_name: OPS_NAME, plan_schema: 2 }).select('id, published_at').single();
    if (error) throw error;
    return data;
};
test('本物のクライアント: 時間の確認 → 模擬 → 予約 → 承認 → 配信 → 凸報告 が偽のサーバで最後まで動く', async () => {
    const S = IDS.season, ME = IDS.me;
    // ① 今期の時間の確認
    await W.supabaseConfirmAvailability(S, ME, { slotCount: 5, slots: ['h19', 'h20', 'h21', 'h22', 'h23'] });
    const conf = await W.supabaseLoadMyAvailabilityConfirmation(S, ME);
    assert.deepEqual([conf.unavailable, conf.slot_count], [false, 5]);
    // ② 模擬の提出 (灼熱PT)
    await W.supabaseSavePlayerDamage(ME, 'fire', 33.1, 1);
    const dmg = await W.supabaseLoadPlayerDamages(ME);
    assert.ok(JSON.stringify(dmg).includes('33.1'), `灼熱の模擬が読めない: ${JSON.stringify(dmg).slice(0, 200)}`);
    // ③ 予約の申請 (メンバー発はレベル無し)
    const made = await W.supabaseCreateReservation({ seasonId: S, playerId: ME, bossNumber: 3, timeSlot: 'h21', loadoutSlot: 1, characters: ['a', 'b', 'c', 'd', 'e'], expectedDamageB: 33.1, requestedBy: ME_NAME });
    const rid = made?.id ?? DB().plan_reservations[0].id;
    let mine = await W.supabaseLoadMyReservations(S, ME);
    assert.deepEqual(mine.map(r => [r.status, r.boss_number, r.time_slot, r.raid_level]), [['requested', 3, 'h21', null]]);
    // ④ 運営が承認 (RPC)
    await W.supabaseSetReservationStatus(rid, 'approved', { expectFrom: 'requested', actor: OPS_NAME });
    mine = await W.supabaseLoadMyReservations(S, ME);
    assert.deepEqual([mine[0].status, mine[0].approved_by], ['approved', OPS_NAME]);
    // ★ 偽のサーバの断り文を、本物のクライアントが本番と同じ日本語に読み替える (文面が違うと素のエラーが出る)
    await assert.rejects(() => W.supabaseSetReservationStatus(rid, 'approved', { expectFrom: 'requested', actor: OPS_NAME }), /この予約は別の運営が操作しました/);
    await assert.rejects(() => W.supabaseSetReservationStatus(rid, 'rejected', { expectFrom: 'approved', actor: OPS_NAME }), /この予約はもう変更できません/);
    // ⑤ 配信
    const pub = await insertLegacyPlan({ levels: [], seasonId: S }, S);
    const got = (await W.supabaseGetPublishedPlans(1))[0];
    assert.deepEqual([got.season_id, got.published_by_name, got.plan.seasonId], [S, OPS_NAME, S]);
    assert.ok(pub);
    // ⑥ 凸報告 (予約つき) → 予約は実行済み・ボスの残りが減る
    const before = DB().bosses.find(b => b.boss_number === 3).remaining_hp_raw;
    const atk = await W.supabaseAddAttack({ seasonId: S, playerId: ME, attackDate: '2026-10-03', bossNumber: 3, bossCode: 'A.N.M.I.', damageRaw: 34.2e9, level: 1, characters: ['a', 'b', 'c', 'd', 'e'] }, { reservationId: rid, actorName: ME_NAME });
    assert.equal(atk.attack_number, 1);
    assert.equal(DB().bosses.find(b => b.boss_number === 3).remaining_hp_raw, before - 34.2e9);
    assert.equal((await W.supabaseLoadMyReservations(S, ME))[0]?.status ?? 'fulfilled', 'fulfilled');
    assert.equal((await W.supabaseLoadMyAttacks(ME, S, '2026-10-03')).length, 1);
    // ⑦ 締め凸のお願い → 返事 は 2026-11-16 に撤去した (通信の関数ごと無い。表の写しは偽のサーバに残る)
    assert.ok(!W.supabaseSetFinishRequests && !W.supabaseLoadFinishRequests && !W.supabaseRespondFinishRequest, '締め凸の依頼の通信の関数が残っている');
    // ⑧ 通知は送ったことにして控える (本物の Edge Function は呼ばない)
    const n0 = W.PAD_PRACTICE.db.outbox.length;
    const sent = await W.sendPushNotification({ title: 'テスト', body: '本文', playerIds: [ME] });
    assert.equal(sent.practice, true);
    assert.equal(W.PAD_PRACTICE.db.outbox.length, n0 + 1);
    assert.ok(events.some(e => e.type === 'padpractice' && e.detail.type === 'push' && e.detail.item.title === 'テスト'), '通知の見本を画面へ知らせていない');
    assert.equal(DB().push_notifications_log.filter(r => r.title === 'テスト').length, 1, '通知の履歴 (受け取った通知) に残っていない');
    assert.ok(events.some(e => e.detail.type === 'change'), '書き込みを画面へ知らせていない');
    // ★ 控えは少し遅れて書かれる。読み込み直す前は P.save() で待たずに書ける (待っている間に読み込み直すと直前の書き込みが消える)
    await W.supabaseSavePlayerDamage(ME, 'water', 99.9, 1);
    assert.ok(!mem.get('db').includes('99.9'), '(前提) 書き込みの直後はまだ控えていない');
    W.PAD_PRACTICE.save();
    assert.ok(mem.get('db').includes('99.9'), 'P.save() で途中経過を待たずに控えられない');
    assert.ok(listeners.pagehide === W.PAD_PRACTICE.save, '画面を離れる前に控えていない (pagehide)');
    // やめたあとは控えない (画面を離れるときの控えが、消したばかりの記憶を書き戻す → 次に開いたときも練習の盤面が残る)
    mem.delete('db'); W.PAD_PRACTICE.closed = true;
    W.PAD_PRACTICE.save();
    assert.equal(mem.get('db'), undefined, 'やめたあとに途中経過を書き戻している');
    W.PAD_PRACTICE.closed = false;
    assert.equal(fetched.length, 1, '途中で本物へ通信している');
});
test('本物のクライアント: ✓ の確かめ (61・2026-12-07) — 使ったキャラ・実際のダメージ・HP の見込みを 1 回で / 取り消しで減らした HP を戻す (✓ の行は undo_attack_done)', async () => {
    const S = IDS.season;
    const season = DB().seasons.find(x => x.id === S);
    const lv = Number(season.current_level) || 1;
    const used = new Set(DB().attacks.filter(a => a.season_id === S).map(a => a.player_id));
    const pl = DB().players.find(x => !x.archived && !used.has(x.id));
    const boss = DB().bosses.find(b => b.season_id === S && Number(b.remaining_hp_raw) > 30e9);
    assert.ok(pl && boss, '(前提) 凸の無い人と HP の残るボスがいる');
    const rem0 = Number(boss.remaining_hp_raw), upd0 = boss.updated_at;
    const r = await W.supabaseMarkAttackDone({ seasonId: S, playerId: pl.id, attackDate: season.hard_date, bossNumber: boss.boss_number, bossCode: boss.boss_code, level: lv,
        characters: ['a', 'b', 'c', 'd', 'x'], plannedDamageRaw: 20e9, planKey: 'pm-61', damageRaw: 12e9, hpMode: 'sub', hpRaw: 12e9 }, { byOps: true, actorName: OPS_NAME, changeNote: '編成 e → x' });
    assert.deepEqual([r.already, r.hp.mode, r.hp.applied, r.hp.after], [false, 'sub', 12e9, rem0 - 12e9]);
    const b1 = DB().bosses.find(b => b.season_id === S && b.boss_number === boss.boss_number);
    assert.deepEqual([b1.remaining_hp_raw, b1.updated_at], [rem0 - 12e9, upd0], 'HP を減らしていない / 鮮度を進めた');
    const row = DB().attacks.find(a => a.plan_key === 'pm-61');
    assert.deepEqual([row.characters, row.damage_raw, row.hp_applied_raw, row.source], [['a', 'b', 'c', 'd', 'x'], 12e9, 12e9, 'ops_tap']);
    await new Promise(res => setTimeout(res, 20));   // 活動ログは待たずに書く (fire-and-forget)
    assert.ok(DB().activity_log.some(l => l.event_type === 'attack_tap' && /予定と違う: 編成 e → x · HP −12\.0B/.test(l.detail || '')), '活動ログに違うところ・HP が残らない');
    const res = await W.supabaseDeleteAttack(row.id, { actorName: OPS_NAME });
    assert.deepEqual([res.deleted, res.hp.restored, res.hp.note], [true, 12e9, null]);
    assert.equal(DB().bosses.find(b => b.season_id === S && b.boss_number === boss.boss_number).remaining_hp_raw, rem0, '取り消しで HP を戻していない');
    assert.ok(!DB().attacks.some(a => a.plan_key === 'pm-61'));
    // ほかの運営が先に取り消していた (行が無い) → 例外にせず「もう消えていた」(Codex 監査 2026-12-07: .single() が行なしで落ちていた)
    const again = await W.supabaseDeleteAttack(row.id, { actorName: OPS_NAME });
    assert.deepEqual([again.deleted, again.hp.note, again.hp.restored], [false, 'gone', 0], '先に取り消されていた ✓ の取り消しで落ちる / 戻したと言う');
    assert.equal(DB().bosses.find(b => b.season_id === S && b.boss_number === boss.boss_number).remaining_hp_raw, rem0, '2 回目の取り消しで HP をまた戻した');
    // 数字の凸: 読んだあと・消す前に、ほかの運営が先に消した → 0 行 = HP を戻さない (2 回戻すと同じダメージが 2 回足される: Codex 監査 2026-12-07)
    const SC = await imp('js/supabase-client.js');
    const num = W.PAD_PRACTICE.db.insert('attacks', { season_id: S, player_id: pl.id, attack_date: season.hard_date, boss_number: boss.boss_number, boss_code: boss.boss_code, damage_raw: 5e9, attack_number: 1, level: lv, characters: [] });
    const origFrom = SC.supabase.from;
    let raced = false;
    SC.supabase.from = (t) => {
        const q = origFrom.call(SC.supabase, t);
        if (t !== 'attacks' || raced) return q;
        const ms = q.maybeSingle.bind(q);
        q.maybeSingle = () => { raced = true; const r = ms(); return { then: (ok, ng) => r.then(v => { W.PAD_PRACTICE.db.tx(() => { const i = DB().attacks.findIndex(x => x.id === num.id); if (i >= 0) DB().attacks.splice(i, 1); }); return v; }).then(ok, ng) }; };
        return q;
    };
    try {
        const raceRes = await W.supabaseDeleteAttack(num.id, { actorName: OPS_NAME });
        assert.ok(raced, '(前提) 読んだあとに消した');
        assert.deepEqual([raceRes.deleted, raceRes.hp && raceRes.hp.note], [false, 'gone'], '先に消されていたのに消したと言う');
        assert.equal(DB().bosses.find(b => b.season_id === S && b.boss_number === boss.boss_number).remaining_hp_raw, rem0, '先に消されていた凸のダメージをもう一度 HP に足した');
    } finally { SC.supabase.from = origFrom; }
});
test('本物のクライアント: ✓ の確かめ — SQL 61 が無い DB (PGRST202) では足した 3 つを外して 56 の 12 引数で呼び直す (キャラは記録・HP は動かさない) / ほかの失敗は呼び直さない', async () => {
    const SC = await imp('js/supabase-client.js');
    const S = IDS.season;
    const season = DB().seasons.find(x => x.id === S);
    const lv = Number(season.current_level) || 1;
    const used = new Set(DB().attacks.filter(a => a.season_id === S).map(a => a.player_id));
    const pl = DB().players.find(x => !x.archived && !used.has(x.id));
    const boss = DB().bosses.find(b => b.season_id === S && Number(b.remaining_hp_raw) > 30e9);
    const rem0 = Number(boss.remaining_hp_raw);
    const orig = SC.supabase.rpc;
    const calls = [];
    let fail = { code: 'PGRST202', message: 'Could not find the function public.mark_attack_done(p_actor, p_attack_date, p_boss_code, p_boss_number, p_characters, p_damage_raw, p_hp_mode, p_hp_raw) in the schema cache' };
    SC.supabase.rpc = (name, args = {}) => {
        if (name === 'mark_attack_done') {
            calls.push(Object.keys(args));
            if ('p_hp_mode' in args || 'p_damage_raw' in args) return Promise.resolve({ data: null, error: fail, status: 404 });
        }
        return orig.call(SC.supabase, name, args);
    };
    try {
        const arg = { seasonId: S, playerId: pl.id, attackDate: season.hard_date, bossNumber: boss.boss_number, bossCode: boss.boss_code, level: lv,
            characters: ['a', 'b', 'c', 'd', 'x'], plannedDamageRaw: 20e9, planKey: 'pm-no61', damageRaw: 12e9, hpMode: 'sub', hpRaw: 12e9 };
        const r = await W.supabaseMarkAttackDone(arg, { byOps: true, actorName: OPS_NAME });
        assert.equal(calls.length, 2, '61 が無いのに呼び直さない');
        assert.ok(!calls[1].includes('p_hp_mode') && !calls[1].includes('p_damage_raw') && !calls[1].includes('p_hp_raw'), '呼び直しに足した引数が残っている');
        assert.equal(r.hp.note, 'no61', '61 が無いことを画面に返さない (「ダメージと HP は記録していません」)');
        const row = DB().attacks.find(a => a.plan_key === 'pm-no61');
        assert.deepEqual([row.characters, row.damage_raw, row.hp_applied_raw], [['a', 'b', 'c', 'd', 'x'], 0, null], '呼び直しでキャラを記録していない');
        assert.equal(DB().bosses.find(b => b.season_id === S && b.boss_number === boss.boss_number).remaining_hp_raw, rem0);
        await W.supabaseDeleteAttack(row.id, { actorName: OPS_NAME });
        // 意味のある拒否 (3 凸済みなど) は呼び直さない (呼び直すと HP を伴わない ✓ が入る)
        calls.length = 0;
        fail = { code: 'P0001', message: '既に3凸済みです' };
        await assert.rejects(W.supabaseMarkAttackDone({ ...arg, planKey: 'pm-no61b' }, { byOps: true, actorName: OPS_NAME }), (e) => /既に3凸済みです/.test(e?.message || ''));
        assert.equal(calls.length, 1, '61 の拒否を 56 の呼び方でやり直した');
        assert.ok(!DB().attacks.some(a => a.plan_key === 'pm-no61b'));
    } finally { SC.supabase.rpc = orig; }
});
// ★ 2026-10-07: 通知の宛先は js/domain/notifyPolicy.js が決め、送る関数 (sendPushNotification) が必ず通す。
//   本物の関数を偽のサーバ相手に動かして、**実際に誰へ送ったか** (Edge Function に渡した playerIds) を見る
test('本物のクライアント: 復元 — 予約の履歴の表 (39・append-only) がある DB では、件数によらず何も消す前に止める (39 からの既存の不具合で、消してから止まっていた)', async () => {
    const dump = { tables: { players: [], seasons: [], attacks: [], published_plans: [], plan_acks: [], plan_reservations: [], plan_reservation_events: [], member_devices: [] } };
    const counts = () => Object.fromEntries(Object.entries(DB()).map(([k, v]) => [k, v.length]));
    // 履歴が 0 行でも止める (数えてから消すまでの間に履歴が増える競合を残さない: Codex 監査 3 回目)
    const saved = DB().plan_reservation_events.splice(0);
    try {
        const before = counts();
        await assert.rejects(() => W.supabaseRestoreAllData(dump), /予約の履歴 \(plan_reservation_events\) は消せない作りのため、いまは画面から復元できません。何も消していません/);
        assert.deepEqual(counts(), before, '履歴 0 行のときに何かを消した');
    } finally { DB().plan_reservation_events.push(...saved); }
    if (!DB().plan_reservation_events.length) {   // 履歴が無ければ 1 件作る (予約を作ると履歴が積まれる)
        await W.supabaseCreateReservation({ seasonId: IDS.season, playerId: IDS.me, bossNumber: 1, loadoutSlot: 1, timeMode: 'fixed', timeSlot: 'h21', requestedBy: ME_NAME });
    }
    assert.ok(DB().plan_reservation_events.length > 0);
    const before = counts();
    await assert.rejects(() => W.supabaseRestoreAllData(dump), /何も消していません/);
    assert.deepEqual(counts(), before, '止める前に何かを消した');
});
test('本物のクライアント: 撃破の通知の宛先 — ブロックごとに効いている配信を全部見る (1 日ぶんの朝の担当 + 夜のぶんの担当 / 夜の行に入っている朝の予想は見ない) 🧱 段階 7', async () => {
    const S = IDS.season, A = IDS.firstMember + 1, B = IDS.firstMember + 2, C = IDS.firstMember + 3, D = IDS.firstMember + 4;
    const before = DB().published_plans.length;
    // 1 日ぶん (朝 6 時 = hourIdx 1 に A が B2) → そのあと夜のぶん (21 時 = hourIdx 16 に B が B2。朝の予想 (C・hourIdx 1) も JSON に入っている = 約束ではない)
    await insertLegacyPlan({ seasonId: S, levels: [{ level: 1, bosses: [{ bossNumber: 2, attacks: [{ memberId: A, hourIdx: 1, dmgB: 10 }, { memberId: D, flex: true, hourIdx: null, dmgB: 10 }] }] }] }, S);   // D は時刻の無い凸 (⏳ flex)
    await insertLegacyPlan({ seasonId: S, blockScope: { idx: 4, name: '夜', label: '夜 21〜翌0時', from: 21, to: 0, slots: ['h21', 'h22', 'h23', 'h00'] },
        levels: [{ level: 1, bosses: [{ bossNumber: 2, attacks: [{ memberId: B, hourIdx: 16, dmgB: 10 }, { memberId: C, hourIdx: 1, dmgB: 10 }] }] }] }, S);
    const ids = (await W.supabaseBossDefeatNotifyTargets(S, 2, null, 1)).map(Number).sort((x, y) => x - y);
    assert.deepEqual(ids, [A, B, D], '朝の担当 (1 日ぶんの配信) と夜の担当 (夜のぶんの配信) と時刻の無い凸の担当 の 3 人が宛先 — 全体の最新 1 行だけだと朝の担当が落ち、範囲で絞るだけだと時刻の無い凸が落ちる');
    assert.ok(!ids.includes(C), '夜のぶんの配信に入っている朝の予想を宛先にした');
    // 片付け: 積んだ 2 行を外す (あとのテストは最新の配信を見る)
    DB().published_plans.splice(before);
});

test('本物のクライアント: 通知の宛先 — 全員あては在籍の全員 (書庫を除く) / テスト回は運営担当と協力者だけ / 時間帯で絞らない / 相手が居なければ送らない', async () => {
    const T = DB(), ME = IDS.me, OPS = IDS.ops, M1 = IDS.firstMember, M2 = IDS.firstMember + 1;
    const sb = (await imp('js/supabase-client.js')).supabase;
    const invoked = [];
    const origInvoke = sb.functions.invoke;
    sb.functions.invoke = (name, o) => { invoked.push({ name, body: JSON.parse(JSON.stringify(o.body)) }); return origInvoke.call(sb.functions, name, o); };
    const last = () => invoked[invoked.length - 1].body;
    const fresh = () => W.supabaseInvalidatePushAudience();
    const season = T.seasons.find(x => x.is_active), archivedWas = T.players.find(p => p.id === M2).archived;
    try {
        fresh();
        // ① 全員あて (playerIds なし) = 在籍の全員を名指しで。時間帯フィルタは必ず外す。kind はサーバへ送らない
        let r = await W.sendPushNotification({ kind: 'team', title: '全員へ', body: '' });
        assert.equal(last().playerIds.length, 31);
        assert.equal(last().ignoreAvailability, true, '時間帯フィルタを通している (前回のレイドで半分にしか届かなかった原因)');
        assert.ok(!('kind' in last()));
        assert.deepEqual([r.tier, T.push_notifications_log.at(-1).target_kind, T.push_notifications_log.at(-1).target_player_ids], ['team', 'all', null]);
        // ② 書庫の人には送らない (全員あて・名指しのどちらも)
        T.players.find(p => p.id === M2).archived = true; fresh();
        await W.sendPushNotification({ title: '全員へ 2' });
        assert.ok(last().playerIds.length === 30 && !last().playerIds.includes(M2), '書庫の人に全員あてが届く');
        r = await W.sendPushNotification({ title: 'あなた宛', playerIds: [M1, M2] });
        assert.deepEqual([last().playerIds, r.tier, last().ignoreAvailability], [[M1], 'direct', true]);
        assert.equal(T.push_notifications_log.at(-1).target_kind, 'specific');
        // 送る相手が居ない (書庫の人だけ) → 送らない。空の playerIds を渡すと Edge Function では「全員」になる
        const n = invoked.length;
        r = await W.sendPushNotification({ title: '誰もいない', playerIds: [M2] });
        assert.deepEqual([invoked.length, r.skipped, r.sent], [n, true, 0], '相手が居ないのに送っている (全員あてに化ける)');
        // ③ テスト回: 運営担当 (ops_role) と「テスト通知を受け取る」(notify_test) の人だけ。全員あては「全員」と記録しない
        season.is_test = true; T.players.find(p => p.id === M1).notify_test = true; fresh();
        r = await W.sendPushNotification({ kind: 'team', title: 'テスト回の全員あて' });
        assert.deepEqual([last().playerIds.slice().sort(), r.tier], [[OPS, M1].sort(), 'test']);
        assert.deepEqual([T.push_notifications_log.at(-1).target_kind, T.push_notifications_log.at(-1).target_player_ids.slice().sort()], ['specific', [OPS, M1].sort()], 'テストを全員あてと記録している (届いていない人の「受け取った通知」に並ぶ)');
        const n2 = invoked.length;
        r = await W.sendPushNotification({ title: 'テスト回の本人あて', playerIds: [ME] });
        assert.deepEqual([invoked.length, r.skipped, r.tier], [n2, true, 'test'], 'テスト回の通知が、協力者でないメンバーに届く');
        // ④ 本番の回でも、運営が「テストとして送る」(kind: 'test') を選べば同じ絞り込み
        season.is_test = false; fresh();
        await W.sendPushNotification({ kind: 'test', title: 'テストとして送る' });
        assert.deepEqual(last().playerIds.slice().sort(), [OPS, M1].sort());
        // ⑤ 設定の保存は次の送信から効く (写しを捨てる) / 48 未適用は undefined (= 分からない)
        assert.equal(await W.supabaseLoadNotifyTest(M1), true);
        await W.supabaseSetNotifyTest(M1, false);
        await W.sendPushNotification({ kind: 'test', title: 'テストとして送る 2' });
        assert.deepEqual(last().playerIds, [OPS], '「受け取らない」にしたのに届く');
        assert.equal(await W.supabaseLoadNotifyTest(ME), false);
        assert.equal(await W.supabaseLoadNotifyTest(null), undefined);
        // ⑥ 判定のモジュールが読めていない: 名指しはそのまま送る / 全員あて・テストは送らない (Edge Function では全購読者になる — Codex指摘 2026-10-07)
        const polWas = W.notifyPolicyDomain; W.notifyPolicyDomain = null;
        try {
            const n3 = invoked.length;
            let r2 = await W.sendPushNotification({ kind: 'team', title: '判定なしの全員あて' });
            assert.deepEqual([invoked.length, r2.skipped], [n3, true], '判定なしで全員あてを送っている');
            r2 = await W.sendPushNotification({ kind: 'test', title: '判定なしのテスト', playerIds: [ME] });
            assert.deepEqual([invoked.length, r2.skipped], [n3, true], '判定なしでテストを送っている');
            r2 = await W.sendPushNotification({ title: '判定なしの名指し', playerIds: [ME] });
            assert.deepEqual([invoked.length, last().playerIds, last().ignoreAvailability], [n3 + 1, [ME], true], '判定なしで名指しが届かない');
        } finally { W.notifyPolicyDomain = polWas; }
    } finally {
        sb.functions.invoke = origInvoke;
        season.is_test = false; T.players.find(p => p.id === M2).archived = archivedWas; T.players.find(p => p.id === M1).notify_test = false; fresh();
    }
});
test('本物のクライアント: 通知の疎通確認 — 送った印・届いた人 (2 回押しても 1 件)・送り直しで届いた記録を消さない', async () => {
    const S = IDS.season, ME = IDS.me, M1 = IDS.firstMember;
    assert.deepEqual(await W.supabaseLoadPushCheck(S), { sentAt: null, confirmed: [] });
    assert.deepEqual(await W.supabaseLoadPushCheck(null), { sentAt: null, confirmed: [] });
    const at1 = await W.supabaseMarkPushCheckSent(S, IDS.ops);
    assert.equal((await W.supabaseLoadPushCheck(S)).sentAt, at1);
    assert.equal(await W.supabaseConfirmPushCheck(S, ME), 'confirmed');
    assert.equal(await W.supabaseConfirmPushCheck(S, ME), 'already');
    assert.equal(await W.supabaseConfirmPushCheck(S, M1), 'confirmed');
    await W.supabaseMarkPushCheckSent(S, IDS.ops);   // 送り直し (印は 1 行のまま・時刻だけ更新)
    const c = await W.supabaseLoadPushCheck(S);
    assert.deepEqual(c.confirmed.map(x => x.player_id).sort(), [ME, M1].sort(), '送り直すと届いた人の記録が消える');
    assert.equal(DB().raid_event_notices.filter(r => r.kind === 'push_check_sent').length, 1);
    // メンバー状況の材料にも入る
    const ex = await W.supabaseLoadMemberStatusExtras(S, '2026-10-01T00:00:00Z', 1);
    assert.equal(ex.pushCheck.confirmed.length, 2);
    // 撃破・Lv 開放の二重送信よけ (同じ表) と混ざらない — 種類 (kind) で見分ける (参照が数字に見える別の種類の印を「届いた」に数えない)
    assert.equal(await W.supabaseClaimRaidNotice(S, 'boss_defeated', 'L1B1', ME), 'claimed');
    assert.equal(await W.supabaseClaimRaidNotice(S, 'something_else', String(IDS.firstMember + 5), ME), 'claimed');
    assert.deepEqual((await W.supabaseLoadPushCheck(S)).confirmed.map(x => x.player_id).sort(), [ME, M1].sort(), '別の種類の印を「届いた」に数えている');
    DB().raid_event_notices.length = 0;
});
test('本物のクライアント: 練習中は端末の通知設定に触れない (解除すると本番の通知が届かなくなる)', async () => {
    let touched = 0;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get serviceWorker() { touched++; return { ready: Promise.resolve({ pushManager: { getSubscription: async () => { touched++; return null; } } }) }; } } });
    globalThis.PushManager = function () { }; globalThis.Notification = { permission: 'granted', requestPermission: async () => { touched++; return 'granted'; } };
    await assert.rejects(() => W.subscribeToPush(IDS.me), /練習モードでは通知の設定は変えられません/);
    await assert.rejects(() => W.unsubscribeFromPush(IDS.me), /練習モードでは通知の設定は変えられません/);
    await assert.rejects(() => W.showLocalTestNotification(), /練習モードでは通知の設定は変えられません/, 'テスト通知で端末の通知許可を求めている');
    await assert.rejects(() => W.registerPushServiceWorker(), /練習モードでは通知の設定は変えられません/, '練習中に Service Worker を登録している');
    // ホームが毎回読む「通知の状態」も、端末に触れずに「非対応」と同じ答えを返す (Service Worker を登録しない)
    assert.deepEqual(await W.getPushSubscriptionStatus(), { supported: false, practice: true });
    assert.equal(touched, 0, '断る前に端末の通知・Service Worker に触れている');
});

// ============================== 6. 本番とのずれを見張る (ソースの突き合わせ) ==============================
const HTML = rd('index.html'), CLIENT = rd('js/supabase-client.js'), GUIDE = rd('js/practice/guide.js'), SERVER = rd('js/practice/server.js');
const sqlFiles = fs.readdirSync(path.join(ROOT, 'supabase')).filter(f => /^\d+_.*\.sql$/.test(f) && !f.startsWith('99')).sort();
const sqlOf = (f) => rd('supabase/' + f).replace(/--[^\n]*/g, '');

test('見張り: 偽のサーバの表・列・主キーが supabase/*.sql と一致する (SQL に列を足したら練習側も足す)', () => {
    const splitTop = (b) => { const out = []; let d = 0, buf = ''; for (const ch of b) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(buf); buf = ''; } else buf += ch; } out.push(buf); return out.map(x => x.trim()).filter(Boolean); };
    const cols = {}, pks = {};
    for (const f of sqlFiles) {
        const s = sqlOf(f);
        for (const m of s.matchAll(/CREATE TABLE IF NOT EXISTS\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/gi)) {
            const t = cols[m[1]] ??= new Set();
            for (const it of splitTop(m[2])) {
                const w = it.split(/\s+/)[0];
                const pk = it.match(/^PRIMARY KEY\s*\(([^)]*)\)/i);
                if (pk) { pks[m[1]] = pk[1].split(',').map(x => x.trim()); continue; }
                if (/^(UNIQUE|CHECK|CONSTRAINT|FOREIGN)$/i.test(w)) continue;
                t.add(w);
                if (/PRIMARY KEY/i.test(it)) pks[m[1]] = [w];
            }
        }
        for (const m of s.matchAll(/ALTER TABLE\s+(?:public\.)?(\w+)\s+([^;]*?);/gi)) {
            for (const c of m[2].matchAll(/ADD COLUMN IF NOT EXISTS\s+(\w+)/gi)) (cols[m[1]] ??= new Set()).add(c[1]);
            for (const c of m[2].matchAll(/DROP COLUMN IF EXISTS\s+(\w+)/gi)) cols[m[1]]?.delete(c[1]);
            const pk = m[2].match(/ADD PRIMARY KEY\s*\(([^)]*)\)/i);
            if (pk) pks[m[1]] = pk[1].split(',').map(x => x.trim());
        }
    }
    assert.ok(Object.keys(cols).length >= 25, `SQL から表を読めていない (${Object.keys(cols).length})`);
    assert.deepEqual(Object.keys(SCHEMA).sort(), Object.keys(cols).sort(), '表の顔ぶれが SQL と違う');
    for (const [t, sqlCols] of Object.entries(cols)) {
        const sc = SCHEMA[t];
        const mine = new Set([...sc.pk, ...(sc.required || []), ...Object.keys(sc.defaults || {})]);
        assert.deepEqual([...mine].sort(), [...sqlCols].sort(), `${t} の列が SQL と違う`);
        assert.deepEqual(sc.pk, pks[t], `${t} の主キーが SQL と違う`);
    }
});
test('見張り: 予約の遷移表・断り文が supabase/47 と一致する / 凸報告の断り文が 40 と一致する', () => {
    const sql47 = sqlOf('47_approval_counts_pins.sql'), sql40 = sqlOf('40_attack_with_reservation_rpc.sql'), sql39 = sqlOf('39_plan_reservations.sql'), sql56 = sqlOf('56_attack_done_tap.sql');
    const fromSql = {}, fromJs = {};
    for (const m of sql47.matchAll(/\(v_from = '(\w+)'\s+AND p_to IN \(([^)]*)\)\)/g)) fromSql[m[1]] = m[2].match(/'(\w+)'/g).map(x => x.slice(1, -1));
    for (const m of SERVER.matchAll(/\(from === '(\w+)' && \[([^\]]*)\]\.includes\(to\)\)/g)) fromJs[m[1]] = m[2].match(/'(\w+)'/g).map(x => x.slice(1, -1));
    assert.equal(Object.keys(fromSql).length, 4, '47 から遷移表を読めていない');
    assert.deepEqual(fromJs, fromSql, '遷移表が 47 と違う');
    // 断り文: クライアントは文面で読み替える (js/supabase-client.js) ので、SQL と一字一句そろえる
    const said = (sql, re) => [...sql.matchAll(re)].map(m => m[1].replace(/\s*\(.*$/, '').replace(/ — .*$/, ''));
    const msgs = [...said(sql47, /RAISE EXCEPTION '([^']*)'/g), ...said(sql40, /RAISE EXCEPTION '([^']*)'/g), ...said(sql39, /RAISE EXCEPTION '([^']*)'/g), ...said(sql56, /RAISE EXCEPTION '([^']*)'/g)];
    assert.ok(msgs.length >= 12, `断り文を読めていない (${msgs.length})`);
    // 練習で使わない口 (復元 restore_insert_published_plans = 下の NOT_IN_PRACTICE) の断り文は写さない
    const NOT_MIRRORED = ['復元する行が配列ではありません', '復元する行に published_plans の列がありません'];
    for (const head of NOT_MIRRORED) assert.ok(msgs.includes(head), `写さない断り文「${head}」が SQL に無い (消したならここからも消す)`);
    for (const head of new Set(msgs)) if (!NOT_MIRRORED.includes(head)) assert.ok(SERVER.includes(head), `偽のサーバに「${head}」の断り文が無い (SQL と文面がずれた)`);
});
test('見張り: js/supabase-client.js が使う 表・RPC・問い合わせの口 を、偽のサーバがすべて知っている', () => {
    const tables = new Set([...CLIENT.matchAll(/supabase\s*\.from\('([a-z_]+)'\)|\.from\('([a-z_]+)'\)/g)].map(m => m[1] || m[2]));
    tables.delete('avatars');   // storage.from('avatars') (画像の置き場。練習では保存できないと返す)
    assert.ok(tables.size >= 20);
    for (const t of tables) assert.ok(SCHEMA[t], `本番が使う表 ${t} を偽のサーバが知らない`);
    const rpcs = new Set([...CLIENT.matchAll(/\.rpc\('([a-z_0-9]+)'/g)].map(m => m[1]));
    const implemented = [...SERVER.matchAll(/\n        ([a-z_]+)\(a\) \{/g)].map(m => m[1]);
    // 練習で使えない RPC (運営の シーズン編集・復元)。「見つからない」と返す → クライアントは未適用として扱う
    const NOT_IN_PRACTICE = ['ops_update_season_meta', 'restore_fix_sequences', 'restore_insert_published_plans'];
    assert.deepEqual([...rpcs].sort(), [...implemented, ...NOT_IN_PRACTICE].sort(), '本番が使う RPC と、偽のサーバの対応が食い違っている');
    // 問い合わせの口: PostgREST の口のうち本番が使っているもの ⊆ 偽のサーバが持つもの
    const POSTGREST = ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'likeAllOf', 'likeAnyOf', 'ilikeAllOf', 'ilikeAnyOf',
        'is', 'in', 'contains', 'containedBy', 'rangeGt', 'rangeGte', 'rangeLt', 'rangeLte', 'rangeAdjacent', 'overlaps', 'textSearch', 'match', 'not', 'or',
        'order', 'limit', 'range', 'abortSignal', 'single', 'maybeSingle', 'csv', 'geojson', 'explain', 'rollback', 'returns', 'throwOnError'];
    const used = new Set([...CLIENT.matchAll(/\.\s*([A-Za-z]+)\(/g)].map(m => m[1]).filter(n => POSTGREST.includes(n)));
    used.delete('match');   // String.prototype.match (正規表現)。PostgREST の .match({…}) は使っていない (下で確かめる)
    assert.ok(!/\)\s*\.match\(\{/.test(CLIENT) && !/\.filter\(\s*['"`]/.test(CLIENT), 'PostgREST の .match({…}) / .filter(列, …) を使い始めた (偽のサーバに無い)');
    for (const n of used) assert.ok(BUILDER_METHODS.includes(n), `本番が使う問い合わせの口 .${n}() を偽のサーバが持たない`);
    const sb = createPracticeClient();
    for (const n of BUILDER_METHODS) assert.equal(typeof sb.from('players')[n], 'function', `BUILDER_METHODS にあるのに実装が無い: ${n}`);
    // 埋め込みは players(…) だけ / or() の演算子は is・eq・neq だけ
    const embeds = new Set([...CLIENT.matchAll(/[,`'\s]([a-z_]+)\(name/g)].map(m => m[1]));
    assert.deepEqual([...embeds], ['players'], `select の埋め込みが players 以外にも出た: ${[...embeds]}`);
    for (const m of CLIENT.matchAll(/\.or\('([^']*)'\)/g)) for (const part of m[1].split(',')) assert.ok(['is', 'eq', 'neq'].includes(part.split('.')[1]), `or() の ${part} を偽のサーバが読めない`);
});
test('見張り: 本番では練習のファイルを 1 つも読まない / 練習では本物のクライアントを作らない・倒さない', () => {
    // index.html: <head> のいちばん先頭のスクリプトが印を見て、あるときだけ boot.js を読む
    const first = HTML.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(HTML.indexOf('<script') === first.index, '練習の印を見るスクリプトが、いちばん先頭でない (差し替えより先に動くスクリプトがある)');
    assert.match(first[1], /if \(sessionStorage\.getItem\('shirisuko_practice_v1'\)\) \{ window\.__padPracticeWanted = true; document\.write\('<script src="\.\/js\/practice\/boot\.js"><\\\/script>'\); \}/);
    // ★ 2 つ目のスクリプト: 練習を始めたつもりなのに練習モードになっていないとき (boot.js を読めない・置き場が一杯) は、印を消して必ず知らせる
    const second = HTML.slice(first.index + first[0].length).match(/<script>([\s\S]*?)<\/script>/);
    assert.match(second[1], /if \(window\.__padPracticeWanted && !window\.PAD_PRACTICE\) \{\s*try \{ sessionStorage\.removeItem\('shirisuko_practice_v1'\); \}/, '始められなかったときに印を消していない');
    assert.match(second[1], /alert\('練習モードを始められませんでした。[^']*いま開いているのは「本番」の画面です/, '始められなかったことを知らせていない (練習のつもりで本番を触る)');
    assert.ok(HTML.indexOf(second[0]) < HTML.indexOf("var KEY = 'shirisuko_theme_v1';"), '知らせるスクリプトが 2 番目でない');
    assert.match(first[1], /if \(\/\^\(member\|ops-eve\|ops-day\)\$\/\.test\(_pmQ \|\| ''\)\) \{\s*sessionStorage\.setItem\('shirisuko_practice_v1', _pmQ\);/, 'URL から入れる編が一覧と違う');
    assert.match(first[1], /if \(\/\^\[a-z\]\+\$\/\.test\(_pmS \|\| ''\)\) sessionStorage\.setItem\('shirisuko_practice_v1:start', _pmS\);/, 'URL の start (途中の課題) を素通しで受けている');
    assert.match(first[1], /^\s*try \{[\s\S]*\} catch \(_\) \{/, 'sessionStorage が使えない環境で起動が止まる');
    assert.ok(!/<script[^>]*src="[^"]*practice\//.test(HTML.replace(first[0], '')), '練習のファイルを本番でも読み込んでいる (印を見るスクリプト以外から)');
    assert.ok(!/practice/.test(rd('sw.js')), 'Service Worker が練習のファイルを扱っている');
    // 入口: 同じ印を立てて読み込み直す
    const sp = HTML.replace(/\r\n/g, '\n').match(/async function startPractice\(scenario, startAt\) \{[\s\S]*?\n        \}/)[0];
    assert.match(sp, /sessionStorage\.setItem\('shirisuko_practice_v1', r\);[\s\S]*location\.reload\(\);/);
    assert.match(sp, /const at = \/\^\[a-z\]\+\$\/\.test\(startAt \|\| ''\) \? startAt : '';/, '途中の課題の指定を素通しで受けている');
    assert.match(sp, /if \(window\.PAD_PRACTICE\) \{\s*if \(await padConfirm\('練習を最初からやり直しますか？[^']*', \{ ok: 'やり直す' \}\)\) window\.PAD_PRACTICE\.restart\(r, at\);\s*return;\s*\}/, '練習中にもう一度入ると、確かめずにやり直す / 練習の中で印を立て直すだけになる');
    assert.match(sp, /if \(!\(await padConfirm\('練習を始めます。/, '練習を始める前に確かめていない (アプリの確認 padConfirm)');
    assert.match(HTML, /onclick="startPractice\('member'\)">メンバー編<\/button>\s*<button class="tour-guide-launcher" onclick="startPractice\('ops-eve'\)">運営編・前日<\/button>/, 'ヘルプに入口 (メンバー編・運営編・前日) が無い');
    assert.equal((HTML.match(/onclick="startPractice\('member'\)"/g) || []).length, 2, 'メンバー編の入口は ヘルプ と 設定 › ガイド の 2 つ');
    assert.equal((HTML.match(/onclick="startPractice\('ops-eve'\)"/g) || []).length, 2, '運営編・前日の入口は ヘルプ と 設定 › ガイド の 2 つ');
    assert.equal((HTML.match(/onclick="startPractice\('ops-day'\)"/g) || []).length, 2, '運営編・当日の入口は ヘルプ と 設定 › ガイド の 2 つ');
    // 練習中は端末の状態 (通知タップの行き先・キャッシュ) を本番と取り合わない
    assert.match(HTML, /async function _consumePendingNav\(\) \{\s*(?:\/\/[^\n]*\s*)*if \(window\.PAD_PRACTICE\) return;/, '練習中に本物の通知タップの行き先を消費している');
    assert.match(HTML, /msgEl\.textContent = '';\s*(?:\/\/[^\n]*\s*)*if \(window\.PAD_PRACTICE\) \{\s*statusEl\.innerHTML = '[^']*練習モードでは通知の設定は変えられません[^']*';\s*actionsEl\.innerHTML = '';\s*return;/, '練習中の通知設定シートに、押しても断られるボタンが並ぶ');
    assert.match(HTML, /async function handleSettingsClearCache\(\) \{\s*if \(window\.PAD_PRACTICE\) \{ showNotification\('🎮 練習モードでは使えません[^']*'\); return; \}/, '練習中に端末のキャッシュを消せる');
    assert.match(rd('js/practice/boot.js'), /var KEY = 'shirisuko_practice_v1';/);
    // js/supabase-client.js: 練習では CDN から本物を読まず、偽のサーバを使う。失敗しても本物へ倒さない
    assert.match(CLIENT, /const PRACTICE = \(typeof window !== 'undefined' && window\.PAD_PRACTICE\) \|\| null;/);
    assert.match(CLIENT, /if \(!PRACTICE\) \{\s*try \{\s*\(\{ createClient \} = await import\('https:\/\/esm\.sh/);
    assert.match(CLIENT, /export const supabase = PRACTICE \? await _practiceClient\(\) : createClient\(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, \{/);
    const pc = CLIENT.match(/async function _practiceClient\(\) \{[\s\S]*?\n\}/)[0];
    assert.match(pc, /catch \(e\) \{[\s\S]*PRACTICE\.exit\(\);\s*await new Promise\(\(\) => \{/, '練習の準備に失敗したとき、やめて読み込み直していない');
    assert.ok(!/createClient\(/.test(pc), '練習の準備に失敗したら本物のクライアントへ倒している (練習の操作が本番に入る)');
    assert.equal((CLIENT.match(/createClient\(/g) || []).length, 1, 'createClient の呼び出しが増えた');
    assert.equal((CLIENT.match(/if \(PRACTICE\) throw new Error\('練習モードでは通知の設定は変えられません/g) || []).length, 4, '通知の 購読・解除・テスト通知・Service Worker の登録 の 4 つで止めていない');
    // navigator.serviceWorker / Notification / pushManager に触れる関数は、どれも先頭で練習モードを見る
    for (const m of CLIENT.matchAll(/\nwindow\.(\w+) = async function \([^)]*\) \{\n([\s\S]*?)\n\};/g)) {
        if (!/navigator\.serviceWorker|Notification\.|pushManager/.test(m[2])) continue;
        const head = m[2].split('\n').filter(l => l.trim() && !l.trim().startsWith('//'))[0];
        assert.match(head, /^\s*if \(PRACTICE\) (throw new Error|return \{ supported: false, practice: true \})/, `${m[1]} が練習中に端末の通知・Service Worker に触れ得る`);
    }
    // 練習のファイル: 本物のクライアントを作らない / 本物への通信はキャラ表の GET 1 つだけ
    for (const f of ['boot.js', 'guide.js', 'server.js', 'seed.js', 'session.js']) {
        const src = rd('js/practice/' + f).replace(/\/\/[^\n]*/g, '');
        assert.ok(!/createClient\(|esm\.sh|supabase-js/.test(src), `${f} が本物のクライアントを作ろうとしている`);
        assert.equal((src.match(/\bfetch\(/g) || []).length, f === 'session.js' ? 1 : 0, `${f} の通信の数が違う`);
        assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket/.test(src), `${f} に別の通信の口がある`);
    }
    const sess = rd('js/practice/session.js');
    assert.match(sess, /await fetch\(`\$\{url\}\/rest\/v1\/nikke_characters\?select=\*`, \{ headers: \{ apikey: key, Authorization: `Bearer \$\{key\}` \} \}\);/, 'キャラ表の読み方が変わった (GET で読むだけのはず)');
});

// 案内 (guide.js) を、画面なしで読み込んで 押す場所 と 課題 を取り出す
function loadGuide() {
    const P = { role: 'member', hardDate: '2026-10-03', db: null, me: { id: IDS.me }, ops: { id: IDS.ops, name: OPS_NAME },
        store: { get: () => null, set: () => { }, del: () => { } }, clock: { now: () => T0, RealDate: Date } };
    const win = { PAD_PRACTICE: P, addEventListener() { }, document: { readyState: 'loading', addEventListener() { } } };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(GUIDE, win);
    return P;
}
test('練習: 「済んだ」を端末の印で決める課題は、組んだ結果か決定も見る・↩ 戻るの控えに印も入れる (S5 レビュー PR-1 / PR-3)', () => {
    const mem = new Map();
    const P = { role: 'ops', hardDate: '2026-10-03', db: null, me: { id: IDS.ops }, ops: { id: IDS.ops, name: OPS_NAME },
        store: { get: (k) => (mem.has(k) ? mem.get(k) : null), set: (k, v) => { mem.set(k, String(v)); }, del: (k) => { mem.delete(k); } }, clock: { now: () => T0, RealDate: Date } };
    const win = { PAD_PRACTICE: P, addEventListener() { }, document: { readyState: 'loading', addEventListener() { } } };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(GUIDE, win);
    const plans = new Map();
    win._ob = { plans, stale: new Set(), idx: null };
    const step = (sc, key) => P.steps[sc].find(x => x.key === key);
    const none = { pub: null };
    // 既定のブロックの添字 (朝 0 / 午前 1 / 午後 2 / 夕方 3)。kept = 前の決定から写しただけ (「このまま決定し直す (変更なし)」は全部 kept)
    const IDX = { 朝: 0, 午前: 1, 午後: 2, 夕方: 3 };
    const dec = (names, at, kept = false) => ({ pub: { id: 9, plan: { decided: { at: at || '', blocks: names.map(name => ({ name, idx: IDX[name], kept })) } } } });
    // 朝を組む: 印だけ (読み込み直して組んだ結果が消えた) では済まない → 組んだ結果か、朝が決定済みなら済み
    mem.set('ops-eve:morning', '1');
    assert.equal(step('ops-eve', 'buildMorning').done(none), false, '印だけで「朝を組む」を済ませた (読み込み直したあと押せない「✅ 決定」に進む)');
    plans.set(0, {});
    assert.equal(step('ops-eve', 'buildMorning').done(none), true);
    plans.clear();
    assert.equal(step('ops-eve', 'buildMorning').done(dec(['朝'])), true, '朝が決定済みなのに「朝を組む」が済まない');
    mem.delete('ops-eve:morning');
    plans.set(0, {});
    assert.equal(step('ops-eve', 'buildMorning').done(none), false, '印が無いのに済んだ (↩ 戻るで印を戻した意味が無い)');
    plans.clear();
    // 夕方を組み直す: 決定から読み戻した結果 (fromDecided) では済まない (PR-3)・要組み直しでも済まない・決定し直したら済み
    mem.set('ops-day:rebuilt', '1'); mem.set('ops-day:setupAt', '2026-10-03T08:00:00.000Z');
    plans.set(3, { fromDecided: 5 });
    assert.equal(step('ops-day', 'rebuild').done(none), false, '決定から読み戻しただけの夕方を「組み直した」としている');
    plans.set(3, { fromDecided: null });
    assert.equal(step('ops-day', 'rebuild').done(none), true);
    win._ob.stale.add(3);
    assert.equal(step('ops-day', 'rebuild').done(none), false, '要組み直しの夕方を「組み直した」としている');
    win._ob.stale.clear(); plans.clear();
    assert.equal(step('ops-day', 'rebuild').done(dec(['夕方'], '2026-10-03T08:30:00.000Z')), true, '決定し直したあとに「組み直す」が済まない');
    assert.equal(step('ops-day', 'rebuild').done(dec(['夕方'], '2026-10-03T07:00:00.000Z')), false, '前日の決定を「組み直した」としている');
    // 「このまま決定し直す (変更なし)」= 全部写しただけの決定では、組み直した・決定し直した にしない (2026-11-02 レビュー: 組み直す前に押すと課題が飛んだ)
    assert.equal(step('ops-day', 'rebuild').done(dec(['朝', '午前', '午後', '夕方'], '2026-10-03T08:30:00.000Z', true)), false, '変更なしの決定し直しで「組み直す」が済んだ');
    assert.equal(step('ops-day', 'decide').done(dec(['朝', '午前', '午後', '夕方'], '2026-10-03T08:30:00.000Z', true)), false, '変更なしの決定し直しで「決定し直す」が済んだ');
    assert.equal(step('ops-day', 'decide').done(dec(['夕方'], '2026-10-03T08:30:00.000Z')), true, '夕方を組み直して決定したのに済まない');
    assert.equal(step('ops-day', 'decide').done(dec(['午後'], '2026-10-03T08:30:00.000Z')), false, '夕方でないブロックの決定で「決定し直す」が済んだ');
    assert.equal(step('ops-day', 'decide').done(dec(['夕方'], '2026-10-03T07:00:00.000Z')), false, '盤面を作る前の決定で「決定し直す」が済んだ');
    // 組み直して決定したあとに「このまま決定し直す (変更なし)」を押しても、済んだ課題は戻らない (最新の行は全部 kept・前の行で済んでいる: 再レビュー)
    const plansRow = (id, season_id, names, at, kept) => ({ id, season_id, plan: { decided: { at, blocks: names.map(name => ({ name, idx: IDX[name], kept })) } } });
    const withT = (rows) => { const latest = rows.filter(r => r.season_id === 7).sort((a, b) => b.id - a.id)[0]; return { pub: latest, season: { id: 7 }, T: { published_plans: rows } }; };
    const after = withT([plansRow(20, 7, ['夕方'], '2026-10-03T08:30:00.000Z', false), plansRow(21, 7, ['朝', '午前', '午後', '夕方'], '2026-10-03T08:40:00.000Z', true)]);
    assert.equal(step('ops-day', 'decide').done(after), true, '変更なしで決定し直すと、済んだ「決定し直す」が戻る');
    plans.clear(); win._ob.stale.clear();
    assert.equal(step('ops-day', 'rebuild').done(after), true, '変更なしで決定し直すと、済んだ「組み直す」が戻る');
    assert.equal(step('ops-day', 'decide').done(withT([plansRow(20, 7, ['夕方'], '2026-10-03T07:00:00.000Z', false), plansRow(21, 7, ['夕方'], '2026-10-03T08:40:00.000Z', true)])), false, '盤面を作る前の行で済んだ');
    assert.equal(step('ops-day', 'decide').done(withT([plansRow(20, 8, ['夕方'], '2026-10-03T08:30:00.000Z', false), plansRow(21, 7, ['夕方'], '2026-10-03T08:40:00.000Z', true)])), false, '別のシーズンの行で済んだ');
    // ↩ 1つ前に戻る: 控えに課題の印を入れ、戻すときに印も戻す (控えに無い印は消す)
    assert.match(GUIDE, /var MARKS = \['ops-eve:morning', 'ops-eve:more', 'ops-day:rebuilt', 'ops-day:copied', 'member:noAssign'\];/);
    // ② (2026-11-02): 先に置くピースは「このブロックのみ / 最後」の文字 (.rigid) で探し、赤 (.ng = いま置けない) は指さない。🔒 の言い方は使わない
    assert.match(GUIDE, /var rigid = q\('#opsBuild \.obt:not\(\.off\):not\(\.ng\) \.rigid'\);/, '練習の案内が赤い (置けない) ピースを指す');
    assert.match(GUIDE, /obPiece: \['#opsBuild \.obt:not\(\.off\):not\(\.ng\)'\],/, '練習の案内の予備が赤い (置けない) ピースを指す');
    assert.ok(!/🔒 \(この時間だけ出られる人\)/.test(GUIDE), '練習の案内に 🔒 の言い方が残っている');
    assert.match(GUIDE, /function saveSnap\(i\) \{[\s\S]*?MARKS\.forEach[\s\S]*?JSON\.stringify\(\{ db: P\.db\.dump\(\), clock: P\.clock\.get\(\), feed: feed, marks: marks \}\)/, '控えに課題の印が入っていない');
    assert.match(GUIDE, /function goBack\(toIdx\) \{[\s\S]*?MARKS\.forEach\(function \(k\) \{ if \(Object\.prototype\.hasOwnProperty\.call\(marks, k\)\) store\.set\(k, marks\[k\]\); else store\.del\(k\); \}\);[\s\S]*?P\.closed = true;/, '戻るときに課題の印を戻していない');
});
test('見張り: 案内が指す「押す場所」が、本物の画面 (index.html) に実在する', () => {
    const P = loadGuide();
    const names = Object.keys(P.selectors);
    assert.ok(names.length >= 15);
    const hasClass = (c) => new RegExp(`class="[^"]*\\b${c}\\b|class=\\\\?"${c}[\\s$"\\\\]|\\.${c}\\b[^{]*\\{`).test(HTML);
    for (const name of names) for (const sel of P.selectors[name]) {
        for (const m of sel.matchAll(/#([A-Za-z][\w-]*)/g)) assert.ok(HTML.includes(`id="${m[1]}"`), `${name}: #${m[1]} が画面に無い`);
        for (const m of sel.matchAll(/\[data-tab="([a-z-]+)"\]/g)) assert.ok(HTML.includes(`data-tab="${m[1]}"`), `${name}: data-tab="${m[1]}" が画面に無い`);
        // onclick="fn(" が静的にあるか、btn('…', `fn(${…})`) のように関数名から組み立てているか
        for (const m of sel.matchAll(/\[onclick(\^=|=)"([A-Za-z_]\w*)\(/g)) assert.ok(HTML.includes(`onclick="${m[2]}(`) || HTML.includes('`' + m[2] + '('), `${name}: onclick="${m[2]}(…)" のボタンが画面に無い (関数名が変わった?)`);
        for (const m of sel.matchAll(/\.([a-z][\w-]*)/g)) assert.ok(hasClass(m[1]), `${name}: .${m[1]} が画面に無い`);
    }
    // 練習がその場で組み立てる押す場所の形 (S5: 模擬の「＋」・組む画面のブロックのボタン) も確かめる。
    //   S5 より前の練習が指していた画面 (模擬カードの編集・予約の申請・凸報告・締め凸の返事) は練習から外したので見張らない (S5 レビュー PR-7)
    assert.match(HTML, /class="mk-plus" onclick="_opsMockManual\(\$\{Number\(r\.id\)\}, '\$\{a\}'\)"/, "模擬ダメージ表の「＋」の onclick の形が変わった (_opsMockManual(id, ' で指している)");
    assert.match(HTML, /data-ob-blk="\$\{i\}"/, '組む画面のブロックのボタン (data-ob-blk) が変わった');
});
test('見張り: 課題の形 / 「〜したことにする」は自動では起きない / 案内の文が引く画面の言葉が実在する', () => {
    const P = loadGuide();
    // ★ シンプル化 S5 (2026-10-27) の作り直し: メンバー = Discord で伝える → 📅 レイド予定表 → 凸したら Discord へ /
    //   運営・前日 = 📸 模擬を登録 → 朝を組む (📌 → 自動) → 午前も組む → 決定 / 運営・当日 = 🎯 HP → ✓ 凸の記録 → 夕方を組み直す → 決定し直す → 締め凸検索
    assert.deepEqual(Array.from(P.steps.member, s => s.key), ['discord', 'schedule', 'report']);   // (別の実行環境の配列なので写してから比べる)
    assert.deepEqual(Array.from(P.steps['ops-eve'], s => s.key), ['mock', 'buildMorning', 'buildMore', 'decide'], '運営編・前日は 📸 模擬 → 🧱 朝 → 午前 → ✅ 決定 (S5)');
    assert.deepEqual(Array.from(P.steps['ops-day'], s => s.key), ['hp', 'tap', 'rebuild', 'decide', 'finish'], '運営編・当日は 🎯 HP → ✓ 凸の記録 → 🧱 組み直す → ✅ 決定し直す → 締め凸検索 (S5)');
    assert.deepEqual(['member', 'ops-eve', 'ops-day'].map(k => P.scenarios[k].next), ['ops-eve', 'ops-day', 'member']);
    // S5: 予約・催促・従来の配信・結果の取り込み の練習は無くした (画面から隠した / 畳んだものを指さない)
    assert.ok(!/legacy\(\)|opsPlanLegacy|openOpsResvCreate|_opsStageAct\(\\?'nudge|opsPlanPublishBtn|opsResult|supabasePublishPlan\(|supabaseAddAttack\(/.test(GUIDE.replace(/\/\/[^\n]*/g, '')), '練習が S5 で隠した画面 (予約・催促・従来の配信・結果の取り込み) を指している');
    for (const k of Object.keys(P.scenarios)) assert.ok(P.scenarios[k].diff && P.scenarios[k].diff.length > 30, `${k} の「本番とのちがい」が無い`);
    for (const sc of Object.keys(P.steps)) for (const s of P.steps[sc]) assert.ok(s.title && typeof s.done === 'function' && typeof s.guide === 'function', `${sc}/${s.key} の形が違う`);
    const ids = Object.keys(P.scenarios).sort();
    const bootIds = [...rd('js/practice/boot.js').match(/var SCENARIOS = \{([^}]*\}[^}]*\}[^}]*\})/)[1].matchAll(/'([a-z-]+)': \{ role:/g)].map(m => m[1]).sort();
    assert.deepEqual(bootIds, ids, 'boot.js の編の一覧が guide.js と違う');
    assert.deepEqual(Object.keys(P.steps).sort(), ids, '課題の無い編 / 一覧に無い課題がある');
    assert.equal((HTML.match(/\^\(member\|ops-eve\|ops-day\)\$/g) || []).length, 2, 'index.html (URL の印 と 入口) の編の一覧が違う');
    for (const id of ids) assert.ok(P.scenarios[id].title && P.scenarios[P.scenarios[id].next], `${id} の名前か「次の編」が無い`);
    // 途中の課題から: 手前を**本物の関数**で済ませる (FF の鍵は課題の鍵・最後の report は手順が要らない)
    const ff = GUIDE.match(/var FF = \{[\s\S]*?\n    \};/)?.[0] || '';
    assert.deepEqual([...ff.matchAll(/\n        (\w+): async function/g)].map(m => m[1]), ['discord', 'schedule'], '手前を済ませる手順が課題と合わない');
    assert.match(ff, /window\.supabaseConfirmAvailability\(c\.season\.id, c\.me, \{ slotCount: slots\.length, slots: slots, blockCounts: \{ '21-0': 2 \}, actorName: P\.ops\.name \}\)/, '手前の「時間と凸数」を本物の関数で済ませていない');
    assert.match(ff, /schedule: async function \(c\) \{ await decideNight\(\);/);
    assert.match(ff, /window\.supabaseAckPlan\(/);
    assert.match(GUIDE, /async function fastForward\(startKey\) \{[\s\S]*?var snap = P\.db\.dump\(\), clockWas = P\.clock\.get\(\);[\s\S]*?if \(!list\[i\]\.done\(context\(\)\)\) throw new Error[\s\S]*?catch \(e\) \{[\s\S]*?P\.db\.restore\(snap\); P\.clock\.put\(clockWas\);/, '途中で失敗しても戻していない');
    assert.match(GUIDE, /fastForward\(startAt\)\.then\(function \(ok\) \{[\s\S]*?if \(ok\) store\.set\('ff:done', '1'\); else store\.del\('start'\);/);
    assert.match(GUIDE, /fastForward\(startAt\)\.then\([\s\S]*?location\.reload\(\)/, '手前を済ませたあと読み込み直していない (画面が古いまま)');
    // 編の開始状態 (SETUP): 運営編・当日だけ。本物の決定 (朝〜夕方) + 17 時までの ✓ で作り、失敗したら全部戻す
    assert.deepEqual([...GUIDE.matchAll(/\n        '([a-z-]+)': async function \(c\) \{/g)].map(m => m[1]), ['ops-day'], '開始の盤面を作る編が増えた/減った');
    // ★ 時計は控えた値ではなく編の開始時刻 (当日 17 時) に戻す (途中で読み込み直すと控えが前日 20 時になっていた: S5 レビュー PR-2)
    assert.match(GUIDE, /var SETUP = \{[\s\S]*?P\.clock\.set\('eve', 20\);\s*\n\s*try \{ res = await opsDecide\(\['朝', '午前', '午後', '夕方'\], \{ first: 0 \}\); \} finally \{ P\.clock\.set\('hard', 17\); \}[\s\S]*?advanceWorld\(context\(\), res\.plan, 17, \{ 1: 0\.45 \}\);[\s\S]*?store\.set\('ops-day:setupAt', new Date\(\)\.toISOString\(\)\);/, '当日の盤面 (朝〜夕方の決定と 17 時までの ✓) を作っていない / 時計を当日 17 時に戻していない');
    assert.ok(!/P\.clock\.put\(clockDay\)/.test(GUIDE), '当日の盤面作りのあと、控えた時計 (前日 20 時のことがある) に戻している');
    assert.match(GUIDE, /async function runSetup\(\) \{[\s\S]*?var snap = P\.db\.dump\(\), clockWas = P\.clock\.get\(\);[\s\S]*?store\.set\('setup:done', '1'\);[\s\S]*?catch \(e\) \{[\s\S]*?P\.db\.restore\(snap\); if \(SC === 'ops-day'\) P\.clock\.set\('hard', 17\); else P\.clock\.put\(clockWas\);/);
    assert.match(GUIDE, /if \(SETUP\[SC\] && store\.get\('setup:done'\) !== '1'\) \{[\s\S]*?runSetup\(\)\.then\(function \(\) \{ if \(typeof P\.save === 'function'\) P\.save\(\); location\.reload\(\); \}\);/);
    // 運営役の「組んで決定」は本物のソルバー (🧱 組む の「残りを自動で組む」と同じ渡し方) → blockBuild.overview → decidePlan.build → 本物の決定の配信
    const code = GUIDE.replace(/\/\/[^\n]*/g, '');
    const autoCall = 'computeOptimalPlan({ onlyAvailableNow: true, availableAtSlots: blk.slots, availableAtLabel: blk.label, blockStartSlot: _hourKey(blk.from), previousPlan: null, reservations: ';
    assert.ok(code.includes(autoCall + '[] }, o.startBoard);') && HTML.includes(autoCall + 'resv }, skipKeys && skipKeys.size ? window.blockBuildDomain.withoutPieces(o.startBoard, skipKeys) : o.startBoard);'), '運営役の組み方が画面の「残りを自動で組む」とずれた');   // 画面は ✕ で外した駒だけ除く (練習の運営役は外さない)
    assert.match(code, /var plan = dp\.build\(\{ blocks: blocks, ov: ov, newIdxs: want, prevPlan: prev \? prev\.plan : null, bosses: snapshot\.bosses, at: new Date\(\)\.toISOString\(\), hpOf: hpOf \}\);/, '運営役の決定が decidePlan.build でない (始まりの HP の頭打ちも画面と同じ hpOf)');
    assert.match(code, /await window\.supabasePublishDecidedPlan\(plan, P\.ops\.id, P\.ops\.name, c\.season\.id, schema, prev \? prev\.id : 0\);/, '運営役の決定が本物の関数でない');
    // 運営があなたの凸に ✓ を付けた (本物の ✓ の関数・運営の名前で・ダメージ 0)
    assert.match(code, /opsTap: async function \(\) \{[\s\S]*?await window\.supabaseMarkAttackDone\(\{[\s\S]*?planKey: window\.decidePlanDomain\.planKey\(a\)[\s\S]*?\}, \{ byOps: true, actorName: P\.ops\.name \}\);/, '✓ の仮定が本物の関数でない');
    // 締凸検索は「探すだけ」: 本物のコピーの関数を呼んでから印を付ける (頼む操作は無い)
    assert.match(code, /var _realCopy = window\.handleOpsFinishPlanCopy;\s*window\.handleOpsFinishPlanCopy = async function \(kind\) \{\s*var r = await _realCopy\(kind\);/, 'コピーを本物の関数で通していない');
    assert.ok(!/supabaseSaveFinishRequests|supabaseRespondFinishRequest|finish_requests'/.test(code), '練習で締め凸を頼んでいる (本番は探すだけ)');
    const used = [...GUIDE.matchAll(/assume: \['(\w+)'/g)].map(m => m[1]);
    assert.deepEqual([...new Set(used)].sort(), [...P.assumeKeys].sort(), '「〜したことにする」の顔ぶれが課題と合わない');
    // ★ 相手の動きを自動で起こさない (ユーザー要望 2026-10-02)
    assert.deepEqual((code.match(/set(?:Timeout|Interval)\(([A-Za-z_.]+)/g) || []).sort(), ['setInterval(update', 'setTimeout(update'], '時間で勝手に進む処理が増えた');
    assert.ok(!/ASSUME\[[^\]]+\]\(\)|ASSUME\.\w+\(\)/.test(code.replace(/var FF = \{[\s\S]*?\n    \};/, '')), '「〜したことにする」をボタン以外から呼んでいる');
    assert.match(code, /if \(k === 'assume' && !busy\) \{\s*var fn = ASSUME\[b\.getAttribute\('data-k'\)\];/);
    assert.match(code, /var snap = P\.db\.dump\(\), feedWas = feedId, clockWas = P\.clock\.get\(\);[\s\S]*?Promise\.resolve\(\)\.then\(fn\)\.catch\(function \(e\) \{[\s\S]*?P\.db\.restore\(snap\); P\.clock\.put\(clockWas\);/, '失敗したら押す前の盤面・時計へ戻していない');
    assert.match(code, /if \(typeof P\.save === 'function'\) P\.save\(\);\s*location\.reload\(\);/, '読み込み直す前に控えていない');
    for (const key of P.assumeKeys) {
        const body = GUIDE.match(new RegExp(`\\n        ${key}: async function \\(\\) \\{([\\s\\S]*?)\\n        \\},`))?.[1] || '';
        assert.ok(body.length > 50, `${key} の中身を切り出せない`);
        assert.ok(/note\('assume', [^\n]*仮定しました/.test(body), `${key}: 「練習だけの仮定」と出していない`);
    }
    assert.ok((GUIDE.match(/real: '/g) || []).length >= 10, '「本番では」の断りが減っている');
    for (const m of GUIDE.matchAll(/assume: \['(\w+)'/g)) {
        const around = GUIDE.slice(Math.max(0, m.index - 400), m.index);
        assert.ok(/real: '/.test(around), `${m[1]} の仮定に「本番では」の断りが付いていない`);
    }
    // 相手役が送る通知は本番と同じ文面・同じ送り方
    // 🗣 9c/9f (2026-10-24): メンバーは PAD で予約を出さない → 練習も「申請が来た」を仮定しない。運営発の予約の通知は本物の関数 (handleOpsResvCreateSubmit → _notifyMemberResv) が送る
    assert.ok(!GUIDE.includes('🔒 予約 (承認待ち)') && !GUIDE.includes('memberRequest'), '練習がメンバーの申請を「来たことにする」で送っている (メンバーは PAD で予約を出さない)');
    // 運営編・前日 resv の済んだ形は運営発の予約だけ (📌 → 🔒 確定や本人の申請では済まない・Codex 9c/9f D)。案内は状態を変えない (相手は「誰の予約か」で選ばせる)
    assert.match(GUIDE, /<b>本番とのちがい<\/b>/, '最後のまとめに本番との違いが無い');
    // 案内の要所
    assert.deepEqual(Array.from(P.selectors.tapDone), ['#opsAtkTapBody [data-tap-done]'], '✓ 凸の記録 の「✓」を指していない');
    assert.deepEqual(Array.from(P.selectors.obRow), ['#opsBuild .obr.can .obr-h'], 'ボスの行の真ん中 (📌 の駒 = 押すと外れる) を指している');
    assert.match(code, /var hit = document\.elementFromPoint\(cx, cy\);\s*return !!hit && \(hit === el \|\| el\.contains\(hit\) \|\| hit\.contains\(el\)\);/);
    assert.match(code, /endOf\[a\.block\] < limit && !eq\(a\.memberId, c\.me\);/, 'ほかのメンバーの凸に、自分のぶんを混ぜている');
    assert.match(code, /if \(dmg > 0 && Number\(boss\.remaining_hp_raw\) - dmg >= keep\)/, '練習の世界でボスを倒し切る');
    assert.match(code, /if \(i === list\.length - 1\) return;/, '✓ の練習に残す凸が無い (全部 ✓ 済みにしている)');
    assert.match(GUIDE, /html\[data-practice\] \.player-select-modal > \*:not\(#_\):not\(#_\)[^{]*\{max-height:calc\(100vh - var\(--pm-top,0px\) - 8px\) !important\}/);
    assert.match(GUIDE, /#pmRing\{position:fixed;[^}]*pointer-events:none;/);
    assert.match(GUIDE, /html\[data-practice\] \.header\{display:none !important\}/);
    assert.match(GUIDE, /html\[data-practice\] \.notification\{top:calc\(env\(safe-area-inset-top,0px\) \+ 12px \+ var\(--pm-top,0px\)\) !important\}/);
    assert.match(GUIDE, /html\[data-practice\] #appUpdateBanner,html\[data-practice\] #clientGateBanner\{top:calc\(env\(safe-area-inset-top,8px\) \+ 8px \+ var\(--pm-top,0px\)\) !important\}/);
    assert.match(HTML, /\.notification \{\s*position: fixed;\s*top: calc\(env\(safe-area-inset-top, 0px\) \+ 12px\);/);
    assert.match(code, /function trackStep\(i\) \{\s*if \(i === stepIdx\) return;\s*if \(i > stepIdx && !hasSnap\(i\)\) saveSnap\(i\);/);
    assert.match(code, /if \(k === 'back'\) \{[\s\S]*?ask\('課題 ' \+ \(to \+ 1\) \+ '「' \+ st\.title \+ '」の最初に戻りますか？[^']*', '戻る'\)\.then\(function \(yes\) \{\s*if \(!yes \|\| P\.closed\) return;/, '「1つ前に戻る」を確かめずに戻す / 答えを待つ間にやめたのに戻す');
    assert.match(code, /function ask\(msg, ok\) \{ return typeof window\.padConfirm === 'function' \? window\.padConfirm\(msg, \{ ok: ok \}\) : Promise\.resolve\(window\.confirm\(msg\)\); \}/, '練習の案内の確認がアプリの確認 (padConfirm) を使っていない');
    assert.match(rd('js/practice/boot.js'), /set: function \(k, v\) \{\s*(?:\/\/[^\n]*\s*)*if \(window\.PAD_PRACTICE && window\.PAD_PRACTICE\.closed\) return;/);
    // 案内の文が「」で引いている画面の言葉は、画面に実在する
    // text は文字列の連結 (' + 名前 + ') や三項のこともある (Codex 9c/9f E) → 次の鍵 (real/target/assume/where) か閉じ括弧までを式として取り、連結の差し込みは … に畳んでから 「」 を拾う (… を含む言葉は差し込みなので見ない)
    const textExprs = [];
    for (let i = GUIDE.indexOf('text: '); i >= 0; i = GUIDE.indexOf('text: ', i + 6)) {
        const rest = GUIDE.slice(i + 6, i + 1500);
        const m = rest.match(/,\s*(?:real|target|assume|where):|\s*\}/);
        textExprs.push((m ? rest.slice(0, m.index) : rest).replace(/'\s*\+[\s\S]*?\+\s*'/g, '…'));
    }
    const stepCount = (GUIDE.match(/guide: function \(c\)/g) || []).length;   // 課題 1 つに text は 1 つ以上 (下限を課題の数から導く・Codex 再監査 E)
    assert.ok(stepCount > 0 && textExprs.length >= stepCount && textExprs.some(t => t.includes('…')), `案内の text を式として読めていない (${textExprs.length} / 課題 ${stepCount})`);
    const quoted = new Set(textExprs.flatMap(t => [...t.matchAll(/「([^」]+)」/g)].map(x => x[1])).filter(w => !w.includes('…') && !w.includes("'")));
    // Discord に書かれた言い回し (画面には無い) は 『』 で引く
    assert.ok(!/「(?:夜に 2 凸|夜 2 凸|朝に [^」]*へ行きたい|出られるブロックと凸数)」/.test(GUIDE), 'Discord の言い回しを 「」 で引いている (画面の言葉と区別がつかない → 『』 に)');
    // ブロックの名前と、ブロックの名前を差し込んで作るボタン (画面では区切りの設定から出る → 作り方のほうを見る)
    const NOT_ON_SCREEN = ['夜 2', '夜', '朝', '午前', '夕方'];
    assert.match(HTML, /を決定してメンバーに配信<\/button>/, '決定のボタンの名前が変わった (案内の「✅ … を決定してメンバーに配信」とずれる)');
    assert.ok(quoted.size >= 10, `案内の文から画面の言葉を読めていない (${quoted.size})`);
    const SCREEN = HTML + fs.readdirSync(path.join(ROOT, 'js/domain')).filter(f => f.endsWith('.js')).map(f => rd('js/domain/' + f)).join('\n');
    for (const w of quoted) {
        if (NOT_ON_SCREEN.includes(w)) continue;
        assert.ok(SCREEN.includes(w.replace(/^[＋⏰🔒⚔️🧱] ?/u, '').replace(/ ›$/, '')), `案内が引く「${w}」が画面に無い (ボタンの名前が変わった?)`);
    }
});

test('見張り: やめた・やり直したあと (closed) の案内は何もしない — 消えた印を見て当日の盤面作り (reload) を始め、exit の replace を上書きしない (運営編・当日で再現 2026-10-18)', () => {
    // exit は印 (sessionStorage) を消してから location.replace する。新しい画面が来るまでの数秒に update が回ると、ops-day では
    // setup:done が無いので runSetup → location.reload が走り、「やめたのに練習が最初から始まる」になっていた (遅い端末ほど起きる)
    const fn = GUIDE.match(/\n    function update\(\) \{[\s\S]*?\n    \}\n/)?.[0] || '';
    assert.ok(fn.length > 0, 'update() が見つからない');
    const firstStmt = fn.replace(/\n\s*\/\/[^\n]*/g, '').split('\n').map(l => l.trim()).filter(Boolean)[1];
    assert.equal(firstStmt, 'if (P.closed) return;', `update() の最初の文が closed の守りでない: ${firstStmt}`);
    const setupIdx = fn.indexOf('runSetup()'), guardIdx = fn.indexOf('if (P.closed) return;');
    assert.ok(setupIdx > 0 && guardIdx > 0 && guardIdx < setupIdx, '盤面作り (runSetup) より前に closed を見ていない');
    // exit / restart は closed を立ててから画面を離れる (boot.js)
    const BOOT = rd('js/practice/boot.js');
    for (const k of ['exit', 'restart']) {
        const body = BOOT.match(new RegExp(k + ': function \\([^)]*\\) \\{[\\s\\S]*?\\n        \\}'))?.[0] || '';
        assert.ok(/this\.closed = true;/.test(body), `${k} が closed を立てていない`);
        assert.ok(body.indexOf('this.closed = true;') < Math.max(body.indexOf('location.replace'), body.indexOf('location.reload')), `${k}: 画面を離れる前に closed を立てていない`);
    }
});

// ============================== 🧪 リハーサル (本番の写しでテスト・2026-11-12) ==============================
// 本物の js/supabase-client.js を偽のサーバ相手に: 始める → 見せる相手 → テスト中に変える → 終了で始める前に戻る
test('🧪 リハーサル: 本番の写しで始まる (模擬・参加可能時間はそのまま・作り物なし) / メンバーの端末には見せない / 終了で模擬と参加可能時間が始める前に戻り、テストの行は残らない', async () => {
    const db = W.PAD_PRACTICE.db, keep = db.dump();
    const pick = (t, cols) => JSON.stringify(DB()[t].map(r => cols.map(c => r[c])).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    const MOCK = ['player_id', 'attribute', 'slot', 'damage_b', 'characters'], AV = ['player_id', 'time_slot'];
    try {
        // 動いているシーズンがあれば始めない (アクティブは 1 つだけ)
        await assert.rejects(W.supabaseQuickCreateTestSeason({ start: 'eve' }), /いま動いているシーズン/);
        // 直前の本番 = 練習のシーズンを止めたもの。区切り・再編成時間・今期の確認を持たせる
        const prod = DB().seasons.find(x => x.id === IDS.season);
        const blocks = [{ name: '朝', from: 5, to: 16 }, { name: '夜', from: 17, to: 4 }];
        prod.is_active = false; prod.metadata = { blocks, rebuild_minutes: 15, damages_snapshot: ['古い控え'] };
        DB().availability_confirmations = DB().availability_confirmations.filter(x => x.season_id !== IDS.season);
        db.insert('availability_confirmations', { season_id: IDS.season, player_id: IDS.me, unavailable: false, slot_count: 3, block_counts: { '17-4': 2 } });
        assert.ok(DB().player_damages.length > 50 && DB().availability.length > 50, '種データに模擬・時間が無い');
        const mock0 = pick('player_damages', MOCK), av0 = pick('availability', AV), chars0 = DB().nikke_characters.length;

        // ---- 始める (当日として) ----
        const r = await W.supabaseQuickCreateTestSeason({ start: 'day' });
        const ts = DB().seasons.find(x => x.is_active);
        assert.ok(ts && ts.is_test === true && ts.id === r.id && /^TEST-\d{14}$/.test(ts.month_key));
        assert.equal(ts.hard_date, W.testSeasonDomain.raidDayOf(Date.now()), '当日として = ハード日がいまのレイド日 でない');
        assert.deepEqual(r.rehearsal, { start: 'day', from: prod.month_key, placeholder: false, poster: false });
        assert.deepEqual([ts.metadata.blocks, ts.metadata.rebuild_minutes, ts.metadata.rehearsal], [blocks, 15, { start: 'day', from: prod.month_key }], '区切り・再編成時間を本番から写していない');
        // ボスは本番と同じ 5 体・HP は満タン
        const bOf = (sid) => DB().bosses.filter(b => b.season_id === sid).sort((a, b) => a.boss_number - b.boss_number);
        assert.deepEqual(bOf(ts.id).map(b => [b.boss_number, b.boss_code, b.name, b.tier, b.attribute, b.weakness]), bOf(IDS.season).map(b => [b.boss_number, b.boss_code, b.name, b.tier, b.attribute, b.weakness]));
        assert.ok(bOf(ts.id).every(b => b.remaining_hp_raw === b.total_hp_raw && b.total_hp_raw > 0));
        // ★ 模擬・参加可能時間・キャラ表はそのまま (消さない・作り物を入れない)。凸も入れない
        assert.equal(pick('player_damages', MOCK), mock0, '模擬が変わった (消した / 作り物を入れた)');
        assert.equal(pick('availability', AV), av0, '参加可能時間が変わった');
        assert.equal(DB().nikke_characters.length, chars0);
        assert.equal(DB().attacks.filter(a => a.season_id === ts.id).length, 0, '凸の種を入れている');
        assert.deepEqual([r.kept.mocks, r.kept.availability], [DB().player_damages.length, DB().availability.length]);
        assert.deepEqual([ts.metadata.damages_snapshot.length, ts.metadata.availability_snapshot.length], [DB().player_damages.length, DB().availability.length], '控えを取っていない');
        // 今期の確認を写す (本番の行は残す)
        const cf = DB().availability_confirmations.filter(x => x.season_id === ts.id);
        assert.deepEqual(cf.map(x => [x.player_id, x.slot_count, x.block_counts]), [[IDS.me, 3, { '17-4': 2 }]]);
        assert.equal(r.confirmationsCopied, 1);
        assert.equal(DB().availability_confirmations.filter(x => x.season_id === IDS.season).length, 1);

        // ---- 見せる相手: メンバーの端末 (既定) にはシーズン無し・配信無し ----
        assert.equal(W.supabaseTestViewer(), false);
        assert.deepEqual(await W.supabaseLoadActiveSeasonWithBosses(), { season: null, bosses: [], hiddenTest: true });
        db.insert('published_plans', { season_id: ts.id, plan: { levels: [] }, published_by_name: 'x' });
        assert.deepEqual(await W.supabaseGetPublishedPlans(), [], 'テストの配信がメンバーの端末に見える');
        assert.equal(W.supabaseSetTestViewer(true), true); assert.equal(W.supabaseSetTestViewer(true), false, '変わっていないのに「変わった」');
        const seen = await W.supabaseLoadActiveSeasonWithBosses();
        assert.deepEqual([seen.season.id, seen.bosses.length], [ts.id, 5]);
        assert.equal((await W.supabaseGetPublishedPlans()).length, 1);
        assert.equal((await W.supabaseLoadOpsDashboardData()).season.id, ts.id, '盤面ローダが運営にテストを見せない');

        // ---- テスト中に変える: 時間 1 人・模擬 2 件 (直す / 消す)・凸 1 件 ----
        const d0 = DB().player_damages[0], d1 = DB().player_damages[1];
        await W.supabaseSaveAvailability(IDS.me, ['h05']);
        d0.damage_b = Number(d0.damage_b) + 7;
        DB().player_damages = DB().player_damages.filter(x => x !== d1);
        db.insert('attacks', { season_id: ts.id, player_id: IDS.me, attack_date: ts.hard_date, attack_number: 1, boss_number: 1, damage_raw: 1 });
        const pv = await W.supabasePreviewTestSeasonEnd();
        assert.deepEqual([pv.changed, pv.restoreRows, pv.restoreAvailRows, pv.attacks, pv.rehearsal.from], [{ mocks: 2, availPlayers: 1 }, ts.metadata.damages_snapshot.length, ts.metadata.availability_snapshot.length, 1, prod.month_key]);

        // ---- 終了: 始める前に戻る・テストの行は残らない・本番はそのまま ----
        const out = await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });
        assert.equal(out.ok, true);
        assert.equal(pick('player_damages', MOCK), mock0, '模擬が始める前に戻っていない');
        assert.equal(pick('availability', AV), av0, '参加可能時間が始める前に戻っていない');
        assert.ok(!DB().seasons.some(x => x.is_test) && !DB().seasons.some(x => x.is_active), 'テストのシーズンが残っている');
        for (const t of ['bosses', 'attacks', 'published_plans', 'availability_confirmations']) assert.ok(!DB()[t].some(x => x.season_id === ts.id), 'テストの ' + t + ' が残っている');
        assert.equal(DB().availability_confirmations.filter(x => x.season_id === IDS.season).length, 1, '本番の確認まで消した');
        assert.deepEqual(DB().seasons.find(x => x.id === IDS.season).metadata.damages_snapshot, ['古い控え'], '本番のシーズンを書き換えた');

        // ---- 前日として = ハード日が次のレイド日 / 写せる本番が無ければプレースホルダ・既定の再編成時間 ----
        const r2 = await W.supabaseQuickCreateTestSeason({ start: 'eve' });
        const next = new Date(Date.parse(W.testSeasonDomain.raidDayOf(Date.now()) + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
        assert.equal(DB().seasons.find(x => x.id === r2.id).hard_date, next);
        await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });
        DB().seasons = []; DB().bosses = [];
        const r3 = await W.supabaseQuickCreateTestSeason({});
        assert.deepEqual(r3.rehearsal, { start: 'eve', from: null, placeholder: true, poster: false });
        assert.deepEqual(DB().bosses.map(b => b.name), [1, 2, 3, 4, 5].map(n => 'テストボス' + n));
        await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });
        // 写せる本番が無いのにシートのポスターで始めた: ボスはポスター・from は null (画面は「写し」と言わない: Codex 再監査 3079bb2)
        const p0 = ['Z.E.U.S.', 'A.N.M.I.', 'D.M.T.R.', 'H.S.T.A.', 'P.S.I.D.'].map((bossCode, i) => ({ bossNumber: i + 1, bossCode, name: 'P' + (i + 1), tier: 'lord' }));
        const r3b = await W.supabaseQuickCreateTestSeason({ bosses: p0, hardDate: '2031-02-01' });
        assert.deepEqual(r3b.rehearsal, { start: 'sheet', from: null, placeholder: false, poster: true });
        assert.deepEqual(DB().bosses.map(b => b.name), p0.map(b => b.name));
        assert.equal(DB().seasons.find(x => x.id === r3b.id).metadata.rebuild_minutes, W.raidBlocksDomain.DEFAULT_REBUILD_MINUTES, '写せる本番が無いとき、新しい本番と同じ再編成時間になっていない');
        await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });

        // ---- シーズン作成のシートの 🧪 (ポスターのボス・シートのハード日): 差し替えるのはそれだけ。区切り・再編成時間・今期の確認は直前の本番から ----
        db.restore(keep);
        const prod2 = DB().seasons.find(x => x.id === IDS.season);
        prod2.is_active = false; prod2.metadata = { blocks, rebuild_minutes: 15 };
        const poster = [['Z.E.U.S.', 'ポスター1', 'tyrant'], ['A.N.M.I.', 'ポスター2', 'lord'], ['D.M.T.R.', 'ポスター3', 'lord'], ['H.S.T.A.', 'ポスター4', 'lord'], ['P.S.I.D.', 'ポスター5', 'lord']]
            .map(([bossCode, name, tier], i) => ({ bossNumber: i + 1, bossCode, name, tier }));
        const r4 = await W.supabaseQuickCreateTestSeason({ bosses: poster, hardDate: '2031-02-03', monthKey: 'TEST-SHEET' });
        const s4 = DB().seasons.find(x => x.id === r4.id);
        assert.deepEqual([s4.hard_date, s4.month_key, s4.is_test, s4.metadata.blocks, s4.metadata.rebuild_minutes, s4.metadata.rehearsal], ['2031-02-03', 'TEST-SHEET', true, blocks, 15, { start: 'sheet', from: prod2.month_key }]);
        assert.deepEqual(DB().bosses.filter(b => b.season_id === r4.id).sort((a, b) => a.boss_number - b.boss_number).map(b => [b.boss_code, b.name, b.tier]), poster.map(b => [b.bossCode, b.name, b.tier]), 'ポスターのボスになっていない');
        assert.equal(pick('player_damages', MOCK), mock0, 'シートの 🧪 で模擬が変わった');
        assert.ok(DB().availability_confirmations.filter(x => x.season_id === r4.id).length > 0 && r4.confirmationsError === null, 'シートの 🧪 で今期の確認を写していない');
        await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });
        // 今期の確認を写せなかった (元の行が壊れていて、写す先で主キーに当たる): テストは始まるが、理由を返す (画面が知らせる)
        DB().availability_confirmations.push({ ...DB().availability_confirmations.find(x => x.season_id === IDS.season) });
        const r5 = await W.supabaseQuickCreateTestSeason({ start: 'day' });
        assert.equal(r5.confirmationsCopied, null); assert.ok(r5.confirmationsError, '写せなかった理由を返していない');
        assert.ok(DB().seasons.some(x => x.id === r5.id && x.is_active) && !DB().availability_confirmations.some(x => x.season_id === r5.id), '写せなかったときに半端に写した / テストが始まっていない');
    } finally { db.restore(keep); W.supabaseSetTestViewer(false); }
});
test('🧪 リハーサル: 控えを取れなければ始めない (シーズンを作らない) / テスト中に消されたメンバーの時間は戻さず、ほかの人は戻す / 古い版のテスト (時間の控え無し) は時間に触らない', async () => {
    const db = W.PAD_PRACTICE.db, keep = db.dump();
    try {
        DB().seasons.find(x => x.id === IDS.season).is_active = false;
        // 控えが上限 (1000 行) に当たる = 切れているかもしれない → 始めない
        const extra = [];
        for (let i = 0; i < 1000; i++) extra.push({ player_id: 900000 + i, time_slot: 'h05' });
        const avKeep = DB().availability; DB().availability = avKeep.concat(extra);
        await assert.rejects(W.supabaseQuickCreateTestSeason({ start: 'day' }), /参加可能時間の控えを取り切れないので、テストを始めません/);
        assert.ok(!DB().seasons.some(x => x.is_active), '控えを取れないのにシーズンを作った');
        DB().availability = avKeep;
        // テスト中にメンバーが消えた
        const r = await W.supabaseQuickCreateTestSeason({ start: 'day' });
        const gone = DB().availability.find(a => a.player_id !== IDS.me).player_id;
        const before = DB().availability.filter(a => a.player_id !== gone).length;
        DB().players = DB().players.filter(p => p.id !== gone);
        DB().availability = [];
        await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });
        assert.equal(DB().availability.length, before, '残っている人の時間を戻していない');
        assert.ok(!DB().availability.some(a => a.player_id === gone), '消されたメンバーの時間を入れた');
        assert.ok(!DB().seasons.some(x => x.id === r.id));
        // 古い版で始めたテスト (availability_snapshot が無い): 時間は触らない
        const r2 = await W.supabaseQuickCreateTestSeason({ start: 'day' });
        delete DB().seasons.find(x => x.id === r2.id).metadata.availability_snapshot;
        await W.supabaseSaveAvailability(IDS.me, ['h23']);
        const pv = await W.supabasePreviewTestSeasonEnd();
        assert.deepEqual([pv.restoreAvailRows, pv.changed.availPlayers], [null, null], '控えが無いのに「戻す」と言っている');
        await W.supabaseDeleteActiveTestSeason({ charsToDelete: [] });
        assert.deepEqual(DB().availability.filter(a => a.player_id === IDS.me).map(a => a.time_slot), ['h23'], '控えが無いのに時間を消した');
    } finally { db.restore(keep); W.supabaseSetTestViewer(false); }
});

for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (e) { failed++; console.log(`  ❌ ${name}\n     ${String(e && e.message || e).split('\n').slice(0, 6).join('\n     ')}`); }
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
