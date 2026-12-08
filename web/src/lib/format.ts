import type { DisplayStatus, EventType, CommandType } from './types'

// All forces are integers in 1/100 g. Display rule: 2 decimals.
export const g = (v: number | null | undefined) => (v == null ? '–' : (v / 100).toFixed(2))
// Axes are signed: always show the sign.
export const gs = (v: number | null | undefined) =>
  v == null ? '–' : `${v >= 0 ? '+' : '−'}${(Math.abs(v) / 100).toFixed(2)}`

export const OFFLINE_AFTER_MS = 10_000

export const STATUS: Record<DisplayStatus, { label: string; text: string; bg: string; ring: string; dot: string }> = {
  N: { label: 'NORMAL', text: 'text-green-400', bg: 'bg-green-600', ring: 'ring-green-500', dot: 'bg-green-500' },
  W: { label: 'WARNING', text: 'text-amber-400', bg: 'bg-amber-500', ring: 'ring-amber-400', dot: 'bg-amber-400' },
  A: { label: 'ACCIDENT', text: 'text-red-400', bg: 'bg-red-600', ring: 'ring-red-500', dot: 'bg-red-500' },
  S: { label: 'NO SENSOR', text: 'text-sky-400', bg: 'bg-sky-600', ring: 'ring-sky-500', dot: 'bg-sky-500' },
  OFFLINE: { label: 'OFFLINE', text: 'text-slate-400', bg: 'bg-slate-600', ring: 'ring-slate-500', dot: 'bg-slate-500' },
  UNKNOWN: { label: 'NO DATA', text: 'text-slate-400', bg: 'bg-slate-700', ring: 'ring-slate-600', dot: 'bg-slate-600' },
}

export const EVENT_TYPE: Record<EventType, { label: string; icon: string; text: string }> = {
  A: { label: 'Accident / impact', icon: '💥', text: 'text-red-400' },
  W: { label: 'Harsh event', icon: '⚠️', text: 'text-amber-400' },
  R: { label: 'Rollover', icon: '🔄', text: 'text-purple-400' },
  F: { label: 'Free-fall', icon: '⬇️', text: 'text-sky-400' },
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
