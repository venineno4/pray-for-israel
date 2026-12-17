-- ============================================================================
-- Network-level group cooldown: ip_hash
-- Branch: feat/auto-country-and-ip-cooldown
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
-- Supersedes the trigger function from 20261217_group_cap_and_cooldown.sql.
-- ============================================================================

-- 1) ip_hash: HMAC-SHA256 of the client IP, computed in /api/pray with a server-side
--    secret (IP_HASH_SALT, else SUPABASE_SERVICE_ROLE_KEY). Raw IPs are never stored.
ALTER TABLE public.prayers
  ADD COLUMN IF NOT EXISTS ip_hash TEXT;

-- 2) Index for the 30-minute group cooldown lookup by network
CREATE INDEX IF NOT EXISTS prayers_ip_group_cooldown_idx
  ON public.prayers (ip_hash, started_at DESC)
  WHERE prayer_type = 'group';

-- 3) BEFORE INSERT trigger (now also checks ip_hash):
--    * individual → participant_count = 1; group → participant_count capped at 10
--    * group: reject (P0001) if the same user_id, session_id OR ip_hash already started a
--      group prayer in the last 30 minutes — regardless of is_active (early stop does
--      not reset the cooldown). /api/pray maps P0001 to HTTP 429.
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
          OR (NEW.ip_hash IS NOT NULL AND p.ip_hash = NEW.ip_hash)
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

-- OPTIONAL (not applied): speeds up the individual-prayer spam filter in /api/pray
-- (max 10 individual starts per ip_hash per 10 minutes). The filter works without it.
-- CREATE INDEX IF NOT EXISTS prayers_ip_individual_recent_idx
--   ON public.prayers (ip_hash, started_at DESC)
--   WHERE prayer_type = 'individual';
