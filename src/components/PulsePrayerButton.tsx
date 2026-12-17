"use client";

import { motion, AnimatePresence } from "framer-motion";
import { sendGAEvent } from "@next/third-parties/google";
import { useState, useEffect, useRef } from "react";
import CountryModal from "./CountryModal";
import GroupSizeModal from "./GroupSizeModal";
import ClickHandIcon from "./ClickHandIcon";
import { supabase } from "@/utils/supabaseClient";
import { isPwaStandalone } from "@/utils/pwaMode";
import {
  GROUP_COOLDOWN_MS,
  readGroupCooldownUntil,
  writeGroupCooldownUntil,
  parseCooldownUntil,
  groupCooldownMessage,
} from "@/utils/groupCooldown";
import {
  PRAYER_DURATION_MS,
  PRAYER_DURATION_MIN,
  formatRemaining,
  normalizePrayerType,
  normalizeParticipantCount,
  type PrayerType,
} from "@/utils/livePrayers";

/**
 * Main-site prayer buttons: two circles side by side.
 *   - left  (gold):            individual prayer, 10 min ("I PRAY", 1 person)
 *   - right (navy + gold ring): group prayer, 30 min ("WE PRAY") — after the country,
 *     a second step asks "How many people are praying?" (2–500, default 2)
 *
 * Active session persisted in localStorage `pfi_active_prayer`
 * ({ until, sessionId, country, type }). Entries without `type` (written by the
 * previous version) are treated as individual. Only one prayer per device at a time.
 */

const ACTIVE_KEY = "pfi_active_prayer";

interface ActivePrayer {
  until: number;
  sessionId: string;
  country: string;
  type?: PrayerType;
}

const CIRCLE_SIZE =
  "w-[128px] h-[128px] sm:w-36 sm:h-36 md:w-40 md:h-40 lg:w-36 lg:h-36 xl:w-40 xl:h-40";

