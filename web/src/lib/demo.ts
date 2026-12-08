// Demo mode: a tiny in-memory stand-in for the Supabase client, so the web
// app can run with NO backend (UI work, screenshots, offline demos).
// It is used only when VITE_DEMO=1 or when the Supabase env vars are missing.
// It supports just the calls this app makes; it is not a general Supabase mock.
import type { BlackBoxEvent, Command, Device, DeviceConfig, EventSamples, LiveStatus, Telemetry } from './types'

type Row = Record<string, unknown>
type Listener = { table: string; event: string; filter?: string; cb: (p: { new: Row }) => void }

const DEVICE_ID = '00000000-0000-4000-8000-000000000001'
const iso = (ms: number) => new Date(ms).toISOString()
const rnd = (a: number, b: number) => a + Math.random() * (b - a)


// ---------- in-memory database ----------
const db = {
  devices: [] as Device[],
  device_config: [] as DeviceConfig[],
  telemetry: [] as Telemetry[],
  commands: [] as Command[],
  events: [] as BlackBoxEvent[],
  event_samples: [] as EventSamples[],
}
let telId = 1
let cmdId = 1
let evId = 1
let lastClearAt = 0
const listeners = new Set<Listener>()

function emit(table: string, event: 'INSERT' | 'UPDATE', row: Row) {
  for (const l of listeners) {
    if (l.table !== table || (l.event !== '*' && l.event !== event)) continue
    if (l.filter) {
      const [col, val] = l.filter.split('=eq.')
      if (String(row[col]) !== val) continue
    }
    queueMicrotask(() => l.cb({ new: { ...row } }))
  }
}

function makeSamples(peak: number, hz: number, pre: number, post: number) {
  const ax: number[] = [], ay: number[] = [], az: number[] = [], force: number[] = []
  const dir = rnd(0, Math.PI * 2)
  for (let i = 0; i < pre + post; i++) {
    const t = (i - pre) / hz
    const pulse = t >= 0 ? peak * Math.exp(-t * 18) * Math.abs(Math.cos(t * 40)) : 0
    const x = Math.round(Math.cos(dir) * pulse + rnd(-6, 6))
    const y = Math.round(Math.sin(dir) * pulse + rnd(-6, 6))
    const z = Math.round(100 + (t >= 0 ? pulse * 0.25 * Math.sin(t * 25) : 0) + rnd(-4, 4))
    ax.push(x); ay.push(y); az.push(z)
    force.push(Math.round(Math.sqrt(x * x + y * y + z * z)))
  }
  return { ax, ay, az, force }
}

function addEvent(ts: number, type: BlackBoxEvent['type'], peak: number, emitIt: boolean) {
  const hz = 200, pre = 600, post = 600
  const ev: BlackBoxEvent = {
    id: evId,
    device_id: DEVICE_ID,
    fpga_event_id: evId % 256,
    ts: iso(ts),
    type,
    peak_g100: peak,
    delta_v_cms: Math.round(peak * rnd(0.25, 0.45)),
    duration_ms: Math.round(rnd(40, 160)),
    pre_samples: pre,
    post_samples: post,
    sample_hz: hz,
    acknowledged: !emitIt && Math.random() < 0.6,
    notes: null,
    created_at: iso(ts),
  }
  evId++
  db.events.push(ev)
  db.event_samples.push({ event_id: ev.id, ...makeSamples(peak, hz, pre, post) })
  if (emitIt) emit('events', 'INSERT', ev as unknown as Row)
  return ev
}

// ---------- live simulator ----------
let status: LiveStatus = 'N'
let peak = 100
let crashLeft = 0 // seconds of high force left
let latchedFor = 0
let nextCrashIn = 18

