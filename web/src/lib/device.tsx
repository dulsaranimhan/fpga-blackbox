// DeviceProvider: one place that loads the selected device's data and
// keeps it live with Supabase Realtime. Every page reads from here, so
// there is only ONE Realtime channel per device.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import { DEVICE_COLUMNS, type BlackBoxEvent, type Command, type CommandType, type Device, type DeviceConfig, type DisplayStatus, type Telemetry } from './types'
import { OFFLINE_AFTER_MS, EVENT_TYPE, g, errorText } from './format'
import { useToast } from '../components/Toast'

const LIVE_WINDOW_MS = 5 * 60 * 1000

interface DeviceState {
  loading: boolean
  error: string | null
  devices: Device[]
  device: Device | null
  selectDevice: (id: string) => void
  config: DeviceConfig | null
  telemetry: Telemetry[] // last 5 minutes, oldest first
  latest: Telemetry | null
  commands: Command[] // last 50, newest first
  accidentCount: number | null
  now: number
  online: boolean
  displayStatus: DisplayStatus
  sendCommand: (type: CommandType, payload?: Record<string, unknown>) => Promise<number>
  reloadConfig: () => Promise<void>
}

const Ctx = createContext<DeviceState | null>(null)

export function useDevice() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useDevice outside DeviceProvider')
  return v
}

