/**
 * Clean vector "tapping hand" icon (pointing index finger + three click rays).
 * Drawn with `currentColor`, so it always matches the button text colour
 * (navy on the gold button, gold on the navy group button). No OS emoji.
 * Hand outline based on the Lucide "pointer" icon (ISC licence).
 */
export default function ClickHandIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 -4 24 28"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {/* click rays above the fingertip */}
      <path d="M8 -1.2V-3.2" />
      <path d="M4.6 0.3 3.3 -1" />
      <path d="M11.4 0.3 12.7 -1" />
      {/* hand */}
      <path d="M22 14a8 8 0 0 1-8 8" />
      <path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
      <path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1" />
      <path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10" />
      <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
    </svg>
  );
}
