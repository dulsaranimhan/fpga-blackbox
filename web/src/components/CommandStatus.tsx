import type { Command } from '../lib/types'

// Shows a command's life: pending -> sent -> done / failed
const STEPS = ['pending', 'sent', 'done'] as const

export function CommandProgress({ cmd }: { cmd: Command | undefined }) {
  if (!cmd) return null
  const failed = cmd.status === 'failed'
  const idx = failed ? 2 : STEPS.indexOf(cmd.status as (typeof STEPS)[number])
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 text-xs" aria-live="polite">
      {STEPS.map((s, i) => {
        const isLast = i === 2
        const label = isLast && failed ? 'failed' : s
        const reached = i <= idx
        const color = !reached ? 'bg-slate-800 text-slate-500' : isLast && failed ? 'bg-red-800 text-red-100' : isLast ? 'bg-green-800 text-green-100' : 'bg-sky-900 text-sky-200'
        return (
          <span key={s} className="flex items-center gap-1">
            <span className={`rounded px-2 py-0.5 font-semibold ${color}`}>
              {label}
              {isLast && reached && (failed ? ' ✗' : ' ✓')}
            </span>
            {i < 2 && <span className="text-slate-600">→</span>}
          </span>
        )
      })}
      {cmd.result && <span className="ml-1 font-mono text-slate-400">{cmd.result}</span>}
    </div>
  )
}

export function StatusPill({ status }: { status: Command['status'] }) {
  const cls = {
    pending: 'bg-slate-700 text-slate-200',
    sent: 'bg-sky-900 text-sky-200',
    done: 'bg-green-900 text-green-200',
    failed: 'bg-red-900 text-red-200',
  }[status]
  return <span className={`rounded px-2 py-0.5 text-xs font-semibold ${cls}`}>{status}</span>
}
