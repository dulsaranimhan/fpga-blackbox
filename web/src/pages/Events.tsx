import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import type { BlackBoxEvent, EventType } from '../lib/types'
import { EVENT_TYPE, dateTime, errorText, g } from '../lib/format'
import { Card, Chip, Empty, ErrorBox, Spinner, inputCls } from '../components/ui'
import { Icon } from '../components/Icon'

const TYPES: EventType[] = ['A', 'W', 'R', 'F']

export default function Events() {
  const { device } = useDevice()
  // depend on the id only: the device row changes every second (last_seen)
  const deviceId = device?.id
  const navigate = useNavigate()
  const [events, setEvents] = useState<BlackBoxEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [types, setTypes] = useState<EventType[]>(TYPES)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  useEffect(() => {
    if (!deviceId) return
    let q = supabase.from('events').select('*').eq('device_id', deviceId).in('type', types.length ? types : ['-'])
    if (from) q = q.gte('ts', new Date(`${from}T00:00:00`).toISOString())
    if (to) q = q.lt('ts', new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000).toISOString())
    q.order('ts', { ascending: false })
      .limit(500)
      .then(({ data, error }) => {
        if (error) setError(errorText(error))
        else {
          setError(null)
          setEvents(data as BlackBoxEvent[])
        }
      })
  }, [deviceId, types, from, to])

  // Realtime: add new events to the list as they arrive (the toast is global)
  useEffect(() => {
    if (!deviceId) return
    const ch = supabase
      .channel(`events-list-${deviceId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter: `device_id=eq.${deviceId}` }, (p) => {
        const ev = p.new as BlackBoxEvent
        setEvents((all) => (all && types.includes(ev.type) ? [ev, ...all.filter((e) => e.id !== ev.id)] : all))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `device_id=eq.${deviceId}` }, (p) => {
        const ev = p.new as BlackBoxEvent
        setEvents((all) => all?.map((e) => (e.id === ev.id ? ev : e)) ?? all)
      })
      .subscribe()
    return () => {
      supabase.removeChannel(ch)
    }
  }, [deviceId, types])

  const toggle = (t: EventType) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))

  const unread = events?.filter((e) => !e.acknowledged).length ?? 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-ink-500">Black box log</div>
          <h1 className="text-3xl font-bold tracking-tight">Events</h1>
        </div>
        {events && (
          <div className="flex gap-2 font-mono text-xs">
            <span className="rounded-lg border border-ink-700 bg-ink-900 px-3 py-1.5">{events.length} total</span>
            {unread > 0 && <span className="rounded-lg border border-bb/50 bg-bb/10 px-3 py-1.5 text-bb">{unread} new</span>}
          </div>
        )}
      </div>

      <Card title="Filters">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-2">
            {TYPES.map((t) => (
              <Chip key={t} active={types.includes(t)} onClick={() => toggle(t)} color={EVENT_TYPE[t].hex}>
                <Icon name={EVENT_TYPE[t].icon} className="h-3.5 w-3.5" /> {EVENT_TYPE[t].label}
              </Chip>
            ))}
          </div>
          <div className="ml-auto flex gap-3">
            <label className="text-xs">
              <span className="mb-1 block font-semibold uppercase tracking-wider text-ink-400">From</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
            </label>
            <label className="text-xs">
              <span className="mb-1 block font-semibold uppercase tracking-wider text-ink-400">To</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
            </label>
          </div>
        </div>
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}
      {!events && !error && <Spinner />}
      {events && events.length === 0 && <Empty>No events match the filters</Empty>}
      {events && events.length > 0 && (
        <ul className="space-y-2">
          {events.map((e, i) => {
            const t = EVENT_TYPE[e.type]
            return (
              <li key={e.id} className="rise" style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                <button
                  onClick={() => navigate(`/events/${e.id}`)}
                  className="group relative flex w-full items-center gap-4 overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/80 p-3 pl-5 text-left transition hover:border-ink-500 hover:bg-ink-850"
                >
                  <span className="absolute inset-y-0 left-0 w-1" style={{ background: t.hex }} />
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ background: `${t.hex}1f`, color: t.hex }}>
                    <Icon name={t.icon} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={`font-semibold ${t.text}`}>{t.label}</span>
                      {!e.acknowledged && <span className="rounded-md bg-bb px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-ink-950">new</span>}
                    </span>
                    <span className="block truncate font-mono text-xs text-ink-400">
                      {dateTime(e.ts)} · #{e.fpga_event_id}{e.notes ? ` · ${e.notes}` : ''}
                    </span>
                  </span>
                  <span className="hidden gap-6 text-right font-mono sm:flex">
                    <span><span className="block text-[9px] uppercase tracking-widest text-ink-500">Δv</span><span className="text-sm">{(e.delta_v_cms / 100).toFixed(2)}<span className="text-ink-500"> m/s</span></span></span>
                    <span><span className="block text-[9px] uppercase tracking-widest text-ink-500">dur</span><span className="text-sm">{e.duration_ms}<span className="text-ink-500"> ms</span></span></span>
                  </span>
                  <span className="w-24 text-right font-mono">
                    <span className="block text-[9px] uppercase tracking-widest text-ink-500">peak</span>
                    <span className="text-xl font-bold" style={{ color: t.hex }}>{g(e.peak_g100)}</span>
                    <span className="text-xs text-ink-500"> g</span>
                  </span>
                  <span className="text-ink-500 transition group-hover:translate-x-0.5 group-hover:text-ink-100">›</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