function seed() {
  const now = Date.now()
  db.devices.push({
    id: DEVICE_ID, name: 'Demo car', fw_version: 'esp-2.0.0', last_seen: iso(now), rssi: -58,
    uptime_s: 4210, fpga_ok: true, mpu_ok: true, oled_ok: true, created_at: iso(now - 9 * 86_400_000),
  })
  db.device_config.push({
    device_id: DEVICE_ID, warn_g100: 200, acc_g100: 300, buzzer_enabled: true, rollover_enabled: true,
    freefall_enabled: false, stream_div: 10, updated_at: iso(now - 3_600_000), applied_at: iso(now - 3_590_000),
  })
  // 2 hours of 1-second history with a few bumps
  for (let t = now - 2 * 3_600_000; t < now; t += 1000) {
    const bump = Math.random() < 0.003 ? rnd(150, 260) : 0
    const f = Math.round(100 + rnd(-8, 8) + bump)
    db.telemetry.push({
      id: telId++, device_id: DEVICE_ID, ts: iso(t), force_g100: f, max_force_g100: f + Math.round(rnd(0, 12)),
      peak_g100: 100, ax: Math.round(rnd(-10, 10)), ay: Math.round(rnd(-10, 10)), az: Math.round(100 + rnd(-5, 5)),
      status: f >= 200 ? 'W' : 'N',
    })
  }
  addEvent(now - 6 * 86_400_000, 'A', 512, false)
  addEvent(now - 3 * 86_400_000, 'W', 236, false)
  addEvent(now - 2 * 86_400_000, 'R', 188, false)
  addEvent(now - 26 * 3_600_000, 'F', 42, false)
  addEvent(now - 50 * 60_000, 'A', 431, false)
  lastClearAt = now - 40 * 60_000
}

function tick() {
  const now = Date.now()
  const cfg = db.device_config[0]
  let f: number, ax: number, ay: number, az: number

  nextCrashIn--
  if (nextCrashIn <= 0 && status !== 'A') {
    crashLeft = 2
    nextCrashIn = Math.round(rnd(45, 70))
  }
  if (crashLeft > 0) {
    crashLeft--
    f = Math.round(rnd(cfg.acc_g100 * 1.2, cfg.acc_g100 * 1.9))
    const dir = rnd(0, Math.PI * 2)
    ax = Math.round(Math.cos(dir) * f * 0.9); ay = Math.round(Math.sin(dir) * f * 0.9); az = Math.round(rnd(60, 160))
    if (status !== 'A') {
      status = 'A'
      latchedFor = 0
      addEvent(now, 'A', f, true)
    }
  } else if (nextCrashIn <= 3 && status !== 'A') {
    f = Math.round(rnd(cfg.warn_g100 * 0.95, cfg.acc_g100 * 0.95))
    ax = Math.round(rnd(-f, f) * 0.6); ay = Math.round(rnd(-f, f) * 0.6); az = 100
    status = 'W'
  } else {
    const wob = Math.sin(now / 2300) * 18
    ax = Math.round(wob + rnd(-9, 9)); ay = Math.round(Math.cos(now / 3100) * 14 + rnd(-9, 9)); az = Math.round(100 + rnd(-6, 6))
    f = Math.round(Math.sqrt(ax * ax + ay * ay + az * az))
    if (status === 'W') status = 'N'
  }
  if (status === 'A' && ++latchedFor > 25) status = 'N' // auto-clear in demo
  peak = Math.max(peak, f)

  const row: Telemetry = {
    id: telId++, device_id: DEVICE_ID, ts: iso(now), force_g100: f, max_force_g100: f + Math.round(rnd(0, 15)),
    peak_g100: peak, ax, ay, az, status,
  }
  db.telemetry.push(row)
  if (db.telemetry.length > 9000) db.telemetry.splice(0, db.telemetry.length - 9000)
  emit('telemetry', 'INSERT', row as unknown as Row)

  const d = db.devices[0]
  d.last_seen = iso(now)
  d.uptime_s = (d.uptime_s ?? 0) + 1
  if (Math.random() < 0.2) d.rssi = Math.round(rnd(-66, -52))
  emit('devices', 'UPDATE', d as unknown as Row)
}

