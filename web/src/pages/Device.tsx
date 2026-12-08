import { useState } from 'react'
import { useDevice } from '../lib/device'
import { COMMAND_LABEL, ago, dateTime, duration } from '../lib/format'
import { Button, Card, Empty, Flag, Spinner } from '../components/ui'
import { StatusPill } from '../components/CommandStatus'
import { Icon } from '../components/Icon'
import { SignalBars } from '../components/Instruments'

export default function DevicePage() {
  const { device, loading, commands, online, now } = useDevice()
  const [copied, setCopied] = useState(false)

  if (loading) return <Spinner />
  if (!device) return <Empty>No device yet. Create one with <code>tools/create-device</code>.</Empty>

  async function copy() {
    if (!device) return
    try {
      await navigator.clipboard.writeText(device.id)
    } catch {
      // older browsers / http: select-and-copy fallback
      const ta = document.createElement('textarea')
      ta.value = device.id
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="flex items-center gap-4 lg:col-span-3">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-ink-600 bg-ink-850 text-bb"><Icon name="chip" className="h-7 w-7" /></span>
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-ink-500">Device</div>
          <h1 className="text-3xl font-bold tracking-tight">{device.name}</h1>
        </div>
        <span className={`ml-auto flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-xs font-bold ${online ? 'border-ok/40 text-ok' : 'border-ink-600 text-ink-400'}`}>
          <span className={`h-2 w-2 rounded-full ${online ? 'bg-ok led blink' : 'bg-ink-500'}`} />{online ? 'ONLINE' : 'OFFLINE'}
        </span>
      </div>
      <Card title="Device">
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-[11px] uppercase tracking-wider text-ink-400">Name</dt>
            <dd className="font-semibold">{device.name}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wider text-ink-400">Device ID</dt>
            <dd className="flex items-center gap-2">
              <code className="break-all rounded-lg border border-ink-700 bg-ink-950 px-2 py-1.5 font-mono text-xs text-bb">{device.id}</code>
            </dd>
            <Button onClick={copy} className="mt-2 w-full"><Icon name={copied ? 'check' : 'copy'} className="h-4 w-4" />{copied ? 'Copied' : 'Copy device ID'}</Button>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wider text-ink-400">Registered</dt>
            <dd className="font-mono text-xs">{dateTime(device.created_at)}</dd>
          </div>
        </dl>
      </Card>

      <Card title="Health" className="lg:col-span-2">
        <dl className="grid grid-cols-2 gap-y-2 text-sm sm:grid-cols-4">
          <dt className="text-[11px] uppercase tracking-wider text-ink-400">Connection</dt>
          <dd className={`font-mono text-xs ${online ? 'text-ok' : 'text-ink-400'}`}>{online ? 'online' : 'offline'}</dd>
          <dt className="text-[11px] uppercase tracking-wider text-ink-400">Last seen</dt>
          <dd className="font-mono text-xs">{ago(device.last_seen, now)}</dd>
          <dt className="text-[11px] uppercase tracking-wider text-ink-400">WiFi RSSI</dt>
          <dd className="flex items-center gap-2 font-mono text-xs">{device.rssi != null ? `${device.rssi} dBm` : '–'} <SignalBars rssi={device.rssi} /></dd>
          <dt className="text-[11px] uppercase tracking-wider text-ink-400">Firmware</dt>
          <dd className="font-mono">{device.fw_version ?? '–'}</dd>
          <dt className="text-[11px] uppercase tracking-wider text-ink-400">ESP uptime</dt>
          <dd className="font-mono text-xs">{duration(device.uptime_s)}</dd>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <Flag ok={device.fpga_ok} label="FPGA" />
          <Flag ok={device.mpu_ok} label="MPU6050" />
          <Flag ok={device.oled_ok} label="OLED" />
        </div>
      </Card>

      <Card title="Command log (last 50)" className="lg:col-span-3">
        {commands.length === 0 ? (
          <Empty>No commands sent yet.</Empty>
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="font-mono text-[10px] uppercase tracking-widest text-ink-500">
                <tr>
                  <th className="px-4 py-2">#</th>
                  <th className="px-2 py-2">Sent</th>
                  <th className="px-2 py-2">Command</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Result</th>
                  <th className="px-4 py-2">Finished</th>
                </tr>
              </thead>
              <tbody>
                {commands.map((c) => (
                  <tr key={c.id} className="border-t border-ink-700">
                    <td className="px-4 py-1.5 font-mono text-ink-500">{c.id}</td>
                    <td className="px-2 py-1.5 font-mono text-xs text-ink-300">{dateTime(c.created_at)}</td>
                    <td className="px-2 py-1.5">
                      {COMMAND_LABEL[c.type]}
                      {c.type === 'dump' && c.payload && <span className="text-ink-400"> #{String(c.payload.fpga_event_id)}</span>}
                    </td>
                    <td className="px-2 py-1.5"><StatusPill status={c.status} /></td>
                    <td className="px-2 py-1.5 font-mono text-xs">{c.result ?? ''}</td>
                    <td className="px-4 py-1.5 font-mono text-xs text-ink-400">{c.done_at ? dateTime(c.done_at) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
