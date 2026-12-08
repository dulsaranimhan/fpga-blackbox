import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import type { BlackBoxEvent, EventType } from '../lib/types'
import { EVENT_TYPE, dateTime, errorText, g } from '../lib/format'
import { Card, Empty, ErrorBox, Spinner } from '../components/ui'

const TYPES: EventType[] = ['A', 'W', 'R', 'F']

export default function Events() {
  const { device } = useDevice()
  const navigate = useNavigate()
  const [events, setEvents] = useState<BlackBoxEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [types, setTypes] = useState<EventType[]>(TYPES)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  useEffect(() => {
    if (!device) return
    let q = supabase.from('events').select('*').eq('device_id', device.id).in('type', types.length ? types : ['-'])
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
  }, [device, types, from, to])

  // Realtime: add new events to the list as they arrive (the toast is global)
  useEffect(() => {
    if (!device) return
    const ch = supabase
      .channel(`events-list-${device.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter: `device_id=eq.${device.id}` }, (p) => {
        const ev = p.new as BlackBoxEvent
        setEvents((all) => (all && types.includes(ev.type) ? [ev, ...all.filter((e) => e.id !== ev.id)] : all))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `device_id=eq.${device.id}` }, (p) => {
        const ev = p.new as BlackBoxEvent
        setEvents((all) => all?.map((e) => (e.id === ev.id ? ev : e)) ?? all)
      })
      .subscribe()
    return () => {
      supabase.removeChannel(ch)
    }
  }, [device, types])

  const toggle = (t: EventType) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))

  return (
    <div className="space-y-4">
      <Card title="Filters">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-2">
            {TYPES.map((t) => (
              <button
                key={t}
                onClick={() => toggle(t)}
                aria-pressed={types.includes(t)}
                className={`rounded-full border px-3 py-1 text-sm ${types.includes(t) ? 'border-slate-400 bg-slate-700' : 'border-slate-700 text-slate-500'}`}
              >
                {EVENT_TYPE[t].icon} {EVENT_TYPE[t].label}
              </button>
            ))}
          </div>
          <label className="text-sm">
            <span className="block text-slate-400">From</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-2 py-1" />
          </label>
          <label className="text-sm">
            <span className="block text-slate-400">To</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-2 py-1" />
          </label>
        </div>
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}
      {!events && !error && <Spinner />}
      {events && events.length === 0 && <Empty>No events match the filters.</Empty>}
      {events && events.length > 0 && (
        <Card title={`${events.length} events`}>
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-2">Time</th>
                  <th className="px-2 py-2">Type</th>
                  <th className="px-2 py-2 text-right">Peak</th>
                  <th className="px-2 py-2 text-right">Δv</th>
                  <th className="px-2 py-2 text-right">Duration</th>
                  <th className="px-4 py-2 text-center">Ack</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr
                    key={e.id}
                    onClick={() => navigate(`/events/${e.id}`)}
                    className={`cursor-pointer border-t border-slate-800 hover:bg-slate-800/60 ${!e.acknowledged ? 'font-semibold' : 'text-slate-300'}`}
                  >
                    <td className="px-4 py-2">
                      <Link to={`/events/${e.id}`} onClick={(ev) => ev.stopPropagation()}>{dateTime(e.ts)}</Link>
                    </td>
                    <td className={`px-2 py-2 ${EVENT_TYPE[e.type].text}`}>
                      {EVENT_TYPE[e.type].icon} {EVENT_TYPE[e.type].label}
                    </td>
                    <td className="px-2 py-2 text-right font-mono">{g(e.peak_g100)} g</td>
                    <td className="px-2 py-2 text-right font-mono">{(e.delta_v_cms / 100).toFixed(2)} m/s</td>
                    <td className="px-2 py-2 text-right font-mono">{e.duration_ms} ms</td>
                    <td className="px-4 py-2 text-center">{e.acknowledged ? '✓' : <span className="rounded bg-sky-800 px-1.5 text-xs">new</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
