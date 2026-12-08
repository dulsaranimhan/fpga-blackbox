import type { ReactNode } from 'react'

export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-800 bg-slate-900/70 p-4 ${className}`}>
      {(title || right) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">{title}</h2>}
          {right}
        </header>
      )}
      {children}
    </section>
  )
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-slate-400" role="status">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-600 border-t-slate-200" />
      {label}
    </div>
  )
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-red-800 bg-red-950/60 px-4 py-3 text-sm text-red-200" role="alert">{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-700 px-4 py-8 text-center text-sm text-slate-400">{children}</div>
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
    default: 'bg-slate-800 hover:bg-slate-700 border-slate-600',
    primary: 'bg-sky-700 hover:bg-sky-600 border-sky-500',
    danger: 'bg-red-700 hover:bg-red-600 border-red-500',
  }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-lg border px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  )
}

export function Stat({ label, value, unit, className = '' }: { label: string; value: ReactNode; unit?: string; className?: string }) {
  return (
    <div className={`rounded-lg bg-slate-800/60 px-3 py-2 ${className}`}>
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="font-mono text-xl font-semibold tabular-nums">
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-slate-400">{unit}</span>}
      </div>
    </div>
  )
}

export function Flag({ ok, label }: { ok: boolean | null | undefined; label: string }) {
  const cls = ok == null ? 'bg-slate-700 text-slate-300' : ok ? 'bg-green-900 text-green-300' : 'bg-red-900 text-red-300'
  return <span className={`rounded px-2 py-0.5 text-xs font-semibold ${cls}`}>{label} {ok == null ? '?' : ok ? 'OK' : 'FAIL'}</span>
}
