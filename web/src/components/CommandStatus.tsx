import type { Command } from '../lib/types'

// Shows a command's life: pending -> sent -> done / failed, as a 3-step track
const STEPS = ['pending', 'sent', 'done'] as const

export function CommandProgress({ cmd }: { cmd: Command | undefined }) {
  if (!cmd) return null
  const failed = cmd.status === 'failed'
  const idx = failed ? 2 : STEPS.indexOf(cmd.status as (typeof STEPS)[number])
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex gap-1">
        {STEPS.map((s, i) => {
          const reached = i <= idx
          const color = !reached ? 'bg-ink-700' : i === 2 && failed ? 'bg-crash' : i === 2 ? 'bg-ok' : 'bg-bb'
          return <span key={s} className={`h-1 flex-1 rounded-full transition-colors ${color}`} />
        })}
      </div>
      <div className="mt-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-ink-400">
        <span className={failed ? 'text-crash' : cmd.status === 'done' ? 'text-ok' : ''}>
          {failed ? 'failed ✗' : cmd.status === 'done' ? 'done ✓' : `${cmd.status}…`}
        </span>
        {cmd.result && <span className="normal-case">{cmd.result}</span>}
      </div>
    </div>
  )
}

export function StatusPill({ status }: { status: Command['status'] }) {
  const cls = {
    pending: 'border-ink-500 text-ink-300',
    sent: 'border-bb/60 text-bb',
    done: 'border-ok/50 text-ok',
    failed: 'border-crash/60 text-crash',
  }[status]
  return <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${cls}`}>{status}</span>
}
