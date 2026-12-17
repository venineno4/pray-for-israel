"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getFlagForCountry } from "@/utils/countries";
import { GROUP_SIZE_OPTIONS, MIN_GROUP_PARTICIPANTS, formatGroupSize } from "@/utils/livePrayers";

interface GroupSizeModalProps {
  isOpen: boolean;
  /** Country already chosen in the previous step (shown for context) */
  country: string;
  onClose: () => void;
  onConfirm: (participants: number) => void;
}

/**
 * Second step of the WE PRAY (group, 30 min) flow on the main site:
 * "How many people are praying?" — pick 2…9 or "10+" (sent/stored as 10).
 * No free number entry, so nothing above 10 can be entered. Visually matches CountryModal.
 */
export default function GroupSizeModal({ isOpen, country, onClose, onConfirm }: GroupSizeModalProps) {
  const [selected, setSelected] = useState<number>(MIN_GROUP_PARTICIPANTS);
  const submitRef = useRef<HTMLButtonElement>(null);
  const submittedRef = useRef(false);

  // Reset + focus only when the modal opens
  useEffect(() => {
    if (!isOpen) return;
    setSelected(MIN_GROUP_PARTICIPANTS);
    submittedRef.current = false;
    const t = setTimeout(() => submitRef.current?.focus(), 80);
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
    onConfirm(selected);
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

              <div role="radiogroup" aria-label="Number of people praying" className="grid grid-cols-5 gap-2">
                {GROUP_SIZE_OPTIONS.map((n) => {
                  const isSelected = selected === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => setSelected(n)}
                      className={`h-12 rounded-xl text-lg font-black tabular-nums transition-colors ${
                        isSelected
                          ? "bg-primary-deepBlue text-primary-white border-2 border-primary-gold shadow-[0_0_12px_rgba(212,175,55,0.35)]"
                          : "bg-white text-primary-deepBlue border border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      {formatGroupSize(n)}
                    </button>
                  );
                })}
              </div>

              <button
                ref={submitRef}
                type="submit"
                className="mt-5 w-full py-3 rounded-xl bg-primary-deepBlue text-primary-white font-bold tracking-wide border-2 border-primary-gold shadow-[0_0_18px_rgba(212,175,55,0.35)] hover:bg-blue-900 transition-colors"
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
