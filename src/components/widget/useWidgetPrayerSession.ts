"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/utils/supabaseClient";
import { safeStorage, randomId } from "./safeStorage";
import {
  PRAYER_DURATION_MS as PRAYER_DURATION_MS_BY_TYPE,
  normalizePrayerType,
  normalizeParticipantCount,
  type PrayerType,
} from "@/utils/livePrayers";
import {
  GROUP_COOLDOWN_MS,
  readGroupCooldownUntil,
  writeGroupCooldownUntil,
  parseCooldownUntil,
  groupCooldownMessage,
} from "@/utils/groupCooldown";

/**
 * Prayer session logic for the embeddable widget.
 *
 * Mirrors the main site's `PulsePrayerButton` behaviour 1:1 (which itself is
 * left untouched):
 *   - persistent anonymous `pfi_user_id`
 *   - active session stored under `pfi_active_prayer` ({ until, sessionId, country, type })
 *     (entries without `type` are treated as individual)
 *   - 10-minute individual / 30-minute group session with auto-close, then
 *     `is_active = false` in Supabase
 *   - submission through the same `/api/pray` endpoint → same IP rate limiting
 *     and the same server-side concurrent-session validation (by `user_id`)
 *   - the country is resolved server-side by /api/pray from the IP (no picker); the
 *     resolved name comes back in the response and is used for the local state
 *
 * Differences (iframe-specific only):
 *   - storage goes through `safeStorage` (localStorage → sessionStorage → memory),
 *     because cross-site iframes may have storage blocked
 *   - errors are surfaced as a message instead of `alert()` (which may be
 *     suppressed in iframes and is disruptive on a host page)
 */

/** Individual prayer duration (group: PRAYER_DURATION_MS_BY_TYPE.group = 30 min) */
export const PRAYER_DURATION_MS = PRAYER_DURATION_MS_BY_TYPE.individual;
const USER_KEY = "pfi_user_id";
const ACTIVE_KEY = "pfi_active_prayer";

interface ActivePrayer {
  until: number;
  sessionId: string;
  country: string;
  type?: PrayerType;
}

function readActivePrayer(): ActivePrayer | null {
  const raw = safeStorage.getItem(ACTIVE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ActivePrayer;
    if (parsed && typeof parsed.until === "number" && parsed.until > Date.now()) return parsed;
  } catch {
    /* corrupted entry */
  }
  safeStorage.removeItem(ACTIVE_KEY);
  return null;
}

interface Options {
  /** Called right after the backend accepted the prayer */
  /** `country` is the server-resolved name, or null if the IP couldn't be located */
  onStarted?: (country: string | null, prayerType: PrayerType, participantCount: number) => void;
  /** Called after the session ended (manually or by auto-close) */
  onStopped?: () => void;
}

