-- ============================================================================
-- Phase: ✓ 凸の記録の確かめ (2026-12-07 ふるり「凸報告するブロックを押した時に凸予定の編成とダメージをだして、
--   それに対して変更があるかどうかを確認するワンクッションが欲しい」・Q1〜Q3 は全部おすすめ・モック docs/凸の記録_確認モック_2026-12-07.html)
-- 運営が ⚔️ ✓ 凸の記録 の札を押す → 予定の 5 人とダメージを見て「予定どおり / 変更あり」→ ✓ の行に
--   実際に使った 5 人 (characters)・分かればダメージ (damage_raw)・ボスの HP の見込み (Q1) を 1 回で書く。
-- ============================================================================
-- 適用: Supabase Dashboard → SQL Editor で実行 (冪等・再実行安全)
-- 前提: supabase/56_attack_done_tap.sql (mark_attack_done)・20_bosses_updated_at.sql (bosses.updated_at)
--
--   attacks.hp_applied_raw  この ✓ でボスの HP を実際に減らした量 (取り消すときに戻す量)。NULL / 0 = 動かしていない
--   bosses の updated_at    ★ HP の列を書く更新でだけ進める (名前の編集では進めない)。✓ の見込みで減らしたときも進めない (HP の鮮度「HP更新 ○分前」は 🎯 で画像から合わせた時刻のまま)。
--                           pad.hp_soft = 'on' の印を立てたトランザクションの中の更新だけ。撃破 (0 にする) は事実なので進める
--   mark_attack_done        引数を 3 つ足した (p_damage_raw / p_hp_mode / p_hp_raw)。56 の 12 引数の版は消す
--                           (残すと 12 個の名前で呼んだときに 2 つが当てはまり、PostgREST がどちらも選べなくなる)。
--                           古い版のアプリは 12 個で呼ぶ → 足した 3 つは既定 (NULL) = 56 と同じ動き (ダメージ 0・HP を動かさない)
--   undo_attack_done        ✓ の取り消し: 行を消し、減らした HP を戻す (戻すのは、そのあと 🎯 で HP を合わせていない・レベルが変わっていないときだけ)
-- ============================================================================

SET lock_timeout = '3s';

ALTER TABLE attacks ADD COLUMN IF NOT EXISTS hp_applied_raw BIGINT;

-- bosses の updated_at: ✓ の見込み (pad.hp_soft) では進めない。ほかの表は 01 の set_updated_at のまま
CREATE OR REPLACE FUNCTION bosses_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    IF COALESCE(current_setting('pad.hp_soft', true), '') = 'on' THEN
        NEW.updated_at = OLD.updated_at;
    ELSE
        NEW.updated_at = NOW();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ★ HP の列 (remaining_hp_raw / total_hp_raw) を書く更新でだけ進める (UPDATE OF = SET に含まれていれば値が同じでも = 🎯 で「変わらない」を合わせた時刻も鮮度になる)。
--   ボス名の編集 (supabaseUpdateBossName・26 / 27 の名前) では進めない — 進めると「🎯 で HP を合わせた」と読まれ、✓ の HP の既定が OFF になり、
--   予定とのずれ (planGap) がその前の見込みの減りを「🎯 で確定済み」と数えた (Codex 監査 2026-12-07)
DROP TRIGGER IF EXISTS trg_bosses_updated_at ON bosses;
CREATE TRIGGER trg_bosses_updated_at
BEFORE UPDATE OF remaining_hp_raw, total_hp_raw ON bosses
FOR EACH ROW EXECUTE FUNCTION bosses_set_updated_at();

DROP FUNCTION IF EXISTS mark_attack_done(BIGINT, BIGINT, DATE, INT, TEXT, INT, JSONB, BIGINT, TEXT, TEXT, BIGINT, TEXT);

