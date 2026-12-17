-- ============================================================================
-- Group prayer cap (max 10 people) + 30-minute group cooldown
-- Branch: feat/group-prayer-cooldown-and-cap
--
-- ALREADY APPLIED IN PRODUCTION (run manually in the Supabase SQL editor on
-- 2026-12-17). This file mirrors that state so the repo matches the database;
-- it does NOT need to be run again. If it is run (e.g. on a fresh database) it is
-- idempotent.
--
-- NOTE: the trigger function below is reconstructed from the agreed behaviour.
-- If the production definition differs in wording, the live one is the source of
-- truth: compare with `SELECT pg_get_functiondef('public.enforce_group_prayer_rules'::regproc);`
-- before re-running this file against production.
--
-- Supersedes the 1..500 range from 20261217_participant_count.sql.
-- ============================================================================

-- 1) participant_count: 1..10 ("10+" in the UI is stored as 10)
UPDATE public.prayers SET participant_count = 10 WHERE participant_count > 10;

ALTER TABLE public.prayers DROP CONSTRAINT IF EXISTS prayers_participant_count_check;
ALTER TABLE public.prayers
  ADD CONSTRAINT prayers_participant_count_check
  CHECK (participant_count >= 1 AND participant_count <= 10);

-- 2) Indexes for the 30-minute group cooldown lookups
CREATE INDEX IF NOT EXISTS prayers_user_group_cooldown_idx
  ON public.prayers (user_id, started_at DESC)
  WHERE prayer_type = 'group';

CREATE INDEX IF NOT EXISTS prayers_session_group_cooldown_idx
  ON public.prayers (session_id, started_at DESC)
  WHERE prayer_type = 'group';

-- 3) BEFORE INSERT trigger:
--    * individual → participant_count = 1; group → participant_count capped at 10
--    * group: reject (P0001) if the same user_id (or session_id) already started a
--      group prayer in the last 30 minutes — regardless of is_active (early stop
--      does not reset the cooldown). /api/pray maps P0001 to HTTP 429.
CREATE OR REPLACE FUNCTION public.enforce_group_prayer_rules()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.prayer_type = 'group' THEN
    IF NEW.participant_count IS NULL OR NEW.participant_count < 1 THEN
      NEW.participant_count := 1;
    ELSIF NEW.participant_count > 10 THEN
      NEW.participant_count := 10;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.prayers p
      WHERE p.prayer_type = 'group'
        AND p.started_at >= NOW() - INTERVAL '30 minutes'
        AND (
          (NEW.user_id IS NOT NULL AND p.user_id = NEW.user_id)
          OR (NEW.session_id IS NOT NULL AND p.session_id = NEW.session_id)
        )
    ) THEN
      RAISE EXCEPTION 'Group prayer can be started once every 30 minutes'
        USING ERRCODE = 'P0001';
    END IF;
  ELSE
    NEW.participant_count := 1;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_group_prayer_rules ON public.prayers;
CREATE TRIGGER trg_enforce_group_prayer_rules
  BEFORE INSERT ON public.prayers
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_group_prayer_rules();
