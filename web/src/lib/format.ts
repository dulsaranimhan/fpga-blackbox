import type { DisplayStatus, EventType, CommandType } from './types'

// All forces are integers in 1/100 g. Display rule: 2 decimals.
export const g = (v: number | null | undefined) => (v == null ? '–' : (v / 100).toFixed(2))
// Axes are signed: always show the sign.
export const gs = (v: number | null | undefined) =>
  v == null ? '–' : `${v >= 0 ? '+' : '−'}${(Math.abs(v) / 100).toFixed(2)}`

export const OFFLINE_AFTER_MS = 10_000

export const STATUS: Record<DisplayStatus, { label: string; text: string; bg: string; ring: string; dot: string; hex: string }> = {
  N: { label: 'NORMAL', text: 'text-ok', bg: 'bg-ok/15 text-ok', ring: 'ring-ok/50', dot: 'bg-ok', hex: '#3ddc97' },
  W: { label: 'WARNING', text: 'text-warn', bg: 'bg-warn/15 text-warn', ring: 'ring-warn/60', dot: 'bg-warn', hex: '#ffb020' },
  A: { label: 'ACCIDENT', text: 'text-crash', bg: 'bg-crash text-white', ring: 'ring-crash', dot: 'bg-crash', hex: '#ff3b3b' },
  S: { label: 'NO SENSOR', text: 'text-nosensor', bg: 'bg-nosensor/15 text-nosensor', ring: 'ring-nosensor/50', dot: 'bg-nosensor', hex: '#38bdf8' },
  OFFLINE: { label: 'OFFLINE', text: 'text-ink-400', bg: 'bg-ink-700 text-ink-300', ring: 'ring-ink-600', dot: 'bg-ink-500', hex: '#7d838d' },
  UNKNOWN: { label: 'NO DATA', text: 'text-ink-400', bg: 'bg-ink-700 text-ink-300', ring: 'ring-ink-600', dot: 'bg-ink-500', hex: '#7d838d' },
}

export const EVENT_TYPE: Record<EventType, { label: string; icon: string; text: string; hex: string }> = {
  A: { label: 'Accident / impact', icon: 'impact', text: 'text-crash', hex: '#ff3b3b' },
  W: { label: 'Harsh event', icon: 'warn', text: 'text-warn', hex: '#ffb020' },
  R: { label: 'Rollover', icon: 'rollover', text: 'text-violet-400', hex: '#a78bfa' },
  F: { label: 'Free-fall', icon: 'fall', text: 'text-nosensor', hex: '#38bdf8' },
}

export const COMMAND_LABEL: Record<CommandType, string> = {
  clear: 'Clear accident',
  config: 'Apply settings',
  buzzer_test: 'Buzzer test',
  dump: 'Dump event',
  ping: 'Ping',
}

export function dateTime(iso: string | null | undefined) {
  if (!iso) return '–'
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

export function ago(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

export function duration(sec: number | null | undefined) {
  if (sec == null) return '–'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d) return `${d}d ${h}h`
  if (h) return `${h}h ${m}m`
  return `${m}m ${sec % 60}s`
}

export function errorText(e: unknown): string {
  if (!e) return 'Unknown error'
  if (typeof e === 'string') return e
  if (typeof e === 'object' && e && 'message' in e) return String((e as { message: unknown }).message)
  return String(e)
}
