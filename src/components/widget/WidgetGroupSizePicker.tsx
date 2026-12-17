"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getFlagForCountry } from "@/utils/countries";
import { GROUP_SIZE_OPTIONS, MIN_GROUP_PARTICIPANTS, formatGroupSize } from "@/utils/livePrayers";

interface WidgetGroupSizePickerProps {
  isOpen: boolean;
  /** Country chosen in the previous step (shown for context) */
  country: string;
  onClose: () => void;
  onSubmit: (participants: number) => void;
}

/**
 * Second step of the widget's WE PRAY (group, 30 min) flow:
 * "How many people are praying?" — pick 2…9 or "10+" (sent/stored as 10), default 2.
 * No free number entry, so nothing above 10 can be entered.
 * Uses the same frame as WidgetCountryPicker (covers the whole widget, never
 * renders outside it, no scrollbar in a 300×250 iframe).
 */
export default function WidgetGroupSizePicker({ isOpen, country, onClose, onSubmit }: WidgetGroupSizePickerProps) {
  const [selected, setSelected] = useState<number>(MIN_GROUP_PARTICIPANTS);
  const submitRef = useRef<HTMLButtonElement>(null);
  const submittedRef = useRef(false);

  // Reset + focus each time the step opens
  useEffect(() => {
    if (!isOpen) return;
    setSelected(MIN_GROUP_PARTICIPANTS);
    submittedRef.current = false;
    const t = setTimeout(() => submitRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const submit = () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    onSubmit(selected);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="pfw-picker-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.form
            role="dialog"
            aria-modal="true"
            aria-labelledby="pfw-size-title"
            className="pfw-picker pfw-size"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2 }}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="pfw-picker-head">
              <h2 id="pfw-size-title" className="pfw-picker-title">
                How many people are praying?
              </h2>
              <button type="button" className="pfw-picker-close" onClick={onClose} aria-label="Close">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {country && (
              <p className="pfw-size-context">
                {getFlagForCountry(country)} {country} · WE PRAY · 30m
              </p>
            )}

            <div role="radiogroup" aria-label="Number of people praying" className="pfw-size-grid">
              {GROUP_SIZE_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={selected === n}
                  className={`pfw-size-chip ${selected === n ? "is-selected" : ""}`}
                  onClick={() => setSelected(n)}
                >
                  {formatGroupSize(n)}
                </button>
              ))}
            </div>

            <button ref={submitRef} type="submit" className="pfw-size-submit">
              Start praying together
            </button>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
