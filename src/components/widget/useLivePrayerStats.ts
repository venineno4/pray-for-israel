"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/utils/supabaseClient";
import {
  addOptimisticPrayer,
  fetchLivePrayers,
  isStrongLight,
  type LiveCountryStat,
  type PrayerType,
} from "@/utils/livePrayers";

/**
 * Live "CURRENTLY PRAYING" stats for the widget.
 *
 * IMPORTANT: This uses the exact same query + aggregation as the main site's
 * `LiveDashboard` ("All Countries (Live)" view) — the shared `fetchLivePrayers`
 * in `src/utils/livePrayers.ts` — so the widget's "LIVE WATCHMEN ON MAP" number
 * is always identical to the main site's "Prayer Statistics → CURRENTLY PRAYING"
 * counter:
 *   - table `prayers`, `is_active = true`, not yet expired
 *     (10 min individual / 30 min group, timestamp based)
 *   - every live prayer counts with its people: SUM(participant_count)
 *     (individual = 1, group = the size entered; old / NULL rows = 1)
 *   - Palestine rows are excluded from the live feed
 *   - refreshed on every Supabase realtime change + every 30s
 */

const REFRESH_INTERVAL_MS = 30_000;

export interface LivePrayerStats {
  /** null until the first fetch resolves */
  count: number | null;
  /** Countries with at least one active prayer, sorted by count (desc) */
  activeCountries: string[];
  /** Per-country live count + whether a group prayer runs there */
  countries: LiveCountryStat[];
  /** Level-2 map light: 2+ prayers or any group prayer */
  strongCountries: string[];
  refresh: () => Promise<void>;
  /** Instantly reflect a just-started prayer before the server round-trip completes */
  applyOptimistic: (country: string | null, prayerType?: PrayerType, participants?: number) => void;
}

export function useLivePrayerStats(): LivePrayerStats {
  const [count, setCount] = useState<number | null>(null);
  const [countries, setCountries] = useState<LiveCountryStat[]>([]);
  const requestSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;

    const live = await fetchLivePrayers(supabase);

    // Ignore out-of-order responses (an older request finishing after a newer one)
    if (seq !== requestSeq.current) return;
    if (!live) return;

    setCount(live.total);
    setCountries(live.countries);
  }, []);

  const applyOptimistic = useCallback(
    (country: string | null, prayerType: PrayerType = "individual", participants = 1) => {
      const people = Math.max(1, participants);
      setCount((c) => (c ?? 0) + people);
      setCountries((list) => addOptimisticPrayer(list, country, prayerType, people));
    },
    []
  );

  useEffect(() => {
    refresh();

    const intervalId = setInterval(refresh, REFRESH_INTERVAL_MS);

    const channel = supabase
      .channel("widget_live_prayers_realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "prayers" }, () => {
        refresh();
      })
      .subscribe();

    // Browsers throttle timers in background tabs / offscreen iframes;
    // resync as soon as the widget becomes visible again.
    const onVisible = () => {
      if (document.visibilityState !== "hidden") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [refresh]);

  const activeCountries = useMemo(() => countries.map((c) => c.country), [countries]);
  const strongCountries = useMemo(
    () => countries.filter(isStrongLight).map((c) => c.country),
    [countries]
  );

  return { count, activeCountries, countries, strongCountries, refresh, applyOptimistic };
}