export default function PulsePrayerButton({ label = "I Pray" }: { label?: string }) {
  const [isActive, setIsActive] = useState(false);
  const [activeType, setActiveType] = useState<PrayerType>("individual");
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [isModalOpen, setIsModalOpen] = useState(false);
  // WE PRAY second step: group size, asked right after the country is known
  const [isSizeOpen, setIsSizeOpen] = useState(false);
  const [pendingCountry, setPendingCountry] = useState("");
  // Short, polite notice (e.g. group cooldown) shown under the buttons for a few seconds
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const showNotice = (text: string) => {
    setNotice(text);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 5000);
  };
  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);
  const [sessionId, setSessionId] = useState("");
  const [userId, setUserId] = useState("");
  const [selectedCountry, setSelectedCountry] = useState<string>("");
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);

  const sessionIdRef = useRef("");
  // Which button opened the country modal — that prayer type starts after the country is picked
  const pendingTypeRef = useRef<PrayerType>("individual");

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  const stopPraying = async (updateDb = true, targetSessionId?: string) => {
    setIsActive(false);
    setUntil(null);
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    localStorage.removeItem(ACTIVE_KEY);
    
    const idToStop = targetSessionId || sessionIdRef.current;
    
    // Always regenerate a fresh session ID for the NEXT prayer
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      setSessionId(crypto.randomUUID());
    }
    
    if (updateDb && idToStop) {
      try {
        await supabase
          .from("prayers")
          .update({ is_active: false })
          .eq("session_id", idToStop);
      } catch (err) {
        console.error("Failed to stop praying:", err);
      }
    }
  };

  const adoptActivePrayer = (data: ActivePrayer) => {
    setIsActive(true);
    setActiveType(normalizePrayerType(data.type));
    setUntil(data.until);
    setSelectedCountry(data.country);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      stopPraying(true, data.sessionId);
    }, Math.max(0, data.until - Date.now()));
  };

  useEffect(() => {
    let storedUserId = localStorage.getItem("pfi_user_id");
    if (!storedUserId) {
      storedUserId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2);
      localStorage.setItem("pfi_user_id", storedUserId);
    }
    setUserId(storedUserId);

    const activePrayerStr = localStorage.getItem(ACTIVE_KEY);
    let initialSessionId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2);
    
    if (activePrayerStr) {
      try {
        const activePrayer = JSON.parse(activePrayerStr) as ActivePrayer;
        if (activePrayer.until > Date.now()) {
          initialSessionId = activePrayer.sessionId;
          adoptActivePrayer(activePrayer);
        } else {
          localStorage.removeItem(ACTIVE_KEY);
        }
      } catch (e) {
        localStorage.removeItem(ACTIVE_KEY);
      }
    }
    
    setSessionId(initialSessionId);

    const handleStorage = (e: StorageEvent) => {
      if (e.key === ACTIVE_KEY) {
        if (!e.newValue) {
          setIsActive(false);
          setUntil(null);
          if (timeoutRef.current) clearTimeout(timeoutRef.current);
        } else {
          try {
            const data = JSON.parse(e.newValue) as ActivePrayer;
            if (data.until > Date.now()) {
              setSessionId(data.sessionId);
              adoptActivePrayer(data);
            }
          } catch (err) {}
        }
      }
    };
    window.addEventListener("storage", handleStorage);

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      window.removeEventListener("storage", handleStorage);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Countdown tick while praying. Timers are throttled/paused while the screen is
  // locked, so also re-check the (timestamp based) expiry when the page is visible again.
  useEffect(() => {
    if (!isActive || !until) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    const onVisible = () => {
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
      if (until <= Date.now()) stopPraying(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, until]);

  const handleButtonClick = async (type: PrayerType) => {
    if (!isActive) {
      const activeStr = localStorage.getItem(ACTIVE_KEY);
      if (activeStr) {
        try {
          const parsed = JSON.parse(activeStr);
          if (parsed.until > Date.now()) {
            alert("You already have an active prayer session on this device. Please wait or stop it first.");
            return;
          }
        } catch (e) {}
      }
      // WE PRAY: one group prayer per device every 30 min (also after an early stop).
      // While the cooldown runs, don't open the pickers — I PRAY stays fully usable.
      if (type === "group") {
        const cooldownUntil = readGroupCooldownUntil(localStorage);
        if (cooldownUntil) {
          showNotice(groupCooldownMessage(cooldownUntil));
          return;
        }
      }
      pendingTypeRef.current = type;
      setIsModalOpen(true);
    } else if (type === activeType) {
      await stopPraying();
    }
  };

  /**
   * Single entry point once the country is known (picked in CountryModal — or any
   * future saved-country shortcut): WE PRAY always asks for the group size first,
   * I PRAY starts immediately with 1 person.
   */
  const beginPrayer = (country: string) => {
    setIsModalOpen(false);
    if (pendingTypeRef.current === "group") {
      setPendingCountry(country);
      setIsSizeOpen(true);
      return;
    }
    startPrayer(country, "individual", 1);
  };

  const handleCountrySelect = (country: string) => beginPrayer(country);

  const handleGroupSizeConfirm = (participants: number) => {
    setIsSizeOpen(false);
    if (pendingCountry) startPrayer(pendingCountry, "group", participants);
  };

  const startPrayer = async (country: string, prayerType: PrayerType, participantsInput: number) => {
    const participantCount = normalizeParticipantCount(prayerType, participantsInput);
    setSelectedCountry(country);
    setIsModalOpen(false);
    setIsActive(true);
    setActiveType(prayerType);
    
    const duration = PRAYER_DURATION_MS[prayerType];
    const endsAt = Date.now() + duration;
    setUntil(endsAt);
    
    localStorage.setItem(ACTIVE_KEY, JSON.stringify({
      until: endsAt,
      sessionId: sessionIdRef.current || sessionId,
      country,
      type: prayerType,
    }));

    let realCountry = "";
    try {
      const geoRes = await fetch('/api/geo');
      if (geoRes.ok) {
        const geoData = await geoRes.json();
        realCountry = geoData.country || "";
      }
    } catch (e) {
      console.error("Failed to fetch real country", e);
    }

    try {
      const prayRes = await fetch('/api/pray', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionIdRef.current || sessionId,
          user_id: userId,
          country: country,
          real_country: realCountry,
          prayer_type: prayerType,
          participant_count: participantCount,
        }),
      });

      if (!prayRes.ok) {
        const errData = await prayRes.json().catch(() => ({}));
        if (prayRes.status === 429) {
          console.warn('Rate limited:', errData.error);
          // Group cooldown from the server: sync storage + show the same notice
          const serverUntil = parseCooldownUntil(errData.cooldown_until);
          if (prayerType === "group" && (errData.code === "group_cooldown" || serverUntil)) {
            const cdUntil = serverUntil ?? Date.now() + GROUP_COOLDOWN_MS;
            writeGroupCooldownUntil(localStorage, cdUntil);
            showNotice(groupCooldownMessage(cdUntil));
          }
        }
        throw new Error(errData.error || 'Prayer submission failed');
      }

      // Group prayer started → 30-min device cooldown (kept even if the prayer is stopped early)
      if (prayerType === "group") {
        const okData = await prayRes.json().catch(() => ({}));
        writeGroupCooldownUntil(localStorage, parseCooldownUntil(okData?.cooldown_until) ?? Date.now() + GROUP_COOLDOWN_MS);
      }
        
      // Fire accurate GA4 & Meta events now that the user actually started praying
      try {
        sendGAEvent('event', 'prayer_successfully_started', {
          country: country,
          launch_mode: isPwaStandalone() ? 'pwa' : 'browser',
          prayer_type: prayerType,
          prayer_duration: PRAYER_DURATION_MIN[prayerType],
          participant_count: participantCount,
        });
      } catch (_) {}
      try {
        const eventId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2) + Date.now().toString(36);
        
        let ref = '';
        try {
          const params = new URLSearchParams(window.location.search);
          ref = (params.get('ref') || '').toLowerCase().trim();
        } catch {}

        fetch('/api/meta-conversion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventName: 'Subscribe',
            eventId: eventId,
            eventSourceUrl: window.location.href,
            clientUserAgent: navigator.userAgent,
            ref: ref,
            contentName: country,
            contentCategory: realCountry
          })
        }).catch(console.error);
      } catch (_) {}
        
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      const startedSessionId = sessionIdRef.current || sessionId;
      timeoutRef.current = setTimeout(() => {
        stopPraying(true, startedSessionId);
      }, Math.max(0, endsAt - Date.now()));
      
    } catch (err) {
      console.error("Failed to start praying:", err);
      setIsActive(false);
      setUntil(null);
      localStorage.removeItem(ACTIVE_KEY);
    }
  };

  const remainingLabel = until ? formatRemaining(until - now) : "";

  const renderIdleLabel = (text: string, minutes: number, isGroup: boolean) => (
    <div className="flex flex-col items-center justify-center leading-none">
      <ClickHandIcon
        className={`w-6 h-6 md:w-8 md:h-8 lg:w-7 lg:h-7 xl:w-8 xl:h-8 mb-1.5 md:mb-2 ${isGroup ? "text-primary-gold" : ""}`}
      />
      <span className="text-lg sm:text-xl md:text-2xl lg:text-xl xl:text-2xl font-black uppercase tracking-wide whitespace-nowrap">
        {text}
      </span>
      <span
        className={`mt-1.5 md:mt-2 text-[10px] md:text-[11px] font-bold tracking-[0.2em] pl-[0.2em] ${
          isGroup ? "text-primary-gold" : "opacity-70"
        }`}
      >
        {minutes} MIN
      </span>
    </div>
  );

  const renderActiveLabel = () => (
    <div className="flex flex-col items-center justify-center leading-none">
      <span className="text-[11px] md:text-sm font-bold uppercase tracking-wider">Praying...</span>
      <span className="mt-1 md:mt-1.5 text-2xl md:text-3xl font-black tabular-nums text-primary-gold" aria-live="off">
        {remainingLabel}
      </span>
      <span className="mt-1 md:mt-1.5 inline-flex items-center gap-1 text-[9px] md:text-[10px] font-bold uppercase tracking-[0.15em] opacity-75">
        <span className="inline-block w-1.5 h-1.5 md:w-2 md:h-2 bg-current rounded-[1px]" aria-hidden="true" />
        Tap to stop
      </span>
    </div>
  );

  const renderCircle = (type: PrayerType) => {
    const isGroup = type === "group";
    const thisActive = isActive && activeType === type;
    const otherActive = isActive && activeType !== type;
    const minutes = PRAYER_DURATION_MIN[type];
    const text = isGroup ? "We Pray" : label;

    let styles: string;
    if (thisActive) {
      styles = isGroup
        ? "bg-[radial-gradient(circle_at_50%_35%,#163f7a_0%,#0B2B5A_62%,#071d3d_100%)] text-primary-white border-4 border-primary-gold shadow-[0_0_48px_rgba(212,175,55,0.65)]"
        : "bg-primary-deepBlue text-primary-white border-4 border-primary-gold shadow-[0_0_40px_rgba(212,175,55,0.4)]";
    } else if (isGroup) {
      styles = "bg-[radial-gradient(circle_at_50%_35%,#163f7a_0%,#0B2B5A_62%,#071d3d_100%)] text-primary-white border-[3px] border-primary-gold shadow-[0_0_32px_rgba(212,175,55,0.45),inset_0_0_18px_rgba(212,175,55,0.18)]";
    } else {
      styles = "bg-primary-gold text-primary-deepBlue shadow-[0_0_40px_rgba(212,175,55,0.4)]";
    }

    const ariaLabel = thisActive
      ? `${isGroup ? "Group" : "Individual"} prayer running, ${remainingLabel} left – tap to stop`
      : `${isGroup ? "We pray (group)" : "I pray"}, ${minutes} minutes`;

    return (
      <div className={`relative flex items-center justify-center shrink-0 ${CIRCLE_SIZE}`}>
        {/* Outer Ripple / Pulse Effect */}
        {thisActive && (
          <motion.div
            className={`absolute inset-0 rounded-full bg-primary-gold opacity-20 pointer-events-none`}
            initial={{ scale: 1, opacity: 0.5 }}
            animate={{ scale: 1.45, opacity: 0 }}
            transition={{
              duration: 2.5,
              repeat: Infinity,
              ease: "easeOut",
            }}
          />
        )}
        
        {/* Second Ripple / Pulse Effect */}
        {thisActive && (
          <motion.div
            className={`absolute inset-0 rounded-full bg-primary-deepBlue opacity-10 pointer-events-none`}
            initial={{ scale: 1, opacity: 0.5 }}
            animate={{ scale: 1.25, opacity: 0 }}
            transition={{
              duration: 2.5,
              repeat: Infinity,
              ease: "easeOut",
              delay: 0.6,
            }}
          />
        )}

        <motion.button
          type="button"
          onClick={() => handleButtonClick(type)}
          disabled={otherActive}
          whileHover={otherActive ? undefined : { scale: 1.05 }}
          whileTap={otherActive ? undefined : { scale: 0.95 }}
          aria-label={ariaLabel}
          title={thisActive ? "Tap to stop praying" : otherActive ? "Another prayer is running" : undefined}
          className={`
            relative z-10 flex items-center justify-center w-full h-full rounded-full
            transition-[background-color,color,border-color,opacity,filter] duration-500
            ${styles}
            ${otherActive ? "opacity-35 saturate-50 cursor-not-allowed" : ""}
          `}
        >
          {thisActive ? renderActiveLabel() : renderIdleLabel(text, minutes, isGroup)}
        </motion.button>
      </div>
    );
  };

  return (
    <div className="flex flex-col items-center justify-center pt-1 pb-0 md:py-8 w-full">
      <div className="relative flex flex-row items-center justify-center gap-4 sm:gap-8 lg:gap-6 xl:gap-8 w-full min-h-[140px] md:min-h-[200px]">
        {renderCircle("individual")}
        {renderCircle("group")}

        {/* Polite notice (e.g. group cooldown) — overlays, so the layout never shifts */}
        <AnimatePresence>
          {notice && (
            <motion.p
              key="notice"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              style={{ x: "-50%" }}
              className="absolute left-1/2 top-full z-30 mt-1 w-max max-w-[92vw] sm:max-w-[360px] rounded-xl border border-primary-gold/60 bg-white px-3 py-2 text-center text-xs md:text-sm font-semibold leading-snug text-primary-deepBlue shadow-lg"
            >
              {notice}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <div className="flex flex-col items-center mt-1 md:mt-4 text-center max-w-[400px]">
        {isActive ? (
          <>
            <p className="text-lg md:text-2xl font-bold text-primary-deepBlue leading-[1.2] tracking-tight">
              You are joined with believers worldwide.
            </p>
            <p className="mt-1 md:mt-2 text-sm md:text-base font-medium text-gray-500 opacity-80">
              {activeType === "group" ? "Group prayer" : "Individual prayer"} · Auto-close in <span className="tabular-nums">{remainingLabel || `${PRAYER_DURATION_MIN[activeType]}m`}</span>
            </p>
          </>
        ) : (
          <p className="text-[length:clamp(13px,3.9vw,18px)] whitespace-nowrap md:whitespace-normal md:text-2xl font-bold text-primary-deepBlue leading-[1.2] tracking-tight">
            Tap to light up your country on the map.
          </p>
        )}
      </div>
      
      {!isActive && (
        <p className="mt-1 md:mt-2 text-[10px] md:text-[11px] leading-tight text-text-dark opacity-50 text-center max-w-[280px]">
          This is a live tracker, not an audio/video room.
        </p>
      )}

      {/* Share Section */}
      <AnimatePresence>
        {isActive && selectedCountry && (
          <motion.div 
            initial={{ opacity: 0, y: 10, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: 10, height: 0 }}
            className="mt-4 flex flex-row items-center justify-center space-x-3 overflow-hidden bg-gray-50/80 px-4 py-2 rounded-full border border-gray-100 shadow-sm"
          >
            <h4 className="text-gray-500 font-semibold text-xs whitespace-nowrap">Invite someone to pray</h4>
            <div className="flex items-center space-x-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent("I just joined the global prayer for Israel from " + selectedCountry + "! \uD83D\uDE4F\uD83D\uDD4E\uD83C\uDF0D Join us live: https://prayforisrael.live")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center w-8 h-8 bg-[#25D366] hover:bg-[#128C7E] text-white rounded-full transition-colors shadow"
                aria-label="Share on WhatsApp"
              >
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12.031 0C5.385 0 0 5.387 0 12.035c0 2.124.553 4.195 1.604 6.01L.068 23.553l5.655-1.483c1.745.952 3.716 1.455 5.753 1.455h.004c6.645 0 12.029-5.386 12.029-12.034C23.509 5.388 18.127 0 12.031 0zm0 21.526c-1.802 0-3.567-.485-5.116-1.403l-.367-.217-3.805.998.995-3.71-.238-.378a9.99 9.99 0 01-1.536-5.414c0-5.513 4.485-9.998 10.005-9.998 2.673 0 5.184 1.042 7.073 2.932 1.888 1.89 2.928 4.402 2.928 7.075 0 5.511-4.484 9.998-9.995 9.998zm5.485-7.498c-.3-.15-1.78-.88-2.056-.98-.276-.101-.477-.15-.677.15-.2.3-.777.98-.952 1.18-.175.2-.35.226-.65.076-1.537-.773-2.616-1.396-3.626-2.585-.26-.307.03-.292.32-.58.05-.05.1-.115.15-.175.05-.06.065-.1.1-.166.035-.065.018-.126-.007-.176-.025-.05-.676-1.63-.925-2.231-.244-.588-.49-.508-.675-.517-.176-.008-.377-.008-.577-.008s-.525.075-.801.375c-.276.3-.926.906-.926 2.208 0 1.303.951 2.563 1.086 2.763.136.201 1.879 2.981 4.618 4.218 1.554.703 2.146.762 2.842.64.487-.086 1.487-.607 1.696-1.194.21-.588.21-1.092.147-1.195-.063-.102-.263-.152-.564-.303z"/>
                </svg>
              </a>
              <a
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent("https://prayforisrael.live")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center w-8 h-8 bg-[#1877F2] hover:bg-[#166FE5] text-white rounded-full transition-colors shadow"
                aria-label="Share on Facebook"
              >
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path fillRule="evenodd" d="M22 12c0-5.523-4.477-10-10-10S2 6.477 2 12c0 4.991 3.657 9.128 8.438 9.878v-6.987h-2.54V12h2.54V9.797c0-2.506 1.492-3.89 3.777-3.89 1.094 0 2.238.195 2.238.195v2.46h-1.26c-1.243 0-1.63.771-1.63 1.562V12h2.773l-.443 2.89h-2.33v6.988C18.343 21.128 22 16.991 22 12z" clipRule="evenodd" />
                </svg>
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <CountryModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        onSelect={handleCountrySelect} 
      />

      <GroupSizeModal
        isOpen={isSizeOpen}
        country={pendingCountry}
        onClose={() => setIsSizeOpen(false)}
        onConfirm={handleGroupSizeConfirm}
      />
    </div>
  );
}
