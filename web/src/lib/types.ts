// Row types that mirror supabase/migrations/001_schema.sql

export type LiveStatus = 'N' | 'W' | 'A' | 'S'
export type DisplayStatus = LiveStatus | 'OFFLINE' | 'UNKNOWN'
export type EventType = 'A' | 'W' | 'R' | 'F'
export type CommandType = 'clear' | 'config' | 'buzzer_test' | 'dump' | 'ping'
export type CommandStatus = 'pending' | 'sent' | 'done' | 'failed'

export interface Device {
  id: string
  name: string
  fw_version: string | null
  last_seen: string | null
  rssi: number | null
  uptime_s: number | null
  fpga_ok: boolean | null
  mpu_ok: boolean | null
  oled_ok: boolean | null
  created_at: string
}
// key_hash is deliberately missing: logged-in users cannot read it.
export const DEVICE_COLUMNS = 'id,name,fw_version,last_seen,rssi,uptime_s,fpga_ok,mpu_ok,oled_ok,created_at'

export interface DeviceConfig {
  device_id: string
  warn_g100: number
  acc_g100: number
  buzzer_enabled: boolean
  rollover_enabled: boolean
  freefall_enabled: boolean
  stream_div: number
  updated_at: string
  applied_at: string | null
}

export interface Telemetry {
  id: number
  device_id: string
  ts: string
  force_g100: number
  max_force_g100: number
  peak_g100: number
  ax: number
  ay: number
  az: number
  status: LiveStatus
}

export interface BlackBoxEvent {
  id: number
  device_id: string
  fpga_event_id: number
  ts: string
  type: EventType
  peak_g100: number
  delta_v_cms: number
  duration_ms: number
  pre_samples: number
  post_samples: number
  sample_hz: number
  acknowledged: boolean
  notes: string | null
  created_at: string
}

export interface EventSamples {
  event_id: number
  ax: number[]
  ay: number[]
  az: number[]
  force: number[]
}

export interface Command {
  id: number
  device_id: string
  type: CommandType
  payload: Record<string, unknown> | null
  status: CommandStatus
  result: string | null
  created_by: string | null
  created_at: string
  done_at: string | null
}

export interface HistoryBucket {
  bucket: string
  force_avg: number
  force_max: number
  peak: number
  samples: number
  worst_status: LiveStatus
}