export function useWidgetPrayerSession({ onStarted, onStopped }: Options = {}) {
  const [isActive, setIsActive] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [country, setCountry] = useState("");
  const [until, setUntil] = useState<number | null>(null);
  const [prayerType, setPrayerType] = useState<PrayerType>("individual");
  const [error, setError] = useState<string | null>(null);
  // "info" = polite notice (e.g. group cooldown), "error" = real failure
  const [errorTone, setErrorTone] = useState<"error" | "info">("error");

  const userIdRef = useRef("");
  const sessionIdRef = useRef("");
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep latest callbacks without re-binding effects
  const onStartedRef = useRef(onStarted);
  const onStoppedRef = useRef(onStopped);
  onStartedRef.current = onStarted;
  onStoppedRef.current = onStopped;

  const clearTimer = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  const stopPraying = useCallback(async (updateDb = true, targetSessionId?: string) => {
    setIsActive(false);
    setUntil(null);
    clearTimer();
    safeStorage.removeItem(ACTIVE_KEY);

    const idToStop = targetSessionId || sessionIdRef.current;
    // Always regenerate a fresh session ID for the NEXT prayer
    sessionIdRef.current = randomId();

    if (updateDb && idToStop) {
      try {
        await supabase.from("prayers").update({ is_active: false }).eq("session_id", idToStop);
      } catch (err) {
        console.error("[Widget] Failed to stop praying:", err);
      }
    }
    onStoppedRef.current?.();
  }, []);

  const scheduleAutoClose = useCallback(
    (endsAt: number, sessionId: string) => {
      clearTimer();
      timeoutRef.current = setTimeout(() => {
        stopPraying(true, sessionId);
      }, Math.max(0, endsAt - Date.now()));
    },
    [stopPraying]
  );

  const adoptActivePrayer = useCallback(
    (p: ActivePrayer) => {
      setIsActive(true);
      setCountry(p.country);
      setUntil(p.until);
      setPrayerType(normalizePrayerType(p.type));
      sessionIdRef.current = p.sessionId;
      scheduleAutoClose(p.until, p.sessionId);
    },
    [scheduleAutoClose]
  );

  // Init: user id + restore an in-progress session
  useEffect(() => {
    let storedUserId = safeStorage.getItem(USER_KEY);
    if (!storedUserId) {
      storedUserId = randomId();
      safeStorage.setItem(USER_KEY, storedUserId);
    }
    userIdRef.current = storedUserId;

    const active = readActivePrayer();
    if (active) {
      adoptActivePrayer(active);
    } else {
      sessionIdRef.current = randomId();
    }

    // Cross-tab sync (only fires when real localStorage is available)
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== ACTIVE_KEY) return;
      if (!e.newValue) {
        setIsActive(false);
        setUntil(null);
        clearTimer();
        return;
      }
      try {
        const data = JSON.parse(e.newValue) as ActivePrayer;
        if (data.until > Date.now()) adoptActivePrayer(data);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("storage", handleStorage);

    // Timers are throttled/paused while the screen is locked or the iframe is
    // offscreen: re-check the timestamp-based expiry when visible again.
    const handleVisible = () => {
      if (document.visibilityState === "hidden") return;
      const raw = safeStorage.getItem(ACTIVE_KEY);
      if (!raw) return;
      try {
        const data = JSON.parse(raw) as ActivePrayer;
        if (data.until <= Date.now()) stopPraying(true, data.sessionId);
      } catch {
        /* ignore */
      }
    };
    document.addEventListener("visibilitychange", handleVisible);

    return () => {
      clearTimer();
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, [adoptActivePrayer, stopPraying]);

  const startPraying = useCallback(
    async (type: PrayerType = "individual", participants = 1) => {
      if (isSubmitting) return;
      setError(null);

      // Another tab/window of the same storage partition may already be praying
      const existing = readActivePrayer();
      if (existing) {
        adoptActivePrayer(existing);
        return;
      }

      const sessionId = sessionIdRef.current || randomId();
      sessionIdRef.current = sessionId;
      const prayerTypeToStart = normalizePrayerType(type);
      // Individual → 1; group → 2..10 ("10+" = 10)
      const participantCount = normalizeParticipantCount(prayerTypeToStart, participants);
      const endsAt = Date.now() + PRAYER_DURATION_MS_BY_TYPE[prayerTypeToStart];

      // Optimistic UI, exactly like the main site
      // Country is unknown until /api/pray answers (resolved server-side from the IP)
      setCountry("");
      setPrayerType(prayerTypeToStart);
      setIsActive(true);
      setUntil(endsAt);
      setIsSubmitting(true);
      safeStorage.setItem(
        ACTIVE_KEY,
        JSON.stringify({ until: endsAt, sessionId, country: "", type: prayerTypeToStart })
      );

      try {
        const res = await fetch("/api/pray", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_id: sessionId,
            user_id: userIdRef.current,
            prayer_type: prayerTypeToStart,
            participant_count: participantCount,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          // Group cooldown from the server: sync storage, show the polite notice
          const serverUntil = parseCooldownUntil(errData?.cooldown_until);
          if (res.status === 429 && prayerTypeToStart === "group" && (errData?.code === "group_cooldown" || serverUntil)) {
            const cdUntil = serverUntil ?? Date.now() + GROUP_COOLDOWN_MS;
            writeGroupCooldownUntil(safeStorage, cdUntil);
            const cooldownError = new Error(groupCooldownMessage(cdUntil)) as Error & { tone?: string };
            cooldownError.tone = "info";
            throw cooldownError;
          }
          throw new Error(
            errData?.error ||
              (res.status === 429
                ? "Too many requests. Please wait before praying again."
                : "Something went wrong. Please try again.")
          );
        }

        const okData = await res.json().catch(() => ({}));
        // Server-resolved country (null if the IP couldn't be located)
        const resolvedCountry: string | null = typeof okData?.country === "string" && okData.country ? okData.country : null;
        setCountry(resolvedCountry ?? "");
        safeStorage.setItem(
          ACTIVE_KEY,
          JSON.stringify({ until: endsAt, sessionId, country: resolvedCountry ?? "", type: prayerTypeToStart })
        );

        // Group prayer started → 30-min device cooldown (kept even if stopped early)
        if (prayerTypeToStart === "group") {
          writeGroupCooldownUntil(safeStorage, parseCooldownUntil(okData?.cooldown_until) ?? Date.now() + GROUP_COOLDOWN_MS);
        }

        scheduleAutoClose(endsAt, sessionId);
        onStartedRef.current?.(resolvedCountry, prayerTypeToStart, participantCount);
      } catch (err: any) {
        console.error("[Widget] Failed to start praying:", err);
        setIsActive(false);
        setUntil(null);
        safeStorage.removeItem(ACTIVE_KEY);
        setErrorTone(err?.tone === "info" ? "info" : "error");
        setError(err?.message || "Something went wrong. Please try again.");
      } finally {
        setIsSubmitting(false);
      }
    },
    [isSubmitting, adoptActivePrayer, scheduleAutoClose]
  );

  const clearError = useCallback(() => setError(null), []);

  /**
   * WE PRAY pre-check: if the 30-min group cooldown is still running on this device,
   * show the polite notice and return true (caller must NOT open the pickers).
   */
  const checkGroupCooldown = useCallback((): boolean => {
    const cdUntil = readGroupCooldownUntil(safeStorage);
    if (!cdUntil) return false;
    setErrorTone("info");
    setError(groupCooldownMessage(cdUntil));
    return true;
  }, []);

  return {
    isActive,
    isSubmitting,
    country,
    until,
    prayerType,
    error,
    errorTone,
    clearError,
    checkGroupCooldown,
    startPraying,
    stopPraying: () => stopPraying(true),
  };
}
