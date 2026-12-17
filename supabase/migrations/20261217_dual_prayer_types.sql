-- ============================================================================
-- Dual prayer types: individual (10 min) + group (30 min)
-- Branch: feat/dual-prayer-buttons-and-widgets
--
-- Run ONCE in the Supabase SQL editor BEFORE testing the preview deployment.
--
-- 100% backward compatible with the current production code (main):
--   * new columns are additive; old clients don't send them
--   * old inserts get prayer_type = 'individual' and expires_at = now() + 10 min
--   * existing rows keep expires_at = NULL → the app falls back to
--     started_at + 10 min (exactly the current rule)
-- Safe to re-run (idempotent).
-- ============================================================================

-- 1) Prayer type
ALTER TABLE public.prayers
  ADD COLUMN IF NOT EXISTS prayer_type TEXT NOT NULL DEFAULT 'individual';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'prayers_prayer_type_check'
  ) THEN
    ALTER TABLE public.prayers
      ADD CONSTRAINT prayers_prayer_type_check
      CHECK (prayer_type IN ('individual', 'group'));
  END IF;
END $$;

-- 2) Expiry timestamp
-- Added WITHOUT a default first so existing rows stay NULL (a STABLE default like
-- now() would otherwise be stamped onto every existing row at ALTER time).
ALTER TABLE public.prayers
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- Default only for NEW rows (covers old clients that don't send expires_at).
ALTER TABLE public.prayers
  ALTER COLUMN expires_at SET DEFAULT (now() + INTERVAL '10 minutes');

-- 3) Index for the live query (is_active + started_at window)
CREATE INDEX IF NOT EXISTS prayers_live_idx
  ON public.prayers (is_active, started_at DESC);

-- 4) Optional server-side live aggregation (same rule as src/utils/livePrayers.ts):
--    per-country live count (+1 for every prayer, group or individual) + has_group.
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
    COUNT(p.id) AS count,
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
  ORDER BY count DESC;
END;
$$ LANGUAGE plpgsql STABLE;
