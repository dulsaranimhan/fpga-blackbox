import { useMemo } from 'react'
import { Line } from 'react-chartjs-2'
import type { ChartOptions } from 'chart.js'
import { useDevice } from '../lib/device'
import { STATUS, ago, g, gs, duration } from '../lib/format'
import { COLORS, orangeFill, thresholdLines } from '../lib/charts'
import { Card, Empty, ErrorBox, Flag, Spinner, Stat } from '../components/ui'
import { CommandButton } from '../components/CommandButton'
import { ForceGauge, GBall, SignalBars, ZBar } from '../components/Instruments'

export default function Live() {
  const { loading, error, device, devices, latest, telemetry, config, displayStatus, online, now, accidentCount } = useDevice()

  const chartData = useMemo(
    () => ({
      datasets: [
        {
          label: 'force',
          data: telemetry.map((r) => ({ x: new Date(r.ts).getTime(), y: r.force_g100 / 100 })),
          borderColor: COLORS.force,
          backgroundColor: orangeFill,
          fill: true,
          pointRadius: 0,
          borderWidth: 2,
          tension: 0.3,
        },
        {
          label: 'max in second',
          data: telemetry.map((r) => ({ x: new Date(r.ts).getTime(), y: r.max_force_g100 / 100 })),
          borderColor: 'rgba(236,235,231,0.45)',
          pointRadius: 0,
          borderWidth: 1,
          borderDash: [3, 3],
          tension: 0.3,
        },
      ],
    }),
    [telemetry],
  )

  const options = useMemo<ChartOptions<'line'>>(
    () => ({
      parsing: false,
      scales: {
        x: { type: 'time', min: now - 5 * 60 * 1000, max: now, grid: { display: false }, time: { unit: 'minute', displayFormats: { minute: 'HH:mm' } } },
        y: { min: 0, suggestedMax: Math.max(4, ((config?.acc_g100 ?? 300) / 100) * 1.2), title: { display: true, text: 'g' } },
      },
      plugins: {
        legend: { position: 'top', align: 'end', labels: { boxWidth: 8, boxHeight: 8 } },
        annotation: { annotations: thresholdLines(config?.warn_g100, config?.acc_g100) },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${(c.parsed.y ?? 0).toFixed(2)} g` } },
      },
    }),
    [now, config?.warn_g100, config?.acc_g100],
  )

  if (loading) return <Spinner />
  if (error) return <ErrorBox>{error}</ErrorBox>
  if (devices.length === 0) return <Empty>No device yet. Create one with tools/create-device (see README).</Empty>

  const st = STATUS[displayStatus]
  const stale = !!latest && now - new Date(latest.ts).getTime() > 15_000
  const live = displayStatus !== 'OFFLINE' && displayStatus !== 'UNKNOWN'
  const isCrash = displayStatus === 'A'

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Hero: status + force gauge */}
      <section
        className={`panel scanlines relative overflow-hidden p-5 ring-1 lg:col-span-8 ${st.ring} ${isCrash ? 'flash-red' : ''}`}
        aria-live="assertive"
      >
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full blur-3xl" style={{ background: st.hex, opacity: 0.12 }} />
        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.25em] text-ink-400">
          <span className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${live ? 'bg-crash blink' : 'bg-ink-500'}`} />
            {live ? 'REC · LIVE' : 'STANDBY'}
          </span>
          <span>{device?.fw_version ?? 'fw —'}</span>
        </div>

        <div className="mt-2 grid items-center gap-4 sm:grid-cols-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.3em] text-ink-400">Status</div>
            <div className={`mt-1 text-5xl font-bold leading-none tracking-tight sm:text-6xl ${isCrash ? 'text-white' : st.text}`} style={{ textShadow: `0 0 32px ${st.hex}55` }}>
              {st.label}
            </div>
            <div className="mt-3 font-mono text-xs text-ink-400">
              {displayStatus === 'OFFLINE'
                ? `no signal > 10 s · last seen ${ago(device?.last_seen, now)}`
                : latest
                  ? `last reading ${ago(latest.ts, now)}${stale ? ' · no new data' : ''}`
                  : 'waiting for data'}
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2">
              <Stat label="Peak" value={g(latest?.peak_g100)} unit="g" accent="#ff6b1a" />
              <Stat label="Max 1s" value={g(latest?.max_force_g100)} unit="g" />
              <Stat label="Crashes" value={accidentCount ?? '–'} accent={accidentCount ? '#ff3b3b' : undefined} />
            </div>
            <div className="mt-2 font-mono text-[10px] text-ink-500">crashes counted since the last web CLEAR</div>
          </div>
          <div className="mx-auto w-full max-w-xs">
            <ForceGauge
              value={live ? latest?.force_g100 ?? null : null}
              peak={latest?.peak_g100 ?? null}
              warn={config?.warn_g100 ?? 200}
              acc={config?.acc_g100 ?? 300}
              color={st.hex}
              label="FORCE · g"
            />
          </div>
        </div>

        {/* Last 60 s as a strip of bars, coloured by status */}
        <div className="relative mt-5">
          <div className="mb-1.5 flex justify-between font-mono text-[9px] uppercase tracking-[0.25em] text-ink-500">
            <span>−60 s</span><span>flight strip</span><span>now</span>
          </div>
          <div className="flex h-10 items-end gap-[2px]">
            {Array.from({ length: 60 }, (_, i) => {
              const r = telemetry[telemetry.length - 60 + i]
              const acc = config?.acc_g100 ?? 300
              const h = r ? Math.max(8, Math.min(100, (r.max_force_g100 / (acc * 1.3)) * 100)) : 6
              return <span key={i} className="flex-1 rounded-sm" style={{ height: `${h}%`, background: r ? STATUS[r.status].hex : '#22262d', opacity: r ? 0.35 + (i / 60) * 0.65 : 1 }} />
            })}
          </div>
        </div>
      </section>

      {/* G-ball */}
      <Card title="Lateral G" tag="xy" className="lg:col-span-4">
        <div className="flex gap-3">
          <div className="flex-1"><GBall rows={telemetry} color={st.hex === '#7d838d' ? '#ff6b1a' : st.hex} /></div>
          <div className="w-6 py-2"><ZBar az={latest?.az ?? null} /></div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="X" value={gs(latest?.ax)} unit="g" accent={COLORS.ax} />
          <Stat label="Y" value={gs(latest?.ay)} unit="g" accent={COLORS.ay} />
          <Stat label="Z" value={gs(latest?.az)} unit="g" accent={COLORS.az} />
        </div>
      </Card>

      {/* Live chart */}
      <Card title="Last 5 minutes" tag="1 Hz" className="lg:col-span-8">
        <div className="h-64 sm:h-80">
          {telemetry.length === 0 ? <Empty>No telemetry in the last 5 minutes</Empty> : <Line data={chartData} options={options} />}
        </div>
      </Card>

      <div className="grid gap-4 lg:col-span-4">
        {/* Controls */}
        <Card title="Controls">
          <div className="flex flex-col gap-3">
            <CommandButton type="clear" label="Clear accident" icon="impact" tone="danger" />
            <div className="grid grid-cols-2 gap-3">
              <CommandButton type="buzzer_test" label="Buzzer" icon="bell" />
              <CommandButton type="ping" label="Ping" icon="ping" />
            </div>
            {!online && <p className="font-mono text-[11px] text-ink-400">Device offline: commands wait up to 2 min, then expire.</p>}
          </div>
        </Card>

        {/* Health */}
        <Card title="Health">
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-ink-400">Link</dt>
              <dd className={`flex items-center gap-2 font-mono text-xs font-semibold ${online ? 'text-ok' : 'text-ink-400'}`}>
                <span className={`h-2 w-2 rounded-full ${online ? 'bg-ok led' : 'bg-ink-500'}`} />
                {online ? 'ONLINE' : 'OFFLINE'}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-400">Last seen</dt>
              <dd className="font-mono text-xs">{ago(device?.last_seen, now)}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-400">WiFi</dt>
              <dd className="flex items-center gap-2 font-mono text-xs">
                {device?.rssi != null ? `${device.rssi} dBm` : '–'} <SignalBars rssi={device?.rssi} />
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-ink-400">ESP uptime</dt>
              <dd className="font-mono text-xs">{duration(device?.uptime_s)}</dd>
            </div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Flag ok={device?.fpga_ok} label="FPGA" />
            <Flag ok={device?.mpu_ok} label="MPU" />
            <Flag ok={device?.oled_ok} label="OLED" />
          </div>
        </Card>
      </div>
    </div>
  )
}
