"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getFlagForCountry } from "@/utils/countries";
import { MIN_GROUP_PARTICIPANTS, MAX_PARTICIPANTS } from "@/utils/livePrayers";

interface GroupSizeModalProps {
  isOpen: boolean;
  /** Country already chosen in the previous step (shown for context) */
  country: string;
  onClose: () => void;
  onConfirm: (participants: number) => void;
}

const clamp = (n: number) => Math.min(MAX_PARTICIPANTS, Math.max(MIN_GROUP_PARTICIPANTS, Math.floor(n)));

/**
 * Second step of the WE PRAY (group, 30 min) flow on the main site:
 * "How many people are praying?" — number input (min 2, max 500, default 2).
 * Visually matches CountryModal.
 */
export default function GroupSizeModal({ isOpen, country, onClose, onConfirm }: GroupSizeModalProps) {
  const [value, setValue] = useState(String(MIN_GROUP_PARTICIPANTS));
  const inputRef = useRef<HTMLInputElement>(null);
  const submittedRef = useRef(false);

  // Reset + focus only when the modal opens
  useEffect(() => {
    if (!isOpen) return;
    setValue(String(MIN_GROUP_PARTICIPANTS));
    submittedRef.current = false;
    const t = setTimeout(() => inputRef.current?.select(), 80);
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
    onConfirm(clamp(parsed));
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="group-size-title"
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden"
          >
            <form
              className="p-6"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <div className="flex justify-between items-center mb-1">
                <h3 id="group-size-title" className="text-xl font-bold text-primary-deepBlue">How many people are praying?</h3>
                <button
                  type="button"
                  onClick={onClose}
                  className="text-gray-400 hover:text-gray-600 transition-colors"
                  aria-label="Close"
                >
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              {country && (
                <p className="text-sm text-gray-500 mb-5">
                  {getFlagForCountry(country)} {country} · WE PRAY · 30 min
                </p>
              )}

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => step(-1)}
                  disabled={Number.isFinite(parsed) && parsed <= MIN_GROUP_PARTICIPANTS}
                  className="w-12 h-12 shrink-0 rounded-full border border-gray-200 text-2xl font-bold text-primary-deepBlue hover:bg-gray-50 disabled:opacity-30 transition-colors"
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
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  className="w-28 px-3 py-3 rounded-xl border border-gray-200 text-center text-3xl font-black text-primary-deepBlue tabular-nums focus:outline-none focus:ring-2 focus:ring-primary-gold focus:border-transparent transition-shadow"
                  aria-label="Number of people praying"
                />
                <button
                  type="button"
                  onClick={() => step(1)}
                  disabled={Number.isFinite(parsed) && parsed >= MAX_PARTICIPANTS}
                  className="w-12 h-12 shrink-0 rounded-full border border-gray-200 text-2xl font-bold text-primary-deepBlue hover:bg-gray-50 disabled:opacity-30 transition-colors"
                  aria-label="More people"
                >
                  +
                </button>
              </div>
              <p className={`mt-2 text-center text-xs ${isValid ? "text-gray-400" : "text-red-500"}`}>
                {MIN_GROUP_PARTICIPANTS}–{MAX_PARTICIPANTS} people
              </p>

              <button
                type="submit"
                disabled={!isValid}
                className="mt-5 w-full py-3 rounded-xl bg-primary-deepBlue text-primary-white font-bold tracking-wide border-2 border-primary-gold shadow-[0_0_18px_rgba(212,175,55,0.35)] hover:bg-blue-900 disabled:opacity-40 transition-colors"
              >
                Start praying together
              </button>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
