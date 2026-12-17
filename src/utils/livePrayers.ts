/**
 * Shared live-prayer logic for the main site and the embeddable widgets.
 *
 * Two prayer types:
 *   - individual → 10 minutes (the original "Click & Pray")
 *   - group      → 30 minutes ("Group & Pray")
 *
 * A prayer row is "live" while `is_active = true` and its expiry is in the future.
 * The expiry is read from the `expires_at` column; rows without it (inserted by
 * older clients, or before the DB migration) fall back to
 * `started_at + duration(prayer_type)` — i.e. the original 10-minute rule.
 * Expiry is purely timestamp based, so a prayer keeps glowing on the map while
 * the phone screen is locked or the tab is closed.
 *
 * COUNTING RULE: every live row counts exactly +1 — a group prayer is counted
 * exactly like an individual one in every public counter.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export type PrayerType = "individual" | "group";

export const PRAYER_DURATION_MIN: Record<PrayerType, 10 | 30> = {
  individual: 10,
  group: 30,
};

export const PRAYER_DURATION_MS: Record<PrayerType, number> = {
  individual: PRAYER_DURATION_MIN.individual * 60 * 1000,
  group: PRAYER_DURATION_MIN.group * 60 * 1000,
};

/** Longest possible prayer — the look-back window for live queries. */
export const MAX_PRAYER_DURATION_MS = PRAYER_DURATION_MS.group;

export function normalizePrayerType(value: unknown): PrayerType {
  return value === "group" ? "group" : "individual";
}

export interface LivePrayerRow {
  country: string | null;
  started_at?: string | null;
  prayer_type?: string | null;
  expires_at?: string | null;
}

/** Expiry timestamp (ms) of a prayer row — `expires_at`, else `started_at + duration`. */
export function getRowExpiry(row: LivePrayerRow): number {
  if (row.expires_at) {
    const t = Date.parse(row.expires_at);
    if (!isNaN(t)) return t;
  }
  const started = row.started_at ? Date.parse(row.started_at) : NaN;
  if (isNaN(started)) return 0;
  return started + PRAYER_DURATION_MS[normalizePrayerType(row.prayer_type)];
}

export interface LiveCountryStat {
  country: string;
  /** Number of live prayers (individual + group, each +1) */
  count: number;
  /** True if at least one live group prayer runs in this country */
  has_group: boolean;
}

export interface LiveAggregate {
  total: number;
  /** Sorted by count (desc) */
  countries: LiveCountryStat[];
}

/** Level-2 ("stronger") light: 2+ prayers, or any group prayer. */
export function isStrongLight(stat: Pick<LiveCountryStat, "count" | "has_group">): boolean {
  return stat.count >= 2 || stat.has_group === true;
}

function isExcludedCountry(country: string | null | undefined): boolean {
  // Palestine rows are excluded from the live feed (unchanged rule)
  return !country || country.toLowerCase().includes("palestine") || country === "PS";
}

export function aggregateLivePrayers(rows: LivePrayerRow[], now = Date.now()): LiveAggregate {
  const map = new Map<string, LiveCountryStat>();
  let total = 0;
  for (const row of rows) {
    if (isExcludedCountry(row.country)) continue;
    if (getRowExpiry(row) <= now) continue;
    const country = row.country as string;
    const entry = map.get(country) || { country, count: 0, has_group: false };
    entry.count += 1;
    if (normalizePrayerType(row.prayer_type) === "group") entry.has_group = true;
    map.set(country, entry);
    total += 1;
  }
  const countries = Array.from(map.values()).sort((a, b) => b.count - a.count);
  return { total, countries };
}

// --- Backward compatibility with a database that has not been migrated yet ---
// If the `prayer_type` / `expires_at` columns don't exist, fall back to the legacy
// query (every row is treated as a 10-minute individual prayer).
let legacySchema = false;

export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("prayer_type") || msg.includes("expires_at");
}

/**
 * Fetch the live (non-expired, active) prayers and aggregate them per country.
 * Returns null on error (callers keep their previous state).
 */
export async function fetchLivePrayers(
  client: SupabaseClient,
  opts: { country?: string } = {}
): Promise<LiveAggregate | null> {
  const run = (legacy: boolean) => {
    const since = new Date(
      Date.now() - (legacy ? PRAYER_DURATION_MS.individual : MAX_PRAYER_DURATION_MS)
    ).toISOString();
    let query = client
      .from("prayers")
      .select(legacy ? "country, started_at" : "country, started_at, prayer_type, expires_at")
      .gte("started_at", since)
      .eq("is_active", true);
    if (opts.country) query = query.eq("country", opts.country);
    return query;
  };

  let { data, error } = await run(legacySchema);
  if (error && !legacySchema && isMissingColumnError(error)) {
    console.warn("[livePrayers] prayer_type/expires_at columns missing — using legacy 10-minute query");
    legacySchema = true;
    ({ data, error } = await run(true));
  }
  if (error || !data) return null;
  return aggregateLivePrayers(data as unknown as LivePrayerRow[]);
}

/** Optimistically add a just-started prayer to an aggregate. */
export function addOptimisticPrayer(agg: LiveCountryStat[], country: string, type: PrayerType): LiveCountryStat[] {
  let found = false;
  const next = agg.map((s) => {
    if (s.country !== country) return s;
    found = true;
    return { ...s, count: s.count + 1, has_group: s.has_group || type === "group" };
  });
  if (!found) next.unshift({ country, count: 1, has_group: type === "group" });
  return next.sort((a, b) => b.count - a.count);
}

/** mm:ss countdown */
export function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
