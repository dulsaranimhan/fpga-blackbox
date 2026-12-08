// SVG instruments for the Live page: force gauge, G-ball, Z bar, signal bars.
import type { Telemetry } from '../lib/types'

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
}
const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const [x0, y0] = polar(cx, cy, r, a0)
  const [x1, y1] = polar(cx, cy, r, a1)
  return `M${x0} ${y0} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`
}

// 240° dial. Values in 1/100 g.
export function ForceGauge({ value, peak, warn, acc, color, label }: { value: number | null; peak: number | null; warn: number; acc: number; color: string; label: string }) {
  const max = Math.max(500, Math.ceil((acc * 1.6) / 100) * 100)
  const A0 = -120, A1 = 120
  const ang = (v: number) => A0 + (Math.min(Math.max(v, 0), max) / max) * (A1 - A0)
  const cx = 120, cy = 120, r = 96
  const ticks = []
  for (let v = 0; v <= max; v += 50) {
    const major = v % 100 === 0
    const [x0, y0] = polar(cx, cy, r + 10, ang(v))
    const [x1, y1] = polar(cx, cy, r + (major ? 20 : 15), ang(v))
    ticks.push(<line key={v} x1={x0} y1={y0} x2={x1} y2={y1} stroke={major ? '#7d838d' : '#2e333b'} strokeWidth={major ? 1.6 : 1} />)
    if (major) {
      const [tx, ty] = polar(cx, cy, r + 30, ang(v))
      ticks.push(<text key={`t${v}`} x={tx} y={ty} fill="#7d838d" fontSize="9" textAnchor="middle" dominantBaseline="middle" fontFamily="var(--font-mono)">{v / 100}</text>)
    }
  }
  const [nx, ny] = polar(cx, cy, r - 16, ang(value ?? 0))
  const [px, py] = polar(cx, cy, r, ang(peak ?? 0))
  return (
    <svg viewBox="-12 -8 264 236" className="w-full" role="img" aria-label={`Force ${value == null ? 'unknown' : (value / 100).toFixed(2)} g`}>
      <defs>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <path d={arc(cx, cy, r, A0, A1)} stroke="#171a1f" strokeWidth="14" fill="none" strokeLinecap="round" />
      <path d={arc(cx, cy, r, A0, ang(warn))} stroke="#3ddc97" strokeOpacity=".22" strokeWidth="14" fill="none" />
      <path d={arc(cx, cy, r, ang(warn), ang(acc))} stroke="#ffb020" strokeOpacity=".35" strokeWidth="14" fill="none" />
      <path d={arc(cx, cy, r, ang(acc), A1)} stroke="#ff3b3b" strokeOpacity=".4" strokeWidth="14" fill="none" />
      {value != null && (
        <path d={arc(cx, cy, r, A0, Math.max(A0 + 0.5, ang(value)))} stroke={color} strokeWidth="6" fill="none" strokeLinecap="round" filter="url(#glow)" style={{ transition: 'all .4s ease-out' }} />
      )}
      {ticks}
      {peak != null && <circle cx={px} cy={py} r="4" fill="#ff6b1a" stroke="#07080a" strokeWidth="2"><title>peak</title></circle>}
      {value != null && (
        <>
          <line x1={cx} y1={cy} x2={nx} y2={ny} stroke={color} strokeWidth="2.5" strokeLinecap="round" style={{ transition: 'all .4s ease-out' }} />
          <circle cx={cx} cy={cy} r="6" fill="#07080a" stroke={color} strokeWidth="2" />
        </>
      )}
      <text x={cx} y={cy + 44} fill="#ecebe7" fontSize="38" fontWeight="700" textAnchor="middle" fontFamily="var(--font-mono)">
        {value == null ? '—.——' : (value / 100).toFixed(2)}
      </text>
      <text x={cx} y={cy + 64} fill="#7d838d" fontSize="10" letterSpacing="3" textAnchor="middle" fontFamily="var(--font-mono)">{label}</text>
    </svg>
  )
}

