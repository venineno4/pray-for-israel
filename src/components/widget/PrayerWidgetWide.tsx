"use client";

// Must stay the FIRST import: patches blocked iframe storage before Supabase loads.
import "./storageShim";
import { useCallback, useEffect, useRef, useState } from "react";
import nextDynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import { useLivePrayerStats } from "./useLivePrayerStats";
import { useWidgetPrayerSession } from "./useWidgetPrayerSession";
import WidgetCountryPicker from "./WidgetCountryPicker";
import WidgetPrayerButtons from "./WidgetPrayerButtons";
import WidgetGroupSizePicker from "./WidgetGroupSizePicker";
import { trackWidgetPrayer, useMainSiteUrl } from "./widgetTracking";
import { PRAYER_DURATION_MS, formatRemaining, type PrayerType } from "@/utils/livePrayers";

/**
 * Wide (article-footer, ~728–780 × 250–260) variant of the live widget, served at /widget-wide.
 *
 * Reuses all widget logic (live stats, prayer session, one-click picker, iframe-safe
 * storage) and the badge / CTA / picker styles of the 300×250 widget. Only the
 * header (horizontal) and the map fitting (whole map, no cropping) differ — see
 * `src/app/widget-wide/widget-wide.css`. The 300×250 `PrayerWidget` is untouched.
 */

// Same map component as the main site (unchanged).
const LiveMap = nextDynamic(() => import("@/components/LiveMap"), {
  ssr: false,
  loading: () => null,
});

// Every click-through link (header, live badge, "prayforisrael.live ↗") opens the
// main site in a new tab, UTM-tagged per device (see useMainSiteUrl). The map
// background and the CTA area are intentionally NOT links.
const VARIANT = "article" as const;

export default function PrayerWidgetWide() {
  const stats = useLivePrayerStats();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const MAIN_SITE_URL = useMainSiteUrl(VARIANT);
  // Which button (10m / 30m) opened the country picker — that prayer starts after the pick
  const pendingTypeRef = useRef<PrayerType>("individual");
  // WE PRAY: second step asks the group size right after the country is chosen
  const [sizeOpen, setSizeOpen] = useState(false);
  const [pendingCountry, setPendingCountry] = useState("");

  const session = useWidgetPrayerSession({
    onStarted: (country, prayerType, participantCount) => {
      // Counter bumps instantly (by the number of people praying); then resync with the DB
      stats.applyOptimistic(country, prayerType, participantCount);
      stats.refresh();
      // Same GA4 event as the main site (+ widget_placement, prayer_type, prayer_duration);
      // runs only after /api/pray succeeded
      trackWidgetPrayer(VARIANT, country, prayerType, participantCount);
    },
    onStopped: () => {
      stats.refresh();
    },
  });

  // Countdown tick while praying
  useEffect(() => {
    if (!session.isActive) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [session.isActive]);

  // Auto-hide error toast
  const { error, clearError } = session;
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(clearError, 5000);
    return () => clearTimeout(t);
  }, [error, clearError]);

  const handleButton = (type: PrayerType) => {
    if (session.isSubmitting) return;
    if (session.isActive) {
      if (type === session.prayerType) session.stopPraying();
    } else {
      clearError();
      // WE PRAY: 30-min group cooldown per device (also after an early stop) —
      // show the notice instead of the pickers; I PRAY stays usable.
      if (type === "group" && session.checkGroupCooldown()) return;
      pendingTypeRef.current = type;
      setPickerOpen(true);
    }
  };

  const handleCountrySubmit = useCallback(
    (country: string) => {
      setPickerOpen(false);
      if (pendingTypeRef.current === "group") {
        setPendingCountry(country);
        setSizeOpen(true);
        return;
      }
      session.startPraying(country, "individual", 1);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session.startPraying]
  );

  const handleSizeSubmit = useCallback(
    (participants: number) => {
      setSizeOpen(false);
      if (pendingCountry) session.startPraying(pendingCountry, "group", participants);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session.startPraying, pendingCountry]
  );

  const closePicker = useCallback(() => setPickerOpen(false), []);
  const closeSize = useCallback(() => setSizeOpen(false), []);

  const count = stats.count;
  const noun = count === 1 ? "WATCHMAN" : "WATCHMEN";
  const remaining = session.until
    ? formatRemaining(session.until - now)
    : formatRemaining(PRAYER_DURATION_MS[session.prayerType]);

  return (
    <div className="pfw-root pfww-root">
      {/* ── Header (horizontal) ────────────────────────────── */}
      <a
        className="pfww-header"
        href={MAIN_SITE_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Open Pray for Israel Live"
      >
        <h1 className="pfww-title">Pray for Israel</h1>
        <span className="pfww-amp" aria-hidden="true">
          &amp;
        </span>
        <p className="pfww-subtitle">
          Show the world one more watchman
          <br />
          praying for the peace of Jerusalem.
        </p>
      </a>

      {/* ── Live map + controls ────────────────────────────── */}
      <div className="pfw-stage">
        <div className="pfw-map pfww-map" aria-hidden="true">
          <LiveMap activeCountries={stats.activeCountries} strongCountries={stats.strongCountries} />
        </div>

        {/* Top bar: live badge (left) + discreet site link (right) — both open the main site */}
        <div className="pfw-topbar">
          <a
            className="pfw-badge"
            href={MAIN_SITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`LIVE: ${count === null ? "–" : count} ${noun} on map – open prayforisrael.live`}
          >
            <span className="pfw-badge-dot">
              <span className="pfw-badge-dot-ping" />
              <span className="pfw-badge-dot-core" />
            </span>
            <span className="pfw-badge-text" aria-live="polite">
              LIVE: {count === null ? "–" : count.toLocaleString("en-US")} {noun} ON MAP
            </span>
          </a>
          <a className="pfw-sitelink" href={MAIN_SITE_URL} target="_blank" rel="noopener noreferrer">
            prayforisrael.live ↗
          </a>
        </div>

        <div className="pfw-cta-wrap">
          <AnimatePresence>
            {session.error && (
              <motion.p
                key="err"
                className={`pfw-toast ${session.errorTone === "info" ? "is-info" : ""}`}
                role={session.errorTone === "info" ? "status" : "alert"}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
              >
                {session.error}
              </motion.p>
            )}
          </AnimatePresence>

          <WidgetPrayerButtons
            isActive={session.isActive}
            activeType={session.prayerType}
            remaining={remaining}
            onPress={handleButton}
          />

          {session.isActive && (
            <p className="pfw-cta-caption">
              {session.country ? `Joined from ${session.country} · ` : ""}
              {session.prayerType === "group" ? "Group prayer · " : ""}Auto-close in {remaining}
            </p>
          )}
        </div>
      </div>

      <WidgetCountryPicker isOpen={pickerOpen} onClose={closePicker} onSubmit={handleCountrySubmit} />
      <WidgetGroupSizePicker isOpen={sizeOpen} country={pendingCountry} onClose={closeSize} onSubmit={handleSizeSubmit} />
    </div>
  );
}
