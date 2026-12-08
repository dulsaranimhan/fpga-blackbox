import { useEffect, useRef, useState } from 'react'
import { useDevice } from '../lib/device'
import { g } from '../lib/format'
import { CommandButton } from './CommandButton'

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
    <div className="flash-red fixed inset-0 z-40 flex flex-col items-center justify-center gap-6 p-6 text-center" role="alertdialog" aria-label="Accident detected">
      <div className="text-7xl">💥</div>
      <div className="text-4xl font-black tracking-wider sm:text-6xl">ACCIDENT</div>
      <div className="text-lg">{device?.name}</div>
      <div className="font-mono text-2xl">peak {g(latest?.peak_g100)} g</div>
      <div className="flex w-full max-w-sm flex-col gap-3">
        <CommandButton type="clear" label="CLEAR ACCIDENT" tone="default" />
        <button onClick={() => setDismissed(true)} className="rounded-lg border border-white/60 px-4 py-2.5 font-semibold">
          Hide alert
        </button>
      </div>
    </div>
  )
}
