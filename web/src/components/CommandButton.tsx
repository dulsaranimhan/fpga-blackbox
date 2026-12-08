import { useState } from 'react'
import { useDevice } from '../lib/device'
import type { CommandType } from '../lib/types'
import { errorText } from '../lib/format'
import { Button } from './ui'
import { CommandProgress } from './CommandStatus'

// A button that queues a command and then shows its progress live.
export function CommandButton({
  type, payload, label, tone = 'default', className = '',
}: {
  type: CommandType
  payload?: Record<string, unknown>
  label: string
  tone?: 'default' | 'primary' | 'danger'
  className?: string
}) {
  const { sendCommand, commands, device } = useDevice()
  const [id, setId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const cmd = commands.find((c) => c.id === id)
  const inFlight = !!cmd && (cmd.status === 'pending' || cmd.status === 'sent')

  async function click() {
    setBusy(true)
    setErr(null)
    try {
      setId(await sendCommand(type, payload))
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={className}>
      <Button tone={tone} onClick={click} disabled={busy || inFlight || !device} className="w-full">
        {busy ? 'Sending…' : label}
      </Button>
      <CommandProgress cmd={cmd} />
      {err && <div className="mt-1 text-xs text-red-400">{err}</div>}
    </div>
  )
}
