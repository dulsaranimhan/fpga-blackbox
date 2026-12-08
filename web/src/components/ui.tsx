import type { ReactNode } from 'react'

export function Card({ title, right, children, className = '', tag }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; tag?: string }) {
  return (
    <section className={`panel rise p-4 sm:p-5 ${className}`}>
      {(title || right) && (
        <header className="mb-4 flex items-center justify-between gap-2">
          {title && (
            <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-ink-400">
              <span className="h-1.5 w-1.5 rounded-full bg-bb" />
              {title}
              {tag && <span className="font-mono tracking-normal text-ink-500">/{tag}</span>}
            </h2>
          )}
          {right}
        </header>
      )}
      {children}
    </section>
  )
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-12 font-mono text-sm text-ink-400" role="status">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-ink-600 border-t-bb" />
      {label}
    </div>
  )
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-crash/40 bg-crash/10 px-4 py-3 text-sm text-red-200" role="alert">
      {children}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-28 items-center justify-center rounded-xl border border-dashed border-ink-600 px-4 py-8 text-center font-mono text-xs uppercase tracking-wider text-ink-400">
      {children}
    </div>
  )
}

export function Button({
  children, onClick, disabled, tone = 'default', type = 'button', className = '',
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  tone?: 'default' | 'primary' | 'danger'
  type?: 'button' | 'submit'
  className?: string
}) {
  const tones = {
    default: 'border-ink-600 bg-ink-800 text-ink-100 hover:border-ink-500 hover:bg-ink-700',
    primary: 'border-bb bg-bb text-ink-950 hover:bg-bb-soft shadow-[0_0_24px_-6px_rgba(255,107,26,0.6)]',
    danger: 'border-crash bg-crash/90 text-white hover:bg-crash shadow-[0_0_24px_-6px_rgba(255,59,59,0.6)]',
  }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold tracking-wide transition active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  )
}

export function Stat({ label, value, unit, className = '', accent }: { label: string; value: ReactNode; unit?: string; className?: string; accent?: string }) {
  return (
    <div className={`rounded-xl border border-ink-700 bg-ink-900/70 px-3 py-2.5 ${className}`}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-400">{label}</div>
      <div className="mt-0.5 font-mono text-xl font-semibold tabular-nums" style={accent ? { color: accent } : undefined}>
        {value}
        {unit && <span className="ml-1 text-xs font-normal text-ink-400">{unit}</span>}
      </div>
    </div>
  )
}

export function Flag({ ok, label }: { ok: boolean | null | undefined; label: string }) {
  const cls = ok == null ? 'text-ink-400 border-ink-600' : ok ? 'text-ok border-ok/40' : 'text-crash border-crash/50'
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border bg-ink-900 px-2 py-1 font-mono text-[11px] font-semibold ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${ok == null ? 'bg-ink-500' : ok ? 'bg-ok led' : 'bg-crash led'}`} />
      {label} {ok == null ? '—' : ok ? 'OK' : 'FAIL'}
    </span>
  )
}

// Segmented control used for filters and ranges
export function Chip({ active, onClick, children, color }: { active: boolean; onClick: () => void; children: ReactNode; color?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
        active ? 'border-ink-400 bg-ink-700 text-ink-100' : 'border-ink-700 text-ink-400 hover:text-ink-100'
      }`}
      style={active && color ? { borderColor: color, color } : undefined}
    >
      {children}
    </button>
  )
}

export const inputCls =
  'rounded-lg border border-ink-600 bg-ink-950 px-2.5 py-1.5 font-mono text-sm text-ink-100 outline-none transition focus:border-bb focus:ring-2 focus:ring-bb/25'