function runCommand(c: Command) {
  setTimeout(() => {
    c.status = 'sent'
    emit('commands', 'UPDATE', c as unknown as Row)
  }, 350)
  setTimeout(() => {
    c.status = 'done'
    c.result = 'ok'
    c.done_at = iso(Date.now())
    if (c.type === 'clear') {
      status = 'N'
      peak = 100
      lastClearAt = Date.now()
    }
    if (c.type === 'config') {
      const cfg = db.device_config[0]
      cfg.applied_at = iso(Date.now())
      emit('device_config', 'UPDATE', cfg as unknown as Row)
    }
    emit('commands', 'UPDATE', c as unknown as Row)
  }, 900)
}

let started = false
function start() {
  if (started) return
  started = true
  seed()
  setInterval(tick, 1000)
}

// ---------- query builder ----------
type Filter = (r: Row) => boolean

function tableRows(table: string): Row[] {
  const raw = db as unknown as Record<string, Row[]>
  if (table === 'latest_telemetry') {
    const last = db.telemetry[db.telemetry.length - 1]
    return last ? [last as unknown as Row] : []
  }
  if (table === 'device_accident_count') {
    const n = db.events.filter((e) => e.type === 'A' && new Date(e.ts).getTime() > lastClearAt).length
    return [{ device_id: DEVICE_ID, accidents_since_clear: n }]
  }
  return raw[table] ?? []
}

class Query implements PromiseLike<{ data: unknown; error: null }> {
  private filters: Filter[] = []
  private sort: { col: string; asc: boolean } | null = null
  private max = Infinity
  private mode: 'many' | 'single' | 'maybe' = 'many'
  private op: 'select' | 'insert' | 'update' = 'select'
  private payload: Row = {}
  private table: string
  constructor(table: string) {
    this.table = table
  }

