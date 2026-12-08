import { useMemo } from 'react'
import { Line } from 'react-chartjs-2'
import type { ChartOptions } from 'chart.js'
import { useDevice } from '../lib/device'
import { STATUS, ago, g, gs, duration } from '../lib/format'
import { COLORS, thresholdLines } from '../lib/charts'
import { Card, Empty, ErrorBox, Flag, Spinner, Stat } from '../components/ui'
import { CommandButton } from '../components/CommandButton'

export default function Live() {
  const { loading, error, device, devices, latest, telemetry, config, displayStatus, online, now, accidentCount } = useDevice()

  const chartData = useMemo(
    () => ({
      datasets: [
        {
          label: 'force (g)',
          data: telemetry.map((r) => ({ x: new Date(r.ts).getTime(), y: r.force_g100 / 100 })),
          borderColor: COLORS.force,
          backgroundColor: 'rgba(226,232,240,0.08)',
          fill: true,
          pointRadius: 0,
          borderWidth: 1.5,
          tension: 0.2,
        },
        {
          label: 'max in second (g)',
          data: telemetry.map((r) => ({ x: new Date(r.ts).getTime(), y: r.max_force_g100 / 100 })),
          borderColor: COLORS.max,
          pointRadius: 0,
          borderWidth: 1,
          tension: 0.2,
        },
      ],
    }),
    [telemetry],
  )

  const options = useMemo<ChartOptions<'line'>>(
    () => ({
      parsing: false,
      scales: {
        x: { type: 'time', min: now - 5 * 60 * 1000, max: now, time: { unit: 'minute', displayFormats: { minute: 'HH:mm' } } },
        y: { min: 0, suggestedMax: Math.max(4, ((config?.acc_g100 ?? 300) / 100) * 1.2), title: { display: true, text: 'g' } },
      },
      plugins: {
        legend: { labels: { boxWidth: 12 } },
        annotation: { annotations: thresholdLines(config?.warn_g100, config?.acc_g100) },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${(c.parsed.y ?? 0).toFixed(2)}` } },
      },
    }),
    [now, config?.warn_g100, config?.acc_g100],
  )

  if (loading) return <Spinner />
  if (error) return <ErrorBox>{error}</ErrorBox>
  if (devices.length === 0) return <Empty>No device yet. Create one with <code>tools/create-device</code> (see README).</Empty>

  const st = STATUS[displayStatus]
  const stale = !!latest && now - new Date(latest.ts).getTime() > 15_000

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {/* Big status card */}
      <section
        className={`rounded-2xl p-5 ring-2 lg:col-span-2 ${st.ring} ${displayStatus === 'A' ? 'flash-red' : 'bg-slate-900'}`}
        aria-live="assertive"
      >
        <div className="flex items-start justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-300/80">Status</div>
            <div className={`text-4xl font-black tracking-wide sm:text-5xl ${displayStatus === 'A' ? 'text-white' : st.text}`}>{st.label}</div>
            <div className="mt-1 text-xs text-slate-300/80">
              {displayStatus === 'OFFLINE'
                ? `device not seen for more than 10 s (last seen ${ago(device?.last_seen, now)})`
                : latest
                  ? `last reading ${ago(latest.ts, now)}${stale ? ' (no new data)' : ''}`
                  : 'waiting for data'}
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wide text-slate-300/80">Force</div>
            <div className="font-mono text-5xl font-black tabular-nums sm:text-6xl">{g(latest?.force_g100)}</div>
            <div className="text-sm text-slate-300/80">g</div>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Stat label="Peak" value={g(latest?.peak_g100)} unit="g" />
          <Stat label="Max (1 s)" value={g(latest?.max_force_g100)} unit="g" />
          <Stat label="Accidents" value={accidentCount ?? '–'} className="text-center" />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <Stat label="X" value={gs(latest?.ax)} unit="g" />
          <Stat label="Y" value={gs(latest?.ay)} unit="g" />
          <Stat label="Z" value={gs(latest?.az)} unit="g" />
        </div>
        <div className="mt-2 text-right text-xs text-slate-300/70">Accidents counted since the last web CLEAR</div>
      </section>

      {/* Controls */}
      <Card title="Controls">
        <div className="flex flex-col gap-3">
          <CommandButton type="clear" label="CLEAR ACCIDENT" tone="danger" />
          <CommandButton type="buzzer_test" label="TEST BUZZER" />
          <CommandButton type="ping" label="PING" />
          {!online && <p className="text-xs text-slate-400">Device is offline: commands wait up to 2 minutes, then expire.</p>}
        </div>
      </Card>

      {/* Live chart */}
      <Card title="Last 5 minutes" className="lg:col-span-2">
        <div className="h-64 sm:h-72">
          {telemetry.length === 0 ? <Empty>No telemetry in the last 5 minutes.</Empty> : <Line data={chartData} options={options} />}
        </div>
      </Card>

      {/* Health */}
      <Card title="Device health">
        <dl className="grid grid-cols-2 gap-y-2 text-sm">
          <dt className="text-slate-400">Connection</dt>
          <dd className={online ? 'text-green-400' : 'text-slate-400'}>{online ? '● online' : '○ offline'}</dd>
          <dt className="text-slate-400">Last seen</dt>
          <dd>{ago(device?.last_seen, now)}</dd>
          <dt className="text-slate-400">WiFi RSSI</dt>
          <dd>{device?.rssi != null ? `${device.rssi} dBm` : '–'}</dd>
          <dt className="text-slate-400">Firmware</dt>
          <dd className="font-mono">{device?.fw_version ?? '–'}</dd>
          <dt className="text-slate-400">ESP uptime</dt>
          <dd>{duration(device?.uptime_s)}</dd>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <Flag ok={device?.fpga_ok} label="FPGA" />
          <Flag ok={device?.mpu_ok} label="MPU" />
          <Flag ok={device?.oled_ok} label="OLED" />
        </div>
      </Card>
    </div>
  )
}
