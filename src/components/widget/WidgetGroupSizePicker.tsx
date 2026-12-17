"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getFlagForCountry } from "@/utils/countries";
import { MIN_GROUP_PARTICIPANTS, MAX_PARTICIPANTS } from "@/utils/livePrayers";

interface WidgetGroupSizePickerProps {
  isOpen: boolean;
  /** Country chosen in the previous step (shown for context) */
  country: string;
  onClose: () => void;
  onSubmit: (participants: number) => void;
}

const clamp = (n: number) => Math.min(MAX_PARTICIPANTS, Math.max(MIN_GROUP_PARTICIPANTS, Math.floor(n)));

/**
 * Second step of the widget's WE PRAY (group, 30 min) flow:
 * "How many people are praying?" (2–500, default 2).
 * Uses the same frame as WidgetCountryPicker (covers the whole widget, never
 * renders outside it, no scrollbar in a 300×250 iframe).
 */
export default function WidgetGroupSizePicker({ isOpen, country, onClose, onSubmit }: WidgetGroupSizePickerProps) {
  const [value, setValue] = useState(String(MIN_GROUP_PARTICIPANTS));
  const inputRef = useRef<HTMLInputElement>(null);
  const submittedRef = useRef(false);

  // Reset + focus each time the step opens
  useEffect(() => {
    if (!isOpen) return;
    setValue(String(MIN_GROUP_PARTICIPANTS));
    submittedRef.current = false;
    const t = setTimeout(() => inputRef.current?.select(), 60);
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

  const parsed = Number(value);
  const isValid = value.trim() !== "" && Number.isFinite(parsed) && parsed >= MIN_GROUP_PARTICIPANTS && parsed <= MAX_PARTICIPANTS;

  const step = (delta: number) => {
    const base = Number.isFinite(parsed) && value.trim() !== "" ? parsed : MIN_GROUP_PARTICIPANTS;
    setValue(String(clamp(base + delta)));
  };

  const submit = () => {
    if (!isValid || submittedRef.current) return;
    submittedRef.current = true;
    onSubmit(clamp(parsed));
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

            <div className="pfw-size-row">
              <button
                type="button"
                className="pfw-size-step"
                onClick={() => step(-1)}
                disabled={Number.isFinite(parsed) && parsed <= MIN_GROUP_PARTICIPANTS}
                aria-label="Fewer people"
              >
                −
              </button>
              <input
                ref={inputRef}
                type="number"
                inputMode="numeric"
                min={MIN_GROUP_PARTICIPANTS}
                max={MAX_PARTICIPANTS}
                step={1}
                className={`pfw-size-input ${isValid ? "" : "is-invalid"}`}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                aria-label={`Number of people praying (${MIN_GROUP_PARTICIPANTS}–${MAX_PARTICIPANTS})`}
              />
              <button
                type="button"
                className="pfw-size-step"
                onClick={() => step(1)}
                disabled={Number.isFinite(parsed) && parsed >= MAX_PARTICIPANTS}
                aria-label="More people"
              >
                +
              </button>
            </div>

            <button type="submit" className="pfw-size-submit" disabled={!isValid}>
              Start praying together
            </button>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
