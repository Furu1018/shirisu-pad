-- ============================================================================
-- 99_check_applied.sql — マイグレーション適用状況チェッカー
-- ----------------------------------------------------------------------------
-- SQL Editor でこのファイル全体を実行すると、01〜23 の各マイグレーションが
-- 適用済みかどうかを一覧で返す (applied=false の行が未適用)。
-- カタログ (pg_catalog / information_schema) のみ参照するため、
-- どのテーブルが欠けていても全体がエラーにならず、常に全行の判定が返る。
--
-- 使いどころ:
--   - 新しい Supabase プロジェクトを立てたとき
--   - 別PC/新環境で「機能が静かに壊れている」疑いがあるとき
--   - 新しいマイグレーションを足したとき (このファイルにも判定行を1行追加すること)
--
-- 注意: 03_seed_data は初期シード (本番運用後は再実行禁止)。
--       applied=false でも players に運用データが入っていれば問題ない。
-- ============================================================================

WITH col AS (
    -- カラム存在チェック用ヘルパー (public スキーマ)
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
)
SELECT * FROM (
    SELECT '01_schema' AS migration,
           (to_regclass('public.players') IS NOT NULL
            AND to_regclass('public.seasons') IS NOT NULL
            AND to_regclass('public.bosses') IS NOT NULL
            AND to_regclass('public.attacks') IS NOT NULL) AS applied,
           '基本テーブル群 (players/seasons/bosses/attacks ほか)' AS what

    UNION ALL SELECT '02_rls',
        EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'public' AND tablename = 'players' AND policyname = 'anon_all'),
        'RLS: anon 全許可ポリシー (内輪運用の割り切り)'

    UNION ALL SELECT '03_seed_data',
        NULL,
        '初期シード — カタログから判定不可。players に運用データがあれば適用不要 (本番で再実行禁止)'

    UNION ALL SELECT '04_archived_column',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'players' AND column_name = 'archived'),
        'players.archived (メンバーのアーカイブ)'

    UNION ALL SELECT '05_test_season',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'seasons' AND column_name = 'is_test'),
        'seasons.is_test (テストシーズン)'

    UNION ALL SELECT '06_push_notifications_log',
        to_regclass('public.push_notifications_log') IS NOT NULL,
        'Push 送信ログテーブル'

    UNION ALL SELECT '07_nikke_characters_and_team_links',
        to_regclass('public.nikke_characters') IS NOT NULL,
        'キャラマスタ + attacks/player_damages.characters'

    UNION ALL SELECT '08_nikke_characters_icons',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'nikke_characters' AND column_name = 'icon_paths'),
        'nikke_characters.icon_paths (アイコン紐付け)'

    UNION ALL SELECT '09_drop_base_name',
        (to_regclass('public.nikke_characters') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM col WHERE table_name = 'nikke_characters' AND column_name = 'base_name')),
        'nikke_characters.base_name の削除 (無いこと が正)'

    UNION ALL SELECT '10_availability_hourly',
        EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'availability_time_slot_check'
                  -- 10 は制約を正規表現 CHECK (time_slot ~ '^h(...)$') で張り直す。
                  -- 'h23' の文字列は定義に現れないため、正規表現の署名で判定する
                  AND pg_get_constraintdef(oid) LIKE '%^h(%'),
        'availability を1時間刻み (h00〜h23) に移行'

    UNION ALL SELECT '11_finish_coordinations',
        to_regclass('public.finish_coordinations') IS NOT NULL,
        '締め凸オンライン協力テーブル'

    UNION ALL SELECT '12_finish_coord_status',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'finish_coordinations' AND column_name = 'status'),
        'finish_coordinations.status'

    UNION ALL SELECT '13_player_avatars',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'players' AND column_name = 'avatar_url'),
        'players.avatar_url / avatar_character'

    UNION ALL SELECT '14_avatar_storage_policies',
        EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'storage' AND tablename = 'objects'
                  AND policyname = 'Avatars: public read'),
        'Storage avatars バケットのポリシー (バケット自体は Dashboard で手動作成)'

    UNION ALL SELECT '15_player_strong_attrs',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'players' AND column_name = 'strong_attributes'),
        'players.strong_attributes (得意属性)'

    UNION ALL SELECT '16_finish_coord_practicing',
        EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'finish_coordinations_status_check'
                  AND pg_get_constraintdef(oid) LIKE '%practicing%'),
        'status に practicing (模擬中) を追加'

    UNION ALL SELECT '17_published_plans',
        to_regclass('public.published_plans') IS NOT NULL,
        '凸プラン配信 (📤)'

    UNION ALL SELECT '18_availability_prefs',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'players' AND column_name = 'flex_time'),
        'players.flex_time / notify_all_hours (⏳隙間型・🔔いつでも通知)'

    UNION ALL SELECT '19_activity_log',
        to_regclass('public.activity_log') IS NOT NULL,
        '詳細アクティビティログ'

    UNION ALL SELECT '20_bosses_updated_at',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'bosses' AND column_name = 'updated_at'),
        'bosses.updated_at (HP鮮度表示)'

    UNION ALL SELECT '21_player_damages_slots',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'player_damages' AND column_name = 'slot'),
        'player_damages.slot (1属性2編成)'

    UNION ALL SELECT '22_finish_requests',
        to_regclass('public.finish_requests') IS NOT NULL,
        '締め凸依頼ステータス (pending/accepted/declined)'

    UNION ALL SELECT '23_restore_helpers',
        to_regproc('public.restore_fix_sequences') IS NOT NULL,
        'バックアップ復元用 RPC (設定タブの復元機能に必須)'

    UNION ALL SELECT '24_nikke_burst',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'nikke_characters' AND column_name = 'burst'),
        'nikke_characters.burst (キャラのバースト区分 B1/B2/B3/BΛ)'

    UNION ALL SELECT '25_nikke_burst_alt',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'nikke_characters' AND column_name = 'burst_alt'),
        'nikke_characters.burst_alt (複数バースト対応キャラのサブバースト)'

    UNION ALL SELECT '26_season_meta_rpc',
        to_regproc('public.ops_update_season_meta') IS NOT NULL,
        'シーズン確認・編集の原子的保存 RPC (未適用でも非原子的フォールバックで動作)'

    UNION ALL SELECT '27_season_boss_edit_rpc',
        EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND p.proname = 'ops_update_season_meta' AND p.pronargs = 5),
        'シーズン編集 v2: ボスコード(属性)修正対応の5引数RPC (未適用でもコード変更のみ逐次フォールバック)'

    UNION ALL SELECT '23_restore_helpers (v2)',
        COALESCE(pg_get_functiondef(to_regprocedure('public.restore_fix_sequences()'))
                 LIKE '%published_plans%', false),
        '復元後の採番修正に published_plans が入っているか (2026-08-03 更新。旧定義なら再実行が必要)'

    UNION ALL SELECT '23_restore_helpers (v3)',
        COALESCE(pg_get_functiondef(to_regprocedure('public.restore_fix_sequences()'))
                 LIKE '%activity_log%', false)
        AND COALESCE(pg_get_functiondef(to_regprocedure('public.restore_fix_sequences()'))
                 LIKE '%finish_requests%', false),
        '復元後の採番修正に finish_requests / activity_log が入っているか (2026-08-31 更新。旧定義なら再実行が必要)'

    UNION ALL SELECT '28_plan_acks',
        EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'plan_acks'),
        'plan_acks (配信プランの「確認しました」— 未適用だとボタンが押せず更新通知も飛ばない)'

    UNION ALL SELECT '29_raid_event_notices',
        EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'raid_event_notices'),
        'raid_event_notices (撃破/レベル開放の通知の二重送信よけ — 未適用だと通知が出ない)'

    UNION ALL SELECT '30_player_damages_level',
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'player_damages'
                  AND column_name = 'boss_level'),
        'player_damages.boss_level (模擬の測定ボスレベル — 未適用だとレベル指定が保存できない)'

    UNION ALL SELECT '31_player_damages_levels',
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'player_damages'
                  AND column_name = 'levels'),
        'player_damages.levels (1スロット=1編成・レベル別測定値。未適用だとベスト測定1件に劣化)'

    UNION ALL SELECT '32_slots_back_to_2',
        EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'chk_player_damages_slot'
                  AND pg_get_constraintdef(oid) LIKE '%%2%%'
                  AND (pg_get_constraintdef(oid) NOT LIKE '%%3%%'
                       -- 55 で 1〜3 に広げたあとも true (55 は予約の loadout_slot も 1〜3 にするので、30 の 1〜3 とはそちらで見分ける)
                       OR EXISTS (SELECT 1 FROM pg_constraint c55
                                  WHERE c55.conrelid = to_regclass('public.plan_reservations') AND c55.contype = 'c'
                                    AND pg_get_constraintdef(c55.oid) LIKE '%loadout_slot%' AND pg_get_constraintdef(c55.oid) LIKE '%3%'))),
        'player_damages.slot を 1|2 に戻した (31でレベルが levels に入り 1スロット=1編成 になったため。55 で 1〜3 に広げたあとも true)'

    UNION ALL SELECT '33_nikke_test_origin',
        EXISTS (SELECT 1 FROM col WHERE table_name = 'nikke_characters' AND column_name = 'created_by_test_season_id'),
        'nikke_characters.created_by_test_season_id (テスト中の自動学習にタグ。未適用だとテスト終了の削除候補が全て既定OFF)'

    UNION ALL SELECT '34_nikke_verification',
        (SELECT COUNT(*) FROM col WHERE table_name = 'nikke_characters'
            AND column_name IN ('registered_by', 'verification_source', 'verified_by', 'verified_at')) = 4,
        'nikke_characters.registered_by / verification_source / verified_by / verified_at (手動登録の二者確認。未適用だと事前登録がエラーで止まり適用を案内する)'

    UNION ALL SELECT '35_player_damages_exclusion',
        (SELECT COUNT(*) FROM col WHERE table_name = 'player_damages'
            AND column_name IN ('excluded_at', 'excluded_by', 'excluded_reason')) = 3,
        'player_damages.excluded_at / excluded_by / excluded_reason (運営による模擬提出の除外。未適用だと 🧹除外がエラーで止まり適用を案内する — 読み取りは除外なしに劣化)'

    UNION ALL SELECT '36_finish_requests_level',
        (SELECT COUNT(*) FROM col WHERE table_name = 'finish_requests'
            AND column_name = 'raid_level') = 1,
        'finish_requests.raid_level (締め凸依頼をレベル単位に。未適用だと撃破・レベル進行で依頼が消えず、次のレベルの依頼と混ざって見える)'

    UNION ALL SELECT '37_availability_confirmations',
        to_regclass('public.availability_confirmations') IS NOT NULL
            AND (SELECT COUNT(*) FROM col WHERE table_name = 'availability_confirmations'
                AND column_name = 'slots_snapshot') = 1,
        'availability_confirmations テーブル + slots_snapshot 列 (今期の戦闘可能時間を本人が確認したか。未適用だと確認UIがエラーで止まる。列だけ未適用なら「確認後の付け替え」を見逃す)'

    UNION ALL SELECT '38_published_plans_freeze',
        (SELECT COUNT(*) FROM col WHERE table_name = 'published_plans'
            AND column_name IN ('frozen_at', 'frozen_by')) = 2,
        'published_plans.frozen_at / frozen_by (配信の「組み直し中」。未適用だと凍結操作がエラーで止まり適用を案内する — 表示は常に配信中に劣化)'

    UNION ALL SELECT '39_plan_reservations',
        (to_regclass('public.plan_reservations') IS NOT NULL
         AND to_regclass('public.plan_reservation_events') IS NOT NULL
         AND EXISTS (SELECT 1 FROM col WHERE table_name = 'attacks' AND column_name = 'reservation_id')
         -- ★ 引数まで指定して引くなら to_regprocedure。to_regproc は**関数名だけ**しか受け取らず、
         --   引数リスト付きの文字列は解釈できずに必ず NULL を返す = 適用済みでも「未適用」と出る
         --   (2026-09-10 に発覚。39/40 がずっと false と出ていた原因)
         AND to_regprocedure('public.reservation_set_status(bigint,text,text,text,text,bigint,jsonb,numeric)') IS NOT NULL),
        'plan_reservations / plan_reservation_events / attacks.reservation_id / reservation_set_status() (凸の予約。未適用だと予約の作成・承認がエラーで止まり適用を案内する)'

    UNION ALL SELECT '40_attack_with_reservation_rpc',
        -- ★ 同上。引数付きは to_regprocedure (to_regproc だと常に NULL = 常に「未適用」)
        to_regprocedure('public.report_attack(bigint,bigint,date,integer,text,bigint,integer,jsonb,bigint,boolean,text)') IS NOT NULL,
        'report_attack() (凸報告の採番・insert・残HP減算・予約の消し込みを1トランザクションで。未適用だと従来の3リクエスト方式に静かに劣化する)'

    UNION ALL SELECT '41_client_gate',
        (to_regclass('public.app_gate') IS NOT NULL
         AND EXISTS (SELECT 1 FROM col WHERE table_name = 'published_plans' AND column_name = 'plan_schema')),
        'app_gate / published_plans.plan_schema (互換ゲート。未適用だと誰も止めない = 従来どおり静かに素通りする)'

    UNION ALL SELECT '42_reservations_level_optional',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'plan_reservations' AND column_name = 'raid_level' AND is_nullable = 'YES')
        -- 索引は名前だけでなく定義まで見る (列と部分条件が違えば一意性が守られない)
        AND EXISTS (SELECT 1 FROM pg_indexes
                     WHERE schemaname = 'public' AND indexname = 'uq_plan_reservations_active_card'
                       AND indexdef LIKE '%UNIQUE%'
                       AND indexdef LIKE '%(season_id, player_id, boss_number, loadout_slot)%'
                       -- 部分条件は「生きている3状態」を全部含むこと (絞りすぎた索引を「適用済み」にしない)
                       AND indexdef LIKE '%WHERE%'
                       AND indexdef LIKE '%requested%' AND indexdef LIKE '%approved%' AND indexdef LIKE '%cancel_requested%'
                       -- ★ 3状態を含んでいても、さらに AND で絞られていたら一意性は守られない。
                       --   WHERE 以降に AND が無いことまで見る (Codex指摘 2026-09-09。正しい述語は
                       --   status IN (...) だけなので AND は現れない)
                       AND split_part(indexdef, ' WHERE ', 2) NOT LIKE '% AND %')
        AND to_regclass('public.uq_plan_reservations_active') IS NULL,
        '予約のレベルを任意に + 一意性を「誰が・ボス・編成枠」へ (未適用だとメンバーの申請が NOT NULL で弾かれる)'

    UNION ALL SELECT '43_member_growth',
        (to_regclass('public.member_growth') IS NOT NULL
         AND to_regclass('public.member_growth_status') IS NOT NULL
         AND EXISTS (SELECT 1 FROM col WHERE table_name = 'players' AND column_name = 'blabla_openid')
         -- 識別子の一意性は名前だけでなく定義まで見る (2人に同じ識別子が付くと他人の育成が別人に付く)
         AND EXISTS (SELECT 1 FROM pg_indexes
                      WHERE schemaname = 'public' AND indexname = 'uq_players_blabla_openid'
                        AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%blabla_openid%'
                        -- ★ 部分条件は**その列に掛かっているか**まで見る。WHERE と IS NOT NULL を
                        --   別々に探すと、別の列の条件でも「適用済み」と誤判定する (Codex指摘 2026-09-09)。
                        --   Postgres は述語を括弧付きで出すが、念のため両方の書き方を許す
                        --   末尾の % を付けない = 述語がここで終わっていること。付けると
                        --   「... IS NOT NULL AND 別条件」で**絞りすぎた索引**も適用済みになる
                        AND (indexdef LIKE '%WHERE (blabla_openid IS NOT NULL)'
                          OR indexdef LIKE '%WHERE blabla_openid IS NOT NULL'))
         -- 状態の綴りが固定されていること (private と error を混ぜると催促の相手を間違える)
         AND EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conname = 'member_growth_status_status_check'
                        AND pg_get_constraintdef(oid) LIKE '%no_openid%')),
        'ユニオンメンバーの育成スナップショット + 取り込み状態 + players.blabla_openid (未適用だと取り込みが丸ごと使えない)'

    UNION ALL SELECT '44_finish_offers',
        (EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'finish_requests' AND column_name = 'offer_id')
         AND EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_name = 'finish_requests' AND column_name = 'plan_key')
         AND EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_name = 'finish_requests' AND column_name = 'deadline_at')
         -- 同じ回・同じ案・同じ人の重複を止める一意索引まで見る
         -- (無いと「全員そろったか」を数えられなくなる)
         -- ★ 名前だけでなく定義まで見る (UNIQUE でない/列が違う同名索引を「適用済み」にしない)
         AND EXISTS (SELECT 1 FROM pg_indexes
                      WHERE schemaname = 'public' AND indexname = 'uq_finish_requests_offer_plan_player'
                        AND indexdef LIKE '%UNIQUE%'
                        AND indexdef LIKE '%(offer_id, plan_key, player_id)%'
                        -- 部分条件はここで終わっていること (AND で絞られていたら一意性が守られない)
                        AND (indexdef LIKE '%WHERE (offer_id IS NOT NULL)'
                          OR indexdef LIKE '%WHERE offer_id IS NOT NULL'))),
        '締め凸の複数案の同時打診 (未適用だと同時打診だけが使えない。1案の依頼は従来どおり動く)'

    UNION ALL SELECT '45_reservation_pins',
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'plan_reservations'
                  AND column_name = 'asked_at')
        AND EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'plan_reservations_status_check'
                      AND pg_get_constraintdef(oid) LIKE '%''pinned''%')
        AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_plan_reservations_pin_card'),
        '📌 運営の固定 (パズル盤 ③④。未適用だと運営が時間割に固定を置けないだけで、予約と算出は従来どおり動く)'

    UNION ALL SELECT '46_ops_roles',
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'players' AND column_name = 'ops_role')
        AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_players_ops_master')
        AND EXISTS (SELECT 1 FROM players WHERE ops_role = 'master'),
        '👑 運営担当 (master = ふるり / ops = 任命された人)。未適用だと全員が従来どおり 🛠 トグルで切り替える'

    UNION ALL SELECT '47_approval_counts_pins',
        EXISTS (SELECT 1 FROM pg_proc
                WHERE proname = 'plan_reservations_pin_check'
                  AND pg_get_functiondef(oid) LIKE '%NOT IN (''pinned'', ''approved'')%'),
        '約束 (approved) を作るときも 📌 を数える (未適用だと 📌 が 3 件ある人に締め凸の了承や承認で 4 件目の固定ができる。画面側の canApprove だけが守る)'

    UNION ALL SELECT '48_notify_test',
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'players' AND column_name = 'notify_test'),
        '🧪 テスト通知を受け取るか (未適用だとテスト通知は運営担当だけに届き、設定画面にスイッチが出ない)'

    UNION ALL SELECT '49_member_devices',
        EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'member_devices'),
        '📱 メンバーの端末の状態 (未適用だと端末の報告は捨てられ、運営は 許可/拒否・最後に開いた日時・版 を見られない)'

    UNION ALL SELECT '50_season_blocks_rpc',
        to_regproc('public.ops_set_season_blocks') IS NOT NULL,
        '🧱 レイド日のブロック (時間帯の区切り) をシーズンに原子的に保存する RPC (未適用でも「読んで混ぜて書く」で動く・同時編集に弱いだけ)'

    UNION ALL SELECT '51_season_member_input_rpc',
        to_regproc('public.ops_set_season_meta_key') IS NOT NULL,
        '🧱 メンバーの入力 (模擬の提出シート・凸の申請) を出すかをシーズンに保存する RPC (未適用でも「読んで混ぜて書く」で動く・同時編集に弱いだけ)'

    UNION ALL SELECT '52_attacks_confirmed',
        (SELECT COUNT(*) = 2 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'attacks' AND column_name IN ('confirmed_at', 'confirmed_by')),
        '✅ 凸報告の確認 (運営の ✓・attacks.confirmed_at / confirmed_by)。未適用でも一覧と印は出る・✓ だけ止まる'

    UNION ALL SELECT '53_block_counts',
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'availability_confirmations' AND column_name = 'block_counts'),
        '🧱 時間アンケートのブロックごとの凸数 (未適用だと凸数は保存されず、運営は希望を見られない・時間帯の確認は従来どおり)'

    UNION ALL SELECT '54_reservation_blocks',
        (SELECT COUNT(*) = 2 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'plan_reservations' AND column_name IN ('block_from', 'block_to'))
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plan_reservations_time_mode_check' AND pg_get_constraintdef(oid) LIKE '%block%')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_plan_reservations_time' AND pg_get_constraintdef(oid) LIKE '%block_from%')
        -- ★ 関数が無い環境でも名前解決エラーで 99 全体を止めない (to_regprocedure は無ければ NULL: Codex指摘)
        AND COALESCE((SELECT pg_get_functiondef(f) LIKE '%block_from%' FROM to_regprocedure('public.plan_reservations_status_via_rpc()') AS f WHERE f IS NOT NULL), false),
        '🧱 予約をブロックで (time_mode block + block_from / block_to・承認後の凍結)。未適用だとメンバーはブロックで申請できない (従来の時刻の予約は動く)'

    UNION ALL SELECT '55_player_damages_slots_3',
        EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'chk_player_damages_slot'
                  -- 55 は CHECK (slot IN (1, 2, 3))。32 (1, 2) の定義には 3 が現れない
                  AND pg_get_constraintdef(oid) LIKE '%3%')
        AND EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid = to_regclass('public.plan_reservations') AND contype = 'c'
                  AND pg_get_constraintdef(oid) LIKE '%loadout_slot%' AND pg_get_constraintdef(oid) LIKE '%3%'),
        '模擬の編成を 1 属性 3 つまで (player_damages.slot 1〜3・予約の loadout_slot も 1〜3)'
    UNION ALL SELECT '56_attack_done_tap',
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attacks' AND column_name = 'plan_key')
        AND to_regprocedure('public.mark_attack_done(bigint,bigint,date,integer,text,integer,jsonb,bigint,text,text,bigint,text)') IS NOT NULL
        AND to_regprocedure('public.publish_decided_plan(bigint,jsonb,bigint,text,integer,bigint)') IS NOT NULL
        AND to_regprocedure('public.restore_insert_published_plans(jsonb)') IS NOT NULL
        -- トリガーは published_plans に付いていて、ふだんのセッションで動くこと (O = 有効 / A = いつも。D = 無効・R = レプリカのときだけ)
        AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_published_plans_no_legacy_after_decision'
                       AND tgrelid = to_regclass('public.published_plans') AND tgenabled IN ('O', 'A'))
        AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_published_plans_no_rewrite'
                       AND tgrelid = to_regclass('public.published_plans') AND tgenabled IN ('O', 'A')),
        '✓ 凸しました (attacks.source / planned_damage_raw / plan_key・RPC mark_attack_done = ダメージ 0・HP を動かさない) と ✅ 決定の配信 (publish_decided_plan・決定のあとの従来の配信を拒むトリガー)。未適用だと ✓ と決定が止まる'
    UNION ALL SELECT '57_season_rules',
        -- 索引は seasons の is_active の一意・部分索引 (WHERE is_active) そのもの (pg_get_indexdef の文字列で丸ごと比べる: Codex 監査)
        COALESCE(pg_get_indexdef(to_regclass('public.uq_seasons_one_active'))
                 = 'CREATE UNIQUE INDEX uq_seasons_one_active ON public.seasons USING btree (is_active) WHERE is_active', false)
        -- 関数の中身 (順序つきの型): delete_season は 印を立てる → 消す → 印を外す / 2 つのトリガー関数は 印が 'on' なら通す → それ以外は断る
        AND COALESCE((SELECT pg_get_functiondef(f) LIKE '%PERFORM set_config(''app.season_delete'', ''on'', true);%DELETE FROM seasons WHERE id = p_season_id;%PERFORM set_config(''app.season_delete'', '''', true);%'
                      FROM to_regprocedure('public.delete_season(bigint)') AS f WHERE f IS NOT NULL), false)
        AND COALESCE((SELECT pg_get_functiondef(f) LIKE '%IF TG_OP = ''DELETE'' AND COALESCE(current_setting(''app.season_delete'', true), '''') = ''on'' THEN%RETURN OLD;%END IF;%RAISE EXCEPTION%'
                      FROM to_regprocedure('public.plan_reservation_events_append_only()') AS f WHERE f IS NOT NULL), false)
        AND COALESCE((SELECT pg_get_functiondef(f) LIKE '%IF COALESCE(current_setting(''app.season_delete'', true), '''') = ''on'' THEN%RETURN OLD;%END IF;%RAISE EXCEPTION%'
                      FROM to_regprocedure('public.seasons_delete_via_rpc()') AS f WHERE f IS NOT NULL), false)
        -- トリガーはその関数を BEFORE で呼び、ふだんのセッションで動くこと (O = 有効 / A = いつも)
        AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_plan_reservation_events_append_only' AND tgenabled IN ('O', 'A')
                       AND pg_get_triggerdef(oid) LIKE '%BEFORE DELETE OR UPDATE ON public.plan_reservation_events FOR EACH ROW EXECUTE FUNCTION plan_reservation_events_append_only()%')
        AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_seasons_delete_via_rpc' AND tgenabled IN ('O', 'A')
                       AND pg_get_triggerdef(oid) LIKE '%BEFORE DELETE ON public.seasons FOR EACH ROW EXECUTE FUNCTION seasons_delete_via_rpc()%'),
        'シーズンの決まり (アクティブは 1 つだけの一意索引・シーズンを消す RPC delete_season・予約の履歴の append-only と seasons の DELETE はその中だけ通す)。未適用だと予約のあるテストシーズンを 🧪 ✕ 終了 で消せない'

    UNION ALL SELECT '58_season_blocks_guard',
        COALESCE((SELECT pg_get_functiondef(f) LIKE '%availability_confirmations%' AND pg_get_functiondef(f) LIKE '%plan_reservations%'
                             AND pg_get_functiondef(f) LIKE '%plan->''decided''%' AND pg_get_functiondef(f) LIKE '%このシーズンのブロックは変えられません%'
                      FROM to_regprocedure('public.ops_set_season_blocks(bigint,jsonb)') AS f WHERE f IS NOT NULL), false),
        '🧱 ブロックの設定のガード (凸数の登録・ブロックの予約・決定があるシーズンは ops_set_season_blocks が断る)。未適用でも画面は読み取り専用にする (DB の断りが無いだけ)'

    UNION ALL SELECT '59_season_rebuild_minutes',
        COALESCE((SELECT pg_get_functiondef(f) LIKE '%NOT IN (''member_input'', ''rebuild_minutes'')%' AND pg_get_functiondef(f) LIKE '%rebuild_minutes は 0〜59 の整数か null です%'
                      FROM to_regprocedure('public.ops_set_season_meta_key(bigint,text,jsonb)') AS f WHERE f IS NOT NULL), false),
        '⏱ 再編成時間 (seasons.metadata.rebuild_minutes) を保存できる鍵の白リスト。未適用でも「読んで混ぜて書く」で保存できる (同時編集に弱いだけ)。51 を流し直すと false に戻る → 59 も流し直す'

    UNION ALL SELECT '60_build_drafts',
        EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'build_drafts'),
        '📝 🧱 組む の下書きの共有と開いているブロックの札 (未適用だと 🧮 の結果はその端末だけ・札も出ない — 組む・決定はいまのまま動く)'

    UNION ALL SELECT '61_attack_done_hp',
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'attacks' AND column_name = 'hp_applied_raw')
        AND to_regprocedure('public.undo_attack_done(bigint,text)') IS NOT NULL
        AND to_regprocedure('public.mark_attack_done(bigint,bigint,date,integer,text,integer,jsonb,bigint,text,text,bigint,text,bigint,text,bigint)') IS NOT NULL,
        '⚔️ ✓ 凸の記録の確かめ: 使ったキャラ・ダメージ・ボスの HP を ✓ と一緒に (未適用だと ✓ は予定の編成のまま・HP は動かさない — ✓ そのものは付けられる)'

    UNION ALL SELECT '(storage bucket)',
        EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'avatars'),
        'avatars バケット (Dashboard → Storage で手動作成)'

    UNION ALL SELECT '(edge functions)',
        NULL,
        'send-push / analyze-image (slug: dynamic-service) — SQLから判定不可。Dashboard → Edge Functions で確認'
) t
ORDER BY migration;
