// Small line-icon set (inline SVG, no icon font / CDN).
const PATHS: Record<string, string> = {
  live: 'M3 12h4l3-8 4 16 3-8h4',
  events: 'M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.8 2.8M14.9 14.9l2.8 2.8M6.3 17.7l2.8-2.8M14.9 9.1l2.8-2.8',
  history: 'M3 3v18h18M7 15l4-5 3 3 6-7',
  settings: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  device: 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM10 7h4M10 11h4M12 17h0',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  impact: 'M12 2l2.2 6.3L21 6l-4.2 5.2L22 14l-6.6.6L16 21l-4-4.6L8 21l.6-6.4L2 14l5.2-2.8L3 6l6.8 2.3z',
  warn: 'M12 3l10 18H2zM12 10v5M12 18h0',
  rollover: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
  fall: 'M12 3v14M6 11l6 6 6-6M5 21h14',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  ping: 'M5 12a7 7 0 0 1 14 0M8.5 12a3.5 3.5 0 0 1 7 0M12 12v8',
  copy: 'M9 9h10v12H9zM5 15V3h10',
  download: 'M12 4v11M7 10l5 5 5-5M4 20h16',
  back: 'M15 5l-7 7 7 7',
  check: 'M4 12l5 5L20 6',
  x: 'M6 6l12 12M18 6L6 18',
  chip: 'M8 8h8v8H8zM4 10h4M4 14h4M16 10h4M16 14h4M10 4v4M14 4v4M10 16v4M14 16v4',
  zoom: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM21 21l-5-5M8 11h6',
}

export function Icon({ name, className = 'h-5 w-5', strokeWidth = 1.8 }: { name: string; className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={PATHS[name] ?? ''} />
    </svg>
  )
}

// The brand mark: an orange "black box" with a crash trace through it.
export function Logo({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <rect x="2" y="6" width="36" height="28" rx="5" fill="#ff6b1a" />
      <rect x="2" y="6" width="36" height="28" rx="5" fill="url(#bbshade)" />
      <path d="M6 22h7l3-8 4 14 3-9 2 3h9" fill="none" stroke="#07080a" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
      <defs>
        <linearGradient id="bbshade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".18" />
          <stop offset="1" stopColor="#000" stopOpacity=".18" />
        </linearGradient>
      </defs>
    </svg>
  )
}
