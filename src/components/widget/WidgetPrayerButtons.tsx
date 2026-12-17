"use client";

import { motion } from "framer-motion";
import { PRAYER_DURATION_MIN, type PrayerType } from "@/utils/livePrayers";
import ClickHandIcon from "@/components/ClickHandIcon";

/**
 * The two widget CTAs side by side (shared by /widget and /widget-wide):
 *   - left  (gold):            individual prayer, 10 min  → [hand] "I PRAY • 10m"
 *   - right (navy + gold ring): group prayer, 30 min      → [hand] "WE PRAY • 30m"
 * Same colour coding as the main site's two circles. While one prayer runs, it
 * shows the countdown (tap to stop) and the other button is dimmed/disabled.
 * Sizing lives in widget.css (`.pfw-cta-row`), scaled from the widget unit.
 */

interface WidgetPrayerButtonsProps {
  isActive: boolean;
  activeType: PrayerType;
  /** mm:ss left of the running prayer */
  remaining: string;
  onPress: (type: PrayerType) => void;
}

const TYPES: PrayerType[] = ["individual", "group"];

export default function WidgetPrayerButtons({ isActive, activeType, remaining, onPress }: WidgetPrayerButtonsProps) {
  return (
    <div className="pfw-cta-row">
      {TYPES.map((type) => {
        const isGroup = type === "group";
        const thisActive = isActive && activeType === type;
        const otherActive = isActive && activeType !== type;
        const minutes = PRAYER_DURATION_MIN[type];

        return (
          <div className="pfw-cta-anchor" key={type}>
            {thisActive && (
              <>
                <span className="pfw-ripple pfw-ripple-gold" aria-hidden="true" />
                <span className="pfw-ripple pfw-ripple-blue" aria-hidden="true" />
              </>
            )}
            <motion.button
              type="button"
              onClick={() => onPress(type)}
              disabled={otherActive}
              whileHover={otherActive ? undefined : { scale: 1.05 }}
              whileTap={otherActive ? undefined : { scale: 0.95 }}
              className={`pfw-cta pfw-cta-${type} ${thisActive ? "is-active" : ""} ${otherActive ? "is-dimmed" : ""}`}
              aria-label={
                thisActive
                  ? `Praying, ${remaining} left – tap to stop`
                  : isGroup
                    ? `We pray (group), ${minutes} minutes`
                    : `I pray, ${minutes} minutes`
              }
              title={thisActive ? "Tap to stop praying" : otherActive ? "Another prayer is running" : undefined}
            >
              {thisActive ? (
                <>
                  Praying<span className="pfw-cta-sep">·</span>
                  <span className="pfw-cta-time">{remaining}</span>
                </>
              ) : (
                <>
                  <ClickHandIcon className="pfw-cta-icon" />
                  {isGroup ? "WE PRAY" : "I PRAY"}
                  <span className="pfw-cta-sep">•</span>
                  <span className="pfw-cta-min">{minutes}m</span>
                </>
              )}
            </motion.button>
          </div>
        );
      })}
    </div>
  );
}
