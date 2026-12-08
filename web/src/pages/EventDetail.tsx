import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Line } from 'react-chartjs-2'
import type { ChartOptions } from 'chart.js'
import { supabase } from '../lib/supabase'
import type { BlackBoxEvent, EventSamples } from '../lib/types'
import { EVENT_TYPE, dateTime, errorText, g } from '../lib/format'
import { COLORS } from '../lib/charts'
import { download, excelDate, toCsv } from '../lib/csv'
import { Button, Card, Empty, ErrorBox, Spinner, Stat } from '../components/ui'
import { CommandButton } from '../components/CommandButton'

export default function EventDetail() {
  const { id } = useParams()
  const [ev, setEv] = useState<BlackBoxEvent | null>(null)
  const [samples, setSamples] = useState<EventSamples | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [zoom, setZoom] = useState(false) // false = whole window, true = crash +/- 0.5 s

  useEffect(() => {
    const eventId = Number(id)
    if (!Number.isInteger(eventId)) {
      setError('Invalid event id')
      setLoading(false)
      return
    }
    const load = () =>
      Promise.all([
        supabase.from('events').select('*').eq('id', eventId).maybeSingle(),
        supabase.from('event_samples').select('*').eq('event_id', eventId).maybeSingle(),
      ]).then(([e, s]) => {
        if (e.error || s.error) setError(errorText(e.error ?? s.error))
        else if (!e.data) setError('Event not found')
        else {
          setEv(e.data as BlackBoxEvent)
          setNotes((e.data as BlackBoxEvent).notes ?? '')
          setSamples((s.data as EventSamples) ?? null)
        }
        setLoading(false)
      })
    load()
    // a "dump" re-upload replaces the waveform -> reload when the event row changes
    const ch = supabase
      .channel(`event-${eventId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `id=eq.${eventId}` }, () => load())
      .subscribe()
    return () => {
      supabase.removeChannel(ch)
    }
  }, [id])

  // x axis in seconds: sample i is at (i - pre_samples) / sample_hz, crash at 0
  const t = useMemo(() => {
    if (!ev || !samples) return []
    return samples.force.map((_, i) => (i - ev.pre_samples) / ev.sample_hz)
  }, [ev, samples])

  const data = useMemo(() => {
    if (!samples) return { datasets: [] }
    const line = (label: string, arr: number[], color: string, width = 1) => ({
      label,
      data: arr.map((v, i) => ({ x: t[i], y: v / 100 })),
      borderColor: color,
      pointRadius: 0,
      borderWidth: width,
    })
    return {
      datasets: [
        line('force', samples.force, COLORS.force, 2),
        line('ax', samples.ax, COLORS.ax),
        line('ay', samples.ay, COLORS.ay),
        line('az', samples.az, COLORS.az),
      ],
    }
  }, [samples, t])

  const options = useMemo<ChartOptions<'line'>>(
    () => ({
      parsing: false,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      scales: {
        x: { type: 'linear', min: zoom ? -0.5 : t[0], max: zoom ? 0.5 : t[t.length - 1], title: { display: true, text: 'time from crash (s)' } },
        y: { title: { display: true, text: 'g' } },
      },
      plugins: {
        legend: { labels: { boxWidth: 12 } },
        tooltip: {
          callbacks: {
            title: (items) => `t = ${(items[0]?.parsed.x ?? 0).toFixed(3)} s`,
            label: (c) => `${c.dataset.label}: ${(c.parsed.y ?? 0) >= 0 ? '+' : ''}${(c.parsed.y ?? 0).toFixed(2)} g`,
          },
        },
        annotation: {
          annotations: {
            pre: { type: 'box', xMax: 0, backgroundColor: 'rgba(148,163,184,0.06)', borderWidth: 0 },
            crash: {
              type: 'line',
              xMin: 0,
              xMax: 0,
              borderColor: COLORS.acc,
              borderWidth: 2,
              label: { display: true, content: 'crash (t = 0)', position: 'start', backgroundColor: COLORS.acc, color: '#fff', font: { size: 11 } },
            },
          },
        },
      },
    }),
    [t, zoom],
  )

  async function save(patch: Partial<Pick<BlackBoxEvent, 'notes' | 'acknowledged'>>) {
    if (!ev) return
    setSaving(true)
    setSavedMsg(null)
    const { data, error } = await supabase.from('events').update(patch).eq('id', ev.id).select('*').single()
    setSaving(false)
    if (error) setSavedMsg(`Error: ${errorText(error)}`)
    else {
      setEv(data as BlackBoxEvent)
      setSavedMsg('Saved ✓')
    }
  }

  function exportCsv() {
    if (!ev || !samples) return
    const rows = samples.force.map((f, i) => [
      i,
      t[i].toFixed(4),
      (samples.ax[i] / 100).toFixed(2),
      (samples.ay[i] / 100).toFixed(2),
      (samples.az[i] / 100).toFixed(2),
      (f / 100).toFixed(2),
    ])
    const csv = toCsv(['sample', 't_s', 'ax_g', 'ay_g', 'az_g', 'force_g'], rows)
    download(`event_${ev.id}_${excelDate(ev.ts).replace(/[: ]/g, '-')}.csv`, csv)
  }

  if (loading) return <Spinner />
  if (error) return <ErrorBox>{error}</ErrorBox>
  if (!ev) return null
  const type = EVENT_TYPE[ev.type]

  return (
    <div className="space-y-4">
      <Link to="/events" className="text-sm text-slate-400 hover:text-white">← All events</Link>
      <Card
        title={<span className={type.text}>{type.icon} {type.label}</span>}
        right={<span className="text-sm text-slate-400">{dateTime(ev.ts)}</span>}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Peak" value={g(ev.peak_g100)} unit="g" />
          <Stat label="Delta-V" value={(ev.delta_v_cms / 100).toFixed(2)} unit="m/s" />
          <Stat label="Duration" value={ev.duration_ms} unit="ms" />
          <Stat label="Samples" value={`${ev.pre_samples}+${ev.post_samples}`} unit={`@ ${ev.sample_hz} Hz`} />
        </div>
        <div className="mt-2 text-xs text-slate-400">
          FPGA event #{ev.fpga_event_id} · pre window {(ev.pre_samples / ev.sample_hz).toFixed(2)} s · post window {(ev.post_samples / ev.sample_hz).toFixed(2)} s
        </div>
      </Card>

      <Card
        title="Crash waveform"
        right={
          samples && (
            <div className="flex gap-2">
              <Button onClick={() => setZoom((z) => !z)}>{zoom ? 'Full window' : 'Zoom ±0.5 s'}</Button>
              <Button onClick={exportCsv}>CSV</Button>
            </div>
          )
        }
      >
        <div className="h-72 sm:h-96">
          {samples ? <Line data={data} options={options} /> : <Empty>No waveform stored. Try “Request dump again”.</Empty>}
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card title="Notes">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={4}
            maxLength={2000}
            placeholder="What happened? (e.g. toy car hit the book stack)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm outline-none focus:border-sky-500"
          />
          <div className="mt-2 flex items-center gap-3">
            <Button onClick={() => save({ notes })} disabled={saving || notes === (ev.notes ?? '')}>Save notes</Button>
            {savedMsg && <span className="text-xs text-slate-400">{savedMsg}</span>}
          </div>
        </Card>
        <Card title="Actions">
          <div className="flex flex-col gap-3">
            <Button tone={ev.acknowledged ? 'default' : 'primary'} onClick={() => save({ acknowledged: !ev.acknowledged })} disabled={saving}>
              {ev.acknowledged ? 'Acknowledged ✓ (undo)' : 'Acknowledge'}
            </Button>
            <CommandButton type="dump" payload={{ fpga_event_id: ev.fpga_event_id }} label="Request dump again" />
            <p className="text-xs text-slate-400">The FPGA keeps the last 8 events; older ones cannot be dumped again.</p>
          </div>
        </Card>
      </div>
    </div>
  )
}
