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
  participant_count?: number | null;
}

/** Group size limits (individual prayers are always 1 person). "10+" is stored as 10. */
export const MIN_GROUP_PARTICIPANTS = 2;
export const MAX_PARTICIPANTS = 10;
/** Selectable group sizes: 2…9 and 10 (shown as "10+"). */
export const GROUP_SIZE_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export function formatGroupSize(n: number): string {
  return n >= MAX_PARTICIPANTS ? `${MAX_PARTICIPANTS}+` : String(n);
}

/** Number of people a prayer row represents — old / NULL / invalid rows count as 1. */
export function getRowParticipants(row: Pick<LivePrayerRow, "participant_count">): number {
  const n = Number(row.participant_count);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_PARTICIPANTS, Math.floor(n));
}

/** Client-side normalisation: individual → 1, group → clamp to [2, 10] (default 2). */
export function normalizeParticipantCount(type: PrayerType, value: unknown): number {
  if (type !== "group") return 1;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return MIN_GROUP_PARTICIPANTS;
  return Math.min(MAX_PARTICIPANTS, Math.max(MIN_GROUP_PARTICIPANTS, n));
}

/**
 * Strict server-side validation: individual → 1 (whatever was sent);
 * group → an integer 2..10, otherwise null (→ 400).
 */
export function validateParticipantCount(type: PrayerType, value: unknown): number | null {
  if (type !== "group") return 1;
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < MIN_GROUP_PARTICIPANTS || value > MAX_PARTICIPANTS) return null;
  return value;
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
  /** Number of people currently praying: SUM(participant_count) — individual = 1, group = its size */
  count: number;
  /** True if at least one live group prayer runs in this country */
  has_group: boolean;
}

export interface LiveAggregate {
  /** SUM(participant_count) of all live prayers */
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
  return !!country && (country.toLowerCase().includes("palestine") || country === "PS");
}

export function aggregateLivePrayers(rows: LivePrayerRow[], now = Date.now()): LiveAggregate {
  const map = new Map<string, LiveCountryStat>();
  let total = 0;
  for (const row of rows) {
    if (isExcludedCountry(row.country)) continue;
    if (getRowExpiry(row) <= now) continue;
    const people = getRowParticipants(row);
    total += people;
    // Unknown country (server couldn't resolve the IP) → counts in the global total only
    if (!row.country) continue;
    const country = row.country;
    const entry = map.get(country) || { country, count: 0, has_group: false };
    entry.count += people;
    if (normalizePrayerType(row.prayer_type) === "group") entry.has_group = true;
    map.set(country, entry);
  }
  const countries = Array.from(map.values()).sort((a, b) => b.count - a.count);
  return { total, countries };
}

// --- Backward compatibility with a database that has not been (fully) migrated ---
// Tiered: full schema → without participant_count (everyone counts 1) → legacy
// (no prayer_type / expires_at: every row is a 10-minute individual prayer).
const LIVE_SELECTS = [
  "country, started_at, prayer_type, expires_at, participant_count",
  "country, started_at, prayer_type, expires_at",
  "country, started_at",
] as const;
let liveSelectLevel = 0;

export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  // Any other explicit error code (e.g. P0001 from the group-cooldown trigger) is NOT a
  // missing column — never fall back to an insert without prayer_type for those.
  if (error.code) return false;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("prayer_type") || msg.includes("expires_at") || msg.includes("participant_count") || msg.includes("ip_hash");
}

/**
 * Fetch the live (non-expired, active) prayers and aggregate them per country.
 * Returns null on error (callers keep their previous state).
 */
export async function fetchLivePrayers(
  client: SupabaseClient,
  opts: { country?: string } = {}
): Promise<LiveAggregate | null> {
  const run = (level: number) => {
    const legacy = level >= LIVE_SELECTS.length - 1;
    const since = new Date(
      Date.now() - (legacy ? PRAYER_DURATION_MS.individual : MAX_PRAYER_DURATION_MS)
    ).toISOString();
    let query = client
      .from("prayers")
      .select(LIVE_SELECTS[level])
      .gte("started_at", since)
      .eq("is_active", true);
    if (opts.country) query = query.eq("country", opts.country);
    return query;
  };

  let { data, error } = await run(liveSelectLevel);
  while (error && liveSelectLevel < LIVE_SELECTS.length - 1 && isMissingColumnError(error)) {
    liveSelectLevel += 1;
    console.warn(`[livePrayers] column missing — falling back to: ${LIVE_SELECTS[liveSelectLevel]}`);
    ({ data, error } = await run(liveSelectLevel));
  }
  if (error || !data) return null;
  return aggregateLivePrayers(data as unknown as LivePrayerRow[]);
}

/** Optimistically add a just-started prayer to an aggregate. */
export function addOptimisticPrayer(
  agg: LiveCountryStat[],
  country: string | null,
  type: PrayerType,
  participants = 1
): LiveCountryStat[] {
  const people = Math.max(1, participants);
  if (!country) return agg; // unknown country: global total only
  let found = false;
  const next = agg.map((s) => {
    if (s.country !== country) return s;
    found = true;
    return { ...s, count: s.count + people, has_group: s.has_group || type === "group" };
  });
  if (!found) next.unshift({ country, count: people, has_group: type === "group" });
  return next.sort((a, b) => b.count - a.count);
}

/** mm:ss countdown */
export function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
