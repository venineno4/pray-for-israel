-- ============================================================================
-- Group size: participant_count
-- Branch: feat/dual-prayer-buttons-and-widgets
--
-- Supplement to 20261217_dual_prayer_types.sql (already applied).
-- Run ONCE in the Supabase SQL editor. Safe to re-run (idempotent).
--
-- Backward compatible:
--   * existing rows and inserts from older clients get participant_count = 1
--   * the app treats a missing / NULL value as 1 as well
--
-- NOTE: the 1..500 range below was later narrowed to 1..10 (+ group cooldown
-- trigger) by 20261217_group_cap_and_cooldown.sql. Re-running this file does not
-- widen it again (the constraint is only added if it doesn't exist yet).
-- ============================================================================

-- 1) Column: individual = 1, group = 2..500 (validated by /api/pray)
--    (A constant default is applied to existing rows instantly, without a table rewrite.)
ALTER TABLE public.prayers
  ADD COLUMN IF NOT EXISTS participant_count INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'prayers_participant_count_check'
  ) THEN
    ALTER TABLE public.prayers
      ADD CONSTRAINT prayers_participant_count_check
      CHECK (participant_count >= 1 AND participant_count <= 500);
  END IF;
END $$;

-- 2) Live per-country stats: count = SUM(participant_count) (same rule as
--    src/utils/livePrayers.ts). Same signature as before → CREATE OR REPLACE is enough.
--    (Positional ORDER BY avoids PL/pgSQL ambiguity between output columns and aliases.)
CREATE OR REPLACE FUNCTION public.get_live_country_stats()
RETURNS TABLE (
  country TEXT,
  count BIGINT,
  has_group BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.country,
    SUM(COALESCE(p.participant_count, 1))::BIGINT AS count,
    BOOL_OR(p.prayer_type = 'group') AS has_group
  FROM public.prayers p
  WHERE p.is_active = TRUE
    AND p.started_at >= NOW() - INTERVAL '30 minutes'
    AND COALESCE(
          p.expires_at,
          p.started_at + CASE WHEN p.prayer_type = 'group'
                              THEN INTERVAL '30 minutes'
                              ELSE INTERVAL '10 minutes' END
        ) > NOW()
    AND p.country IS NOT NULL
    AND p.country <> 'PS'
    AND LOWER(p.country) NOT LIKE '%palestine%'
  GROUP BY p.country
  ORDER BY 2 DESC;
END;
$$ LANGUAGE plpgsql STABLE;

-- 3) Historical stats RPCs (from update_rpc.sql) — now group-size aware.
--    The site currently aggregates history in the browser (LiveDashboard.tsx) with the
--    same rule; these keep the RPCs consistent for any other consumer.
--    total_prayers  = SUM(participant_count)
--    unique_prayers = per session_id its participant_count, summed
--                     (previously COUNT(DISTINCT session_id))
CREATE OR REPLACE FUNCTION public.get_prayer_stats(interval_hours INT)
RETURNS TABLE (
  total_prayers BIGINT,
  unique_prayers BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH per_session AS (
    SELECT
      p.session_id,
      SUM(COALESCE(p.participant_count, 1)) AS people_total,
      MAX(COALESCE(p.participant_count, 1)) AS people_max
    FROM public.prayers p
    WHERE p.started_at >= NOW() - (interval_hours || ' hours')::interval
    GROUP BY p.session_id
  )
  SELECT
    COALESCE(SUM(people_total), 0)::BIGINT AS total_prayers,
    COALESCE(SUM(people_max), 0)::BIGINT AS unique_prayers
  FROM per_session;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.get_country_stats(interval_hours INT)
RETURNS TABLE (
  country TEXT,
  total_prayers BIGINT,
  unique_prayers BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH per_session AS (
    SELECT
      p.country,
      p.session_id,
      SUM(COALESCE(p.participant_count, 1)) AS people_total,
      MAX(COALESCE(p.participant_count, 1)) AS people_max
    FROM public.prayers p
    WHERE p.started_at >= NOW() - (interval_hours || ' hours')::interval
    GROUP BY p.country, p.session_id
  )
  SELECT
    ps.country,
    SUM(ps.people_total)::BIGINT AS total_prayers,
    SUM(ps.people_max)::BIGINT AS unique_prayers
  FROM per_session ps
  GROUP BY ps.country
  ORDER BY 3 DESC, 2 DESC;
END;
$$ LANGUAGE plpgsql;
