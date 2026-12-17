/**
 * Group-prayer cooldown (one WE PRAY per device every 30 minutes — also after an
 * early "Tap to stop").
 *
 * Client side the cooldown end is kept in storage under `pfi_group_cooldown_until`
 * (localStorage on the main site, safeStorage in the widgets). It is written when a
 * group prayer starts successfully (or when /api/pray answers 429 with
 * `cooldown_until`) and is deliberately NOT cleared when the prayer is stopped.
 * The server (/api/pray + the DB trigger) enforces the same rule by user_id.
 */

export const GROUP_COOLDOWN_MS = 30 * 60 * 1000;
export const GROUP_COOLDOWN_KEY = "pfi_group_cooldown_until";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Cooldown end (ms) if still running, else null (expired entries are removed). */
export function readGroupCooldownUntil(storage: StorageLike): number | null {
  try {
    const raw = storage.getItem(GROUP_COOLDOWN_KEY);
    if (!raw) return null;
    const until = Number(raw);
    if (Number.isFinite(until) && until > Date.now()) return until;
    storage.removeItem(GROUP_COOLDOWN_KEY);
  } catch {
    /* storage unavailable */
  }
  return null;
}

export function writeGroupCooldownUntil(storage: StorageLike, until: number): void {
  try {
    const current = Number(storage.getItem(GROUP_COOLDOWN_KEY));
    // Never shorten an existing cooldown
    const value = Number.isFinite(current) && current > until ? current : until;
    storage.setItem(GROUP_COOLDOWN_KEY, String(Math.round(value)));
  } catch {
    /* storage unavailable */
  }
}

/** Parse `cooldown_until` (ISO string or ms) from an /api/pray response. */
export function parseCooldownUntil(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const t = Date.parse(value);
    if (!isNaN(t)) return t;
  }
  return null;
}

export function groupCooldownMessage(until: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60000));
  return `Group prayer can be started once every 30 min (available in ${minutes}m).`;
}
