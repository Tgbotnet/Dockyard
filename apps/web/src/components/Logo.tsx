// RailClone mark: a white rounded tile with the rail "R" glyph, close to Railway's white mark.
export default function Logo({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-[7px] bg-ink-100 text-ink-950 ${className}`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" width={size * 0.66} height={size * 0.66} fill="none">
        <path
          d="M6 18V6h7a3.6 3.6 0 0 1 0 7.2h-3.4L15.5 18"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