  select() { return this }
  eq(col: string, v: unknown) { this.filters.push((r) => r[col] === v); return this }
  in(col: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[col])); return this }
  gte(col: string, v: string) { this.filters.push((r) => String(r[col]) >= v); return this }
  lt(col: string, v: string) { this.filters.push((r) => String(r[col]) < v); return this }
  order(col: string, o?: { ascending?: boolean }) { this.sort = { col, asc: o?.ascending ?? true }; return this }
  limit(n: number) { this.max = n; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybe'; return this }
  insert(row: Row) { this.op = 'insert'; this.payload = row; return this }
  update(patch: Row) { this.op = 'update'; this.payload = patch; return this }

  private run(): unknown {
    if (this.op === 'insert' && this.table === 'commands') {
      const c: Command = {
        id: cmdId++, device_id: String(this.payload.device_id), type: this.payload.type as Command['type'],
        payload: (this.payload.payload as Record<string, unknown>) ?? {}, status: 'pending', result: null,
        created_by: 'demo', created_at: iso(Date.now()), done_at: null,
      }
      db.commands.push(c)
      emit('commands', 'INSERT', c as unknown as Row)
      runCommand(c)
      return this.mode === 'many' ? [c] : c
    }
    let rows = tableRows(this.table).filter((r) => this.filters.every((f) => f(r)))
    if (this.op === 'update') {
      for (const r of rows) {
        Object.assign(r, this.payload)
        emit(this.table, 'UPDATE', r)
      }
    }
    if (this.sort) {
      const { col, asc } = this.sort
      rows = [...rows].sort((a, b) => (a[col]! < b[col]! ? -1 : a[col]! > b[col]! ? 1 : 0) * (asc ? 1 : -1))
    }
    rows = rows.slice(0, this.max).map((r) => ({ ...r }))
    if (this.mode === 'many') return rows
    return rows[0] ?? null
  }

  then<A = { data: unknown; error: null }, B = never>(
    ok?: ((v: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    bad?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return new Promise<{ data: unknown; error: null }>((res) => setTimeout(() => res({ data: this.run(), error: null }), 60)).then(ok, bad)
  }
}

function rpc(name: string, a: Record<string, unknown>) {
  return new Promise<{ data: unknown; error: null }>((res) =>
    setTimeout(() => {
      if (name === 'save_device_config') {
        const cfg = db.device_config[0]
        Object.assign(cfg, {
          warn_g100: a.p_warn_g100, acc_g100: a.p_acc_g100, buzzer_enabled: a.p_buzzer_enabled,
          rollover_enabled: a.p_rollover_enabled, freefall_enabled: a.p_freefall_enabled, stream_div: a.p_stream_div,
          updated_at: iso(Date.now()),
        })
        emit('device_config', 'UPDATE', cfg as unknown as Row)
        const c: Command = {
          id: cmdId++, device_id: DEVICE_ID, type: 'config', payload: {}, status: 'pending', result: null,
          created_by: 'demo', created_at: iso(Date.now()), done_at: null,
        }
        db.commands.push(c)
        emit('commands', 'INSERT', c as unknown as Row)
        runCommand(c)
        return res({ data: c.id, error: null })
      }
      if (name === 'telemetry_history') {
        const from = new Date(String(a.p_from)).getTime()
        const to = new Date(String(a.p_to)).getTime()
        const step = Math.max(1000, Math.ceil((to - from) / Number(a.p_max_points ?? 1000) / 1000) * 1000)
        const buckets = new Map<number, Telemetry[]>()
        for (const r of db.telemetry) {
          const t = new Date(r.ts).getTime()
          if (t < from || t >= to) continue
          const k = Math.floor(t / step) * step
          if (!buckets.has(k)) buckets.set(k, [])
          buckets.get(k)!.push(r)
        }
        const rank = { N: 0, S: 1, W: 2, A: 3 } as const
        const data = [...buckets.entries()].sort((x, y) => x[0] - y[0]).map(([k, rs]) => ({
          bucket: iso(k),
          force_avg: Math.round(rs.reduce((s, r) => s + r.force_g100, 0) / rs.length),
          force_max: Math.max(...rs.map((r) => r.max_force_g100)),
          peak: Math.max(...rs.map((r) => r.peak_g100)),
          samples: rs.length,
          worst_status: rs.reduce<LiveStatus>((w, r) => (rank[r.status] > rank[w] ? r.status : w), 'N'),
        }))
        return res({ data, error: null })
      }
      res({ data: null, error: null })
    }, 80),
  )
}

// ---------- auth (any email / password works) ----------
type AuthCb = (event: string, session: unknown) => void
const authCbs = new Set<AuthCb>()
const fakeSession = { user: { id: 'demo-user', email: 'demo@example.com' }, access_token: 'demo' }
let session: typeof fakeSession | null = sessionStorage.getItem('demo-signed-out') ? null : fakeSession

export function createDemoClient() {
  start()
  return {
    from: (table: string) => new Query(table),
    rpc,
    channel: () => {
      const mine: Listener[] = []
      const ch = {
        on: (_t: string, o: { event: string; table: string; filter?: string }, cb: Listener['cb']) => {
          mine.push({ table: o.table, event: o.event, filter: o.filter, cb })
          return ch
        },
        subscribe: () => {
          mine.forEach((l) => listeners.add(l))
          return ch
        },
        _mine: mine,
      }
      return ch
    },
    removeChannel: (ch: { _mine: Listener[] }) => {
      ch._mine.forEach((l) => listeners.delete(l))
      return Promise.resolve('ok')
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      onAuthStateChange: (cb: AuthCb) => {
        authCbs.add(cb)
        return { data: { subscription: { unsubscribe: () => authCbs.delete(cb) } } }
      },
      signInWithPassword: async () => {
        session = fakeSession
        sessionStorage.removeItem('demo-signed-out')
        authCbs.forEach((cb) => cb('SIGNED_IN', session))
        return { data: { session }, error: null }
      },
      signOut: async () => {
        session = null
        sessionStorage.setItem('demo-signed-out', '1')
        authCbs.forEach((cb) => cb('SIGNED_OUT', null))
        return { error: null }
      },
    },
  }
}