export function DeviceProvider({ children }: { children: ReactNode }) {
  const toast = useToast()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [devices, setDevices] = useState<Device[]>([])
  const [deviceId, setDeviceId] = useState<string | null>(() => localStorage.getItem('deviceId'))
  const [config, setConfig] = useState<DeviceConfig | null>(null)
  const [telemetry, setTelemetry] = useState<Telemetry[]>([])
  const [latest, setLatest] = useState<Telemetry | null>(null)
  const [commands, setCommands] = useState<Command[]>([])
  const [accidentCount, setAccidentCount] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const toastRef = useRef(toast)
  useEffect(() => {
    toastRef.current = toast
  }, [toast])

  // 1-second clock (OFFLINE detection, "x s ago", pruning the live chart)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Load the list of devices once.
  useEffect(() => {
    supabase
      .from('devices')
      .select(DEVICE_COLUMNS)
      .order('created_at')
      .then(({ data, error }) => {
        if (error) {
          setError(errorText(error))
          setLoading(false)
          return
        }
        const list = (data ?? []) as Device[]
        setDevices(list)
        if (list.length === 0) setLoading(false)
        setDeviceId((cur) => (cur && list.some((d) => d.id === cur) ? cur : list[0]?.id ?? null))
      })
  }, [])

  const device = devices.find((d) => d.id === deviceId) ?? null

  const loadAccidentCount = useCallback(async (id: string) => {
    const { data } = await supabase.from('device_accident_count').select('accidents_since_clear').eq('device_id', id).maybeSingle()
    setAccidentCount(data?.accidents_since_clear ?? 0)
  }, [])

  const reloadConfig = useCallback(async () => {
    if (!deviceId) return
    const { data } = await supabase.from('device_config').select('*').eq('device_id', deviceId).maybeSingle()
    setConfig((data as DeviceConfig) ?? null)
  }, [deviceId])

  // Load the selected device's data, then follow it with Realtime.
  useEffect(() => {
    if (!deviceId) return
    let cancelled = false
    setLoading(true)
    setError(null)

    const since = new Date(Date.now() - LIVE_WINDOW_MS).toISOString()
    Promise.all([
      supabase.from('device_config').select('*').eq('device_id', deviceId).maybeSingle(),
      supabase.from('telemetry').select('*').eq('device_id', deviceId).gte('ts', since).order('ts', { ascending: true }).limit(1000),
      supabase.from('latest_telemetry').select('*').eq('device_id', deviceId).maybeSingle(),
      supabase.from('commands').select('*').eq('device_id', deviceId).order('id', { ascending: false }).limit(50),
    ]).then(([cfg, tel, last, cmds]) => {
      if (cancelled) return
      const err = cfg.error ?? tel.error ?? last.error ?? cmds.error
      if (err) setError(errorText(err))
      setConfig((cfg.data as DeviceConfig) ?? null)
      setTelemetry((tel.data as Telemetry[]) ?? [])
      setLatest((last.data as Telemetry) ?? null)
      setCommands((cmds.data as Command[]) ?? [])
      setLoading(false)
    })
    loadAccidentCount(deviceId)

    const channel = supabase
      .channel(`device-${deviceId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'telemetry', filter: `device_id=eq.${deviceId}` }, (p) => {
        const row = p.new as Telemetry
        setTelemetry((all) => {
          const next = [...all, row]
          next.sort((a, b) => a.ts.localeCompare(b.ts))
          return next
        })
        setLatest((cur) => (!cur || row.ts >= cur.ts ? row : cur))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commands', filter: `device_id=eq.${deviceId}` }, (p) => {
        const row = p.new as Command
        setCommands((all) => [row, ...all.filter((c) => c.id !== row.id)].sort((a, b) => b.id - a.id).slice(0, 50))
        if (row.type === 'clear' && row.status === 'done') loadAccidentCount(deviceId)
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter: `device_id=eq.${deviceId}` }, (p) => {
        const ev = p.new as BlackBoxEvent
        toastRef.current({
          text: `${EVENT_TYPE[ev.type]?.icon ?? ''} New event: ${EVENT_TYPE[ev.type]?.label ?? ev.type}, peak ${g(ev.peak_g100)} g`,
          tone: ev.type === 'A' ? 'danger' : 'info',
          link: `/events/${ev.id}`,
        })
        loadAccidentCount(deviceId)
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'device_config', filter: `device_id=eq.${deviceId}` }, (p) => {
        setConfig(p.new as DeviceConfig)
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'devices', filter: `id=eq.${deviceId}` }, (p) => {
        const d = p.new as Device
        setDevices((all) => all.map((x) => (x.id === d.id ? { ...x, ...d } : x)))
      })
      .subscribe()

    return () => {
      cancelled = true
      supabase.removeChannel(channel)
    }
  }, [deviceId, loadAccidentCount])

  // Drop live-chart rows older than 5 minutes.
  useEffect(() => {
    const cutoff = new Date(now - LIVE_WINDOW_MS).toISOString()
    setTelemetry((all) => (all.length && all[0].ts < cutoff ? all.filter((r) => r.ts >= cutoff) : all))
  }, [now])

  const selectDevice = useCallback((id: string) => {
    localStorage.setItem('deviceId', id)
    setDeviceId(id)
  }, [])

  const sendCommand = useCallback(
    async (type: CommandType, payload: Record<string, unknown> = {}) => {
      if (!deviceId) throw new Error('No device selected')
      const { data, error } = await supabase.from('commands').insert({ device_id: deviceId, type, payload }).select('*').single()
      if (error) throw error
      const row = data as Command
      setCommands((all) => [row, ...all.filter((c) => c.id !== row.id)].slice(0, 50))
      return row.id
    },
    [deviceId],
  )

  const online = !!device?.last_seen && now - new Date(device.last_seen).getTime() <= OFFLINE_AFTER_MS
  const displayStatus: DisplayStatus = !device ? 'UNKNOWN' : !online ? 'OFFLINE' : latest ? latest.status : 'UNKNOWN'

  const value = useMemo<DeviceState>(
    () => ({
      loading, error, devices, device, selectDevice, config, telemetry, latest, commands,
      accidentCount, now, online, displayStatus, sendCommand, reloadConfig,
    }),
    [loading, error, devices, device, selectDevice, config, telemetry, latest, commands, accidentCount, now, online, displayStatus, sendCommand, reloadConfig],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