// Top view of the car: where the X/Y force is pushing, with a short trail.
export function GBall({ rows, color }: { rows: Telemetry[]; color: string }) {
  const R = 80, cx = 100, cy = 100, scale = 2 // outer ring = 2 g
  const pt = (r: Telemetry) => {
    let x = r.ax / 100 / scale, y = -r.ay / 100 / scale
    const m = Math.hypot(x, y)
    if (m > 1) { x /= m; y /= m }
    return [cx + x * R, cy + y * R]
  }
  const trail = rows.slice(-24)
  const last = trail[trail.length - 1]
  return (
    <svg viewBox="0 0 200 200" className="w-full" role="img" aria-label="Lateral G (X/Y)">
      {[1, 0.5].map((k) => <circle key={k} cx={cx} cy={cy} r={R * k} fill="none" stroke="#2e333b" strokeDasharray={k === 1 ? '0' : '3 4'} />)}
      <line x1={cx - R} y1={cy} x2={cx + R} y2={cy} stroke="#22262d" />
      <line x1={cx} y1={cy - R} x2={cx} y2={cy + R} stroke="#22262d" />
      <text x={cx + R * 0.5 + 3} y={cy - 3} fill="#4a505a" fontSize="8" fontFamily="var(--font-mono)">1g</text>
      <text x={cx + R + 3} y={cy - 3} fill="#4a505a" fontSize="8" fontFamily="var(--font-mono)">2g</text>
      <text x={cx} y={cy - R - 6} fill="#7d838d" fontSize="9" textAnchor="middle" fontFamily="var(--font-mono)">FRONT</text>
      {/* car outline */}
      <rect x={cx - 9} y={cy - 15} width="18" height="30" rx="5" fill="none" stroke="#4a505a" strokeWidth="1.2" />
      <rect x={cx - 6} y={cy - 9} width="12" height="7" rx="1.5" fill="#22262d" />
      {trail.length > 1 && (
        <polyline points={trail.map((r) => pt(r).join(',')).join(' ')} fill="none" stroke={color} strokeOpacity=".35" strokeWidth="1.5" strokeLinejoin="round" />
      )}
      {last && (() => {
        const [x, y] = pt(last)
        return (
          <>
            <circle cx={x} cy={y} r="12" fill={color} opacity=".18" style={{ transition: 'all .4s ease-out' }} />
            <circle cx={x} cy={y} r="5" fill={color} style={{ transition: 'all .4s ease-out' }} />
          </>
        )
      })()}
    </svg>
  )
}

// Vertical bar for Z (gravity ≈ +1 g at rest). Range −2 … +3 g.
export function ZBar({ az }: { az: number | null }) {
  const lo = -200, hi = 300
  const pos = (v: number) => 100 - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * 100
  return (
    <div className="flex h-full flex-col items-center gap-1">
      <span className="font-mono text-[10px] text-ink-400">Z</span>
      <div className="relative w-3 flex-1 rounded-full bg-ink-800">
        <div className="absolute inset-x-0 h-px bg-ink-500" style={{ top: `${pos(0)}%` }} />
        <div className="absolute inset-x-[-3px] h-px bg-ok/60" style={{ top: `${pos(100)}%` }} />
        {az != null && (
          <div className="absolute inset-x-[-4px] h-2 -translate-y-1/2 rounded-full bg-nosensor shadow-[0_0_10px_#38bdf8]" style={{ top: `${pos(az)}%`, transition: 'top .4s ease-out' }} />
        )}
      </div>
      <span className="font-mono text-[10px] text-ink-500">1g</span>
    </div>
  )
}

export function SignalBars({ rssi }: { rssi: number | null | undefined }) {
  const level = rssi == null ? 0 : rssi >= -55 ? 4 : rssi >= -65 ? 3 : rssi >= -75 ? 2 : 1
  return (
    <span className="inline-flex items-end gap-0.5" aria-label={`signal ${level} of 4`}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={`w-1 rounded-sm ${i <= level ? 'bg-ok' : 'bg-ink-600'}`} style={{ height: 4 + i * 3 }} />
      ))}
    </span>
  )
}
