import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import { dateTime, errorText } from '../lib/format'
import { Button, Card, Empty, ErrorBox, Spinner } from '../components/ui'
import { CommandProgress } from '../components/CommandStatus'

// Limits come from the database CHECK constraints (001_schema.sql)
const WARN = { min: 50, max: 1600 }
const ACC = { min: 100, max: 1600 }
const DIV = { min: 1, max: 100 }
const FPGA_SAMPLE_HZ = 200

interface Form {
  warn: number
  acc: number
  buzzer: boolean
  rollover: boolean
  freefall: boolean
  div: number
}

function GInput({ label, value, min, max, onChange, color }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; color: string }) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-sm font-semibold" htmlFor={label}>{label}</label>
        <div className="flex items-center gap-1">
          <input
            type="number" step={0.05} min={min / 100} max={max / 100}
            value={(value / 100).toFixed(2)}
            onChange={(e) => onChange(Math.round(Number(e.target.value) * 100))}
            className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono"
            aria-label={`${label} in g`}
          />
          <span className="text-sm text-slate-400">g</span>
        </div>
      </div>
      <input
        id={label} type="range" min={min} max={max} step={5} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full"
        style={{ accentColor: color }}
      />
      <div className="flex justify-between text-xs text-slate-500">
        <span>{(min / 100).toFixed(2)} g</span>
        <span>{(max / 100).toFixed(2)} g</span>
      </div>
    </div>
  )
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-2">
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-slate-400">{hint}</span>
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 accent-sky-500" />
    </label>
  )
}

export default function Settings() {
  const { config, device, loading, commands } = useDevice()
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [cmdId, setCmdId] = useState<number | null>(null)

  // Fill the form from the database (and when another user changes it)
  useEffect(() => {
    if (config)
      setForm({
        warn: config.warn_g100,
        acc: config.acc_g100,
        buzzer: config.buzzer_enabled,
        rollover: config.rollover_enabled,
        freefall: config.freefall_enabled,
        div: config.stream_div,
      })
  }, [config])

  if (loading) return <Spinner />
  if (!device) return <Empty>No device.</Empty>
  if (!config || !form) return <ErrorBox>This device has no config row. Create devices with tools/create-device.</ErrorBox>

  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch })
  const invalid =
    form.acc <= form.warn
      ? 'The accident threshold must be higher than the warning threshold.'
      : form.warn < WARN.min || form.warn > WARN.max || form.acc < ACC.min || form.acc > ACC.max
        ? 'A threshold is out of range.'
        : !Number.isInteger(form.div) || form.div < DIV.min || form.div > DIV.max
          ? 'Telemetry divider must be 1 to 100.'
          : null
  const changed =
    form.warn !== config.warn_g100 || form.acc !== config.acc_g100 || form.buzzer !== config.buzzer_enabled ||
    form.rollover !== config.rollover_enabled || form.freefall !== config.freefall_enabled || form.div !== config.stream_div

  // "Applied" only when the device confirmed AFTER the last change
  const applied = !!config.applied_at && new Date(config.applied_at) >= new Date(config.updated_at)
  const cmd = commands.find((c) => c.id === cmdId) ?? commands.find((c) => c.type === 'config')
  const failed = cmd?.status === 'failed' && !applied

  async function save() {
    if (!form || invalid || !device) return
    setBusy(true)
    setErr(null)
    // One database call: updates device_config AND queues a 'config' command
    const { data, error } = await supabase.rpc('save_device_config', {
      p_device_id: device.id,
      p_warn_g100: form.warn,
      p_acc_g100: form.acc,
      p_buzzer_enabled: form.buzzer,
      p_rollover_enabled: form.rollover,
      p_freefall_enabled: form.freefall,
      p_stream_div: form.div,
    })
    setBusy(false)
    if (error) setErr(errorText(error))
    else setCmdId(Number(data))
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Detection thresholds">
        <div className="space-y-6">
          <GInput label="Warning (harsh event)" value={form.warn} min={WARN.min} max={WARN.max} onChange={(v) => set({ warn: v })} color="#f59e0b" />
          <GInput label="Accident" value={form.acc} min={ACC.min} max={ACC.max} onChange={(v) => set({ acc: v })} color="#dc2626" />
        </div>
        <p className="mt-4 text-xs text-slate-400">
          The FPGA compares force = √(ax² + ay² + az²) with these values in hardware. The web only stores them and sends them to the device.
        </p>
      </Card>

      <Card title="Features">
        <Toggle label="Buzzer" hint="Warning beep and accident alarm" checked={form.buzzer} onChange={(v) => set({ buzzer: v })} />
        <Toggle label="Rollover detection" hint="|az| < 0.5 g and |ax| or |ay| > 0.8 g for > 1 s" checked={form.rollover} onChange={(v) => set({ rollover: v })} />
        <Toggle label="Free-fall detection" hint="force < 0.30 g for > 100 ms" checked={form.freefall} onChange={(v) => set({ freefall: v })} />
        <div className="py-2">
          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-semibold">Telemetry rate divider</span>
              <span className="block text-xs text-slate-400">
                FPGA sends every {form.div}th sample ≈ {(FPGA_SAMPLE_HZ / Math.max(1, form.div)).toFixed(1)} lines/s to the ESP32 (cloud stays 1 row/s)
              </span>
            </span>
            <input
              type="number" min={DIV.min} max={DIV.max} value={form.div}
              onChange={(e) => set({ div: Math.round(Number(e.target.value)) })}
              className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono"
            />
          </label>
        </div>
      </Card>

      <Card title="Save and apply" className="lg:col-span-2">
        {invalid && <ErrorBox>{invalid}</ErrorBox>}
        {err && <div className="mt-2"><ErrorBox>{err}</ErrorBox></div>}
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <Button tone="primary" onClick={save} disabled={busy || !!invalid || !changed}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
          {changed && !invalid && <span className="text-sm text-amber-300">Unsaved changes</span>}
          {!changed && (
            <span className={`text-sm font-semibold ${applied ? 'text-green-400' : failed ? 'text-red-400' : 'text-amber-300'}`} aria-live="polite">
              {applied ? 'Applied on device ✓' : failed ? 'Device did not apply the settings ✗' : 'Waiting for device…'}
            </span>
          )}
        </div>
        <CommandProgress cmd={cmd} />
        <div className="mt-3 text-xs text-slate-400">
          Saved {dateTime(config.updated_at)} · applied {dateTime(config.applied_at)}
        </div>
      </Card>
    </div>
  )
}
