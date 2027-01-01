export default function Logo({ size = 24, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-[28%] bg-gradient-to-br from-[#b8cbb9] via-[#a9bdab] to-[#9cb29e] shadow-[inset_0_1px_0_rgba(255,255,255,0.68),0_4px_18px_rgba(156,178,158,0.26)] ring-1 ring-[#cad6cb]/40 ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.6)}
        height={Math.round(size * 0.6)}
        viewBox="0 0 20 20"
        fill="none"
      >
        <rect x="2" y="3" width="7" height="5" rx="1.4" fill="#000000" />
        <rect x="11" y="3" width="7" height="5" rx="1.4" fill="#000000" fillOpacity="0.52" />
        <rect x="2" y="10" width="16" height="5.5" rx="1.6" fill="#000000" fillOpacity="0.94" />
      </svg>
    </span>
  );
}