-- p_damage_raw = 実際のダメージ (変更ありで入れたときだけ)。NULL / 0 = 分からない (予定どおり)
-- p_hp_mode    = 'sub' (p_hp_raw だけ減らす・0 にはしない) / 'kill' (0 にする = 撃破) / NULL (動かさない)
--   ★ HP を動かすのは、いまの盤のレベルの凸で (Lv4 = HP 無限は除く)、ボスがまだ生きているときだけ。
--     'sub' で 0 以下になるなら動かさない (would_kill) — 見込みのダメージで 0 にすると、倒していないのに撃破の通知が全員に飛ぶ。撃破は 'kill' で明示する
--   戻り値の hp = { mode: 'sub'|'kill'|null, applied, after, note: 'lv4'|'level'|'noboss'|'dead'|'nodmg'|'would_kill'|null }
CREATE OR REPLACE FUNCTION mark_attack_done(
    p_season_id BIGINT,
    p_player_id BIGINT,
    p_attack_date DATE,
    p_boss_number INT,
    p_boss_code TEXT,
    p_level INT,
    p_characters JSONB,
    p_planned_damage_raw BIGINT,
    p_plan_key TEXT,
    p_source TEXT DEFAULT 'tap',
    p_reservation_id BIGINT DEFAULT NULL,
    p_actor TEXT DEFAULT NULL,
    p_damage_raw BIGINT DEFAULT NULL,
    p_hp_mode TEXT DEFAULT NULL,
    p_hp_raw BIGINT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
    v_num INT;
    v_attack attacks;
    v_res plan_reservations;
    v_res_to TEXT := NULL;
    v_hard_date DATE;
    v_cur_level INT;
    v_active INT := 0;
    v_done INT := 0;
    v_over INT := 0;
    v_at_risk BIGINT[] := '{}';
    v_boss bosses;
    v_amt BIGINT;
    v_hp_mode TEXT := NULL;
    v_hp_applied BIGINT := NULL;
    v_hp_after BIGINT := NULL;
    v_hp_note TEXT := NULL;
BEGIN
    IF p_source IS NULL OR p_source NOT IN ('tap', 'ops_tap') THEN
        RAISE EXCEPTION '✓ の種類が不正です' USING ERRCODE = 'check_violation';
    END IF;
    IF p_plan_key IS NULL OR length(p_plan_key) = 0 THEN
        RAISE EXCEPTION 'どの凸の ✓ か分かりません' USING ERRCODE = 'check_violation';
    END IF;
    IF p_boss_number IS NULL OR p_boss_number < 1 OR p_boss_number > 5 THEN
        RAISE EXCEPTION 'ボスの番号が不正です' USING ERRCODE = 'check_violation';
    END IF;
    IF p_hp_mode IS NOT NULL AND p_hp_mode NOT IN ('sub', 'kill') THEN
        RAISE EXCEPTION 'HP の動かし方が不正です' USING ERRCODE = 'check_violation';
    END IF;
    -- ★ report_attack と同じ鍵で同じ人の凸を直列化する (採番の衝突・二重押し)
    PERFORM pg_advisory_xact_lock(hashtextextended('attack:' || p_season_id || ':' || p_player_id, 0));

    -- 二重押し: 同じ凸の ✓ がもうあれば、その行を返す (2 つ目を作らない・HP も動かさない)
    SELECT * INTO v_attack FROM attacks
     WHERE season_id = p_season_id AND player_id = p_player_id AND attack_date = p_attack_date AND plan_key = p_plan_key
     LIMIT 1;
    IF FOUND THEN
        RETURN jsonb_build_object('id', v_attack.id, 'attack_number', v_attack.attack_number, 'already', true, 'reservation', NULL,
                                  'hp', jsonb_build_object('mode', NULL, 'applied', 0, 'after', NULL, 'note', 'already'));
    END IF;

    -- ★ 残凸の見張り (report_attack = 40 と同じ)。凸は拒まない — ゲームの中ではもう起きた事実で、記録を拒むと凸が消える。
    --   代わりに「守れなくなる予約」(生きている予約 + 済んだ凸 + この凸 が 3 を超えるぶん・新しい順) を返し、運営が解除する (S4 Codex 監査 C)
    SELECT hard_date, current_level INTO v_hard_date, v_cur_level FROM seasons WHERE id = p_season_id;
    SELECT COUNT(*) INTO v_active FROM plan_reservations
     WHERE season_id = p_season_id AND player_id = p_player_id
       AND status IN ('requested', 'approved', 'cancel_requested')
       AND (p_reservation_id IS NULL OR id <> p_reservation_id);
    SELECT COUNT(*) INTO v_done FROM attacks
     WHERE season_id = p_season_id AND player_id = p_player_id
       AND (v_hard_date IS NULL OR attack_date = v_hard_date);
    v_over := GREATEST(0, (v_active + v_done + 1) - 3);
    IF v_over > 0 THEN
        SELECT COALESCE(array_agg(id ORDER BY requested_at DESC, id DESC), '{}') INTO v_at_risk
          FROM (SELECT id, requested_at FROM plan_reservations
                 WHERE season_id = p_season_id AND player_id = p_player_id
                   AND status IN ('requested', 'approved', 'cancel_requested')
                   AND (p_reservation_id IS NULL OR id <> p_reservation_id)
                 ORDER BY requested_at DESC, id DESC
                 LIMIT v_over) q;
    END IF;

    SELECT COALESCE(MIN(n), 0) INTO v_num FROM generate_series(1, 3) AS n
     WHERE NOT EXISTS (
         SELECT 1 FROM attacks a
          WHERE a.season_id = p_season_id AND a.player_id = p_player_id
            AND a.attack_date = p_attack_date AND a.attack_number = n);
    IF v_num = 0 THEN
        RAISE EXCEPTION '既に3凸済みです' USING ERRCODE = 'check_violation';
    END IF;

    -- 駒: 同じ人・同じシーズン・同じボスの 📌 / 約束だけ
    IF p_reservation_id IS NOT NULL THEN
        SELECT * INTO v_res FROM plan_reservations WHERE id = p_reservation_id FOR UPDATE;
        IF FOUND AND v_res.player_id = p_player_id AND v_res.season_id = p_season_id AND v_res.boss_number = p_boss_number THEN
            IF v_res.status = 'pinned' THEN v_res_to := 'released';
            ELSIF v_res.status = 'approved' OR (v_res.status = 'cancel_requested' AND v_res.approved_at IS NOT NULL) THEN v_res_to := 'fulfilled';
            END IF;
        END IF;
    END IF;

    -- ボスの HP (Q1)。ボスの行をロックして、いまの残りで決め直す (画面が見ていた残りは古いことがある)
    IF p_hp_mode IS NOT NULL THEN
        IF COALESCE(p_level, 1) >= 4 THEN
            v_hp_note := 'lv4';
        ELSIF COALESCE(v_cur_level, 1) <> COALESCE(p_level, 1) THEN
            v_hp_note := 'level';
        ELSE
            SELECT * INTO v_boss FROM bosses WHERE season_id = p_season_id AND boss_number = p_boss_number FOR UPDATE;
            IF NOT FOUND OR COALESCE(v_boss.total_hp_raw, 0) <= 0 THEN
                v_hp_note := 'noboss';
            ELSIF COALESCE(v_boss.remaining_hp_raw, 0) <= 0 THEN
                v_hp_note := 'dead';
                v_hp_after := 0;
            ELSIF p_hp_mode = 'kill' THEN
                -- 撃破は事実なので updated_at も進める (印を立てない)
                UPDATE bosses SET remaining_hp_raw = 0 WHERE season_id = v_boss.season_id AND boss_number = v_boss.boss_number;
                v_hp_mode := 'kill';
                v_hp_applied := v_boss.remaining_hp_raw;
                v_hp_after := 0;
            ELSE
                v_amt := GREATEST(0, COALESCE(p_hp_raw, 0));
                IF v_amt <= 0 THEN
                    v_hp_note := 'nodmg';
                    v_hp_after := v_boss.remaining_hp_raw;
                ELSIF v_boss.remaining_hp_raw - v_amt <= 0 THEN
                    v_hp_note := 'would_kill';
                    v_hp_after := v_boss.remaining_hp_raw;
                ELSE
                    PERFORM set_config('pad.hp_soft', 'on', true);
                    UPDATE bosses SET remaining_hp_raw = v_boss.remaining_hp_raw - v_amt WHERE season_id = v_boss.season_id AND boss_number = v_boss.boss_number;
                    PERFORM set_config('pad.hp_soft', '', true);
                    v_hp_mode := 'sub';
                    v_hp_applied := v_amt;
                    v_hp_after := v_boss.remaining_hp_raw - v_amt;
                END IF;
            END IF;
        END IF;
    END IF;

    -- ダメージは分かったときだけ (変更あり)。予定のダメージは planned_damage_raw に。使った 5 人は characters に
    INSERT INTO attacks (season_id, player_id, attack_date, boss_number, boss_code,
                         damage_raw, attack_number, level, characters, reservation_id,
                         source, planned_damage_raw, plan_key, hp_applied_raw)
    VALUES (p_season_id, p_player_id, p_attack_date, p_boss_number, p_boss_code,
            GREATEST(0, COALESCE(p_damage_raw, 0)), v_num, COALESCE(p_level, 1), COALESCE(p_characters, '[]'::jsonb),
            CASE WHEN v_res_to = 'fulfilled' THEN p_reservation_id ELSE NULL END,
            p_source, GREATEST(0, COALESCE(p_planned_damage_raw, 0)), p_plan_key, v_hp_applied)
    RETURNING * INTO v_attack;

    IF v_res_to IS NOT NULL THEN
        PERFORM set_config('app.reservation_rpc', 'on', true);
        UPDATE plan_reservations
           SET status = v_res_to, release_reason = 'fulfilled', updated_at = NOW()
         WHERE id = p_reservation_id;
        INSERT INTO plan_reservation_events (reservation_id, from_status, to_status, actor_name, reason)
        VALUES (p_reservation_id, v_res.status, v_res_to, p_actor, '✓ 凸しました により実行済み');
    END IF;

    RETURN jsonb_build_object('id', v_attack.id, 'attack_number', v_attack.attack_number, 'already', false, 'reservation', v_res_to,
                              'over_capacity', v_over, 'reservations_at_risk', to_jsonb(v_at_risk),
                              'hp', jsonb_build_object('mode', v_hp_mode, 'applied', COALESCE(v_hp_applied, 0), 'after', v_hp_after, 'note', v_hp_note));
END;
$$ LANGUAGE plpgsql;

GRANT EXECUTE ON FUNCTION mark_attack_done(BIGINT, BIGINT, DATE, INT, TEXT, INT, JSONB, BIGINT, TEXT, TEXT, BIGINT, TEXT, BIGINT, TEXT, BIGINT)
    TO anon, authenticated;

-- ✓ の取り消し: 行を消し、この ✓ で減らした HP (hp_applied_raw) を戻す。
--   ★ 戻すのは、✓ のあとに 🎯 で HP を合わせていない (bosses.updated_at が ✓ の時刻より前) かつ レベルが変わっていないときだけ。
--     合わせたあとに戻すと、画像で合わせた正しい値に古い見込みを足し戻してしまう
--   戻り値 = { deleted, restored (戻した量), after, note: 'gone' | 'hp_newer' | 'level' | 'noboss' | null }
--   ✓ の行 (source あり) だけ。数字の報告 (source なし) は従来どおり supabase-client.js の supabaseDeleteAttack が消す
CREATE OR REPLACE FUNCTION undo_attack_done(p_attack_id BIGINT, p_actor TEXT DEFAULT NULL) RETURNS JSONB AS $$
DECLARE
    v_attack attacks;
    v_boss bosses;
    v_cur_level INT;
    v_restored BIGINT := 0;
    v_after BIGINT := NULL;
    v_note TEXT := NULL;
BEGIN
    SELECT * INTO v_attack FROM attacks WHERE id = p_attack_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('deleted', false, 'restored', 0, 'after', NULL, 'note', 'gone');
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('attack:' || v_attack.season_id || ':' || v_attack.player_id, 0));
    SELECT * INTO v_attack FROM attacks WHERE id = p_attack_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('deleted', false, 'restored', 0, 'after', NULL, 'note', 'gone');
    END IF;
    IF v_attack.source IS NULL THEN
        RAISE EXCEPTION 'この凸は ✓ の記録ではありません' USING ERRCODE = 'check_violation';
    END IF;

    IF COALESCE(v_attack.hp_applied_raw, 0) > 0 THEN
        SELECT current_level INTO v_cur_level FROM seasons WHERE id = v_attack.season_id;
        SELECT * INTO v_boss FROM bosses WHERE season_id = v_attack.season_id AND boss_number = v_attack.boss_number FOR UPDATE;
        IF NOT FOUND OR COALESCE(v_boss.total_hp_raw, 0) <= 0 THEN
            v_note := 'noboss';
        ELSIF COALESCE(v_cur_level, 1) <> COALESCE(v_attack.level, 1) THEN
            v_note := 'level';
        ELSIF v_boss.updated_at > v_attack.reported_at THEN
            v_note := 'hp_newer';
            v_after := v_boss.remaining_hp_raw;
        ELSE
            v_after := LEAST(v_boss.total_hp_raw, COALESCE(v_boss.remaining_hp_raw, 0) + v_attack.hp_applied_raw);
            v_restored := v_after - COALESCE(v_boss.remaining_hp_raw, 0);
            -- 戻すのも見込み (HP の鮮度は進めない)
            PERFORM set_config('pad.hp_soft', 'on', true);
            UPDATE bosses SET remaining_hp_raw = v_after WHERE season_id = v_boss.season_id AND boss_number = v_boss.boss_number;
            PERFORM set_config('pad.hp_soft', '', true);
        END IF;
    END IF;

    DELETE FROM attacks WHERE id = p_attack_id;
    RETURN jsonb_build_object('deleted', true, 'restored', v_restored, 'after', v_after, 'note', v_note);
END;
$$ LANGUAGE plpgsql;

GRANT EXECUTE ON FUNCTION undo_attack_done(BIGINT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
