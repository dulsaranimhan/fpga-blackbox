import { useEffect, useRef, useState } from 'react'
import { useDevice } from '../lib/device'
import { g } from '../lib/format'
import { CommandButton } from './CommandButton'
import { Icon } from './Icon'

// Full-screen flashing red alert when the live status becomes A.
// The phone vibrates (where the browser supports it). The user can hide
// the alert; it comes back on the next accident.
export function AccidentAlert() {
  const { displayStatus, latest, device } = useDevice()
  const [dismissed, setDismissed] = useState(false)
  const prev = useRef(displayStatus)

  useEffect(() => {
    if (displayStatus === 'A' && prev.current !== 'A') {
      setDismissed(false)
      if ('vibrate' in navigator) navigator.vibrate([400, 200, 400, 200, 800])
    }
    prev.current = displayStatus
  }, [displayStatus])

  if (displayStatus !== 'A' || dismissed) return null
  return (
    <div className="flash-red fixed inset-0 z-40 flex flex-col" role="alertdialog" aria-label="Accident detected">
      <div className="hazard h-4 shrink-0" />
      <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
        <div className="flex h-24 w-24 items-center justify-center rounded-full border-4 border-white/80 shadow-[0_0_60px_rgba(255,255,255,0.4)]">
          <Icon name="impact" className="h-12 w-12" strokeWidth={2} />
        </div>
        <div className="font-mono text-xs uppercase tracking-[0.5em] text-white/80">impact detected</div>
        <div className="text-6xl font-bold tracking-tight sm:text-8xl">ACCIDENT</div>
        <div className="text-lg font-semibold">{device?.name}</div>
        <div className="rounded-xl bg-black/30 px-5 py-2 font-mono text-3xl tabular-nums">peak {g(latest?.peak_g100)} g</div>
        <div className="mt-2 flex w-full max-w-sm flex-col gap-3">
          <CommandButton type="clear" label="CLEAR ACCIDENT" icon="check" tone="default" />
          <button onClick={() => setDismissed(true)} className="rounded-xl border border-white/60 px-4 py-2.5 font-semibold hover:bg-white/10">
            Hide alert
          </button>
        </div>
      </div>
      <div className="hazard h-4 shrink-0" />
    </div>
  )
}
