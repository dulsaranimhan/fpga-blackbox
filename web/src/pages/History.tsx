import { useEffect, useMemo, useState } from 'react'
import { Line } from 'react-chartjs-2'
import type { ChartOptions } from 'chart.js'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import type { HistoryBucket } from '../lib/types'
import { STATUS, dateTime, errorText, g } from '../lib/format'
import { COLORS, thresholdLines } from '../lib/charts'
import { download, excelDate, toCsv } from '../lib/csv'
import { Button, Card, Chip, Empty, ErrorBox, Spinner, inputCls } from '../components/ui'
import { Icon } from '../components/Icon'
import { orangeFill } from '../lib/charts'

type RangeKey = '1h' | '24h' | '7d' | 'custom'
const RANGES: { key: RangeKey; label: string; ms: number }[] = [
  { key: '1h', label: '1 h', ms: 3_600_000 },
  { key: '24h', label: '24 h', ms: 86_400_000 },
  { key: '7d', label: '7 d', ms: 7 * 86_400_000 },
  { key: 'custom', label: 'Custom', ms: 0 },
]
const PAGE = 50

// <input type="datetime-local"> wants local "yyyy-MM-ddTHH:mm"
const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function History() {
  const { device, config } = useDevice()
  // depend on the id only: the device row changes every second (last_seen)
  const deviceId = device?.id
  const [range, setRange] = useState<RangeKey>('1h')
  const [customFrom, setCustomFrom] = useState(() => toLocalInput(new Date(Date.now() - 3_600_000)))
  const [customTo, setCustomTo] = useState(() => toLocalInput(new Date()))
  const [rows, setRows] = useState<HistoryBucket[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [reload, setReload] = useState(0)

  const { from, to } = useMemo(() => {
    if (range === 'custom') return { from: new Date(customFrom), to: new Date(customTo) }
    const now = new Date()
    return { from: new Date(now.getTime() - RANGES.find((r) => r.key === range)!.ms), to: now }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, customFrom, customTo, reload])

  const rangeError = isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to ? 'Choose a start time before the end time.' : null
  const bucketSeconds = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 1000 / 1000))

  useEffect(() => {
    if (!deviceId || rangeError) return
    setRows(null)
    setError(null)
    setPage(0)
    // The database groups rows into at most ~1000 time buckets (006_history.sql)
    supabase
      .rpc('telemetry_history', { p_device_id: deviceId, p_from: from.toISOString(), p_to: to.toISOString(), p_max_points: 1000 })
      .then(({ data, error }) => {
        if (error) setError(errorText(error))
        else setRows((data as HistoryBucket[]) ?? [])
      })
  }, [deviceId, from, to, rangeError])

  const chartData = useMemo(
    () => ({
      datasets: [
        {
          label: 'force (avg, g)',
          data: (rows ?? []).map((r) => ({ x: new Date(r.bucket).getTime(), y: r.force_avg / 100 })),
          borderColor: COLORS.force,
          backgroundColor: orangeFill,
          fill: true,
          pointRadius: 0,
          borderWidth: 1.8,
        },
        {
          label: 'max force (g)',
          data: (rows ?? []).map((r) => ({ x: new Date(r.bucket).getTime(), y: r.force_max / 100 })),
          borderColor: 'rgba(236,235,231,0.45)',
          pointRadius: 0,
          borderWidth: 1,
          borderDash: [3, 3],
        },
      ],
    }),
    [rows],
  )

  const options = useMemo<ChartOptions<'line'>>(
    () => ({
      parsing: false,
      spanGaps: false,
      scales: {
        x: { type: 'time', min: from.getTime(), max: to.getTime(), ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }, time: { displayFormats: { minute: 'HH:mm', hour: 'dd MMM HH:mm', day: 'dd MMM' } } },
        y: { min: 0, suggestedMax: Math.max(4, ((config?.acc_g100 ?? 300) / 100) * 1.2), title: { display: true, text: 'g' } },
      },
      plugins: {
        legend: { position: 'top', align: 'end', labels: { boxWidth: 8, boxHeight: 8 } },
        annotation: { annotations: thresholdLines(config?.warn_g100, config?.acc_g100) },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${(c.parsed.y ?? 0).toFixed(2)}` } },
      },
    }),
    [from, to, config?.warn_g100, config?.acc_g100],
  )

  function exportCsv() {
    if (!rows) return
    const csv = toCsv(
      ['time', 'bucket_seconds', 'force_avg_g', 'max_force_g', 'peak_g', 'rows', 'worst_status'],
      rows.map((r) => [excelDate(r.bucket), bucketSeconds, (r.force_avg / 100).toFixed(2), (r.force_max / 100).toFixed(2), (r.peak / 100).toFixed(2), r.samples, r.worst_status]),
    )
    download(`telemetry_${excelDate(from.toISOString()).replace(/[: ]/g, '-')}_${range}.csv`, csv)
  }

  const table = useMemo(() => [...(rows ?? [])].reverse(), [rows])
  const pages = Math.max(1, Math.ceil(table.length / PAGE))

  return (
    <div className="space-y-4">
      <div>
        <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-ink-500">Telemetry archive</div>
        <h1 className="text-3xl font-bold tracking-tight">History</h1>
      </div>
      <Card title="Range">
        <div className="flex flex-wrap items-end gap-2">
          {RANGES.map((r) => (
            <Chip key={r.key} active={range === r.key} color="#ff6b1a" onClick={() => (r.key === range ? setReload((x) => x + 1) : setRange(r.key))}>
              {r.label}
            </Chip>
          ))}
          {range === 'custom' && (
            <>
              <label className="text-sm">
                <span className="block text-ink-400">From</span>
                <input type="datetime-local" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className={inputCls} />
              </label>
              <label className="text-sm">
                <span className="block text-ink-400">To</span>
                <input type="datetime-local" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className={inputCls} />
              </label>
            </>
          )}
          <div className="ml-auto">
            <Button onClick={exportCsv} disabled={!rows || rows.length === 0}><Icon name="download" className="h-4 w-4" />CSV</Button>
          </div>
        </div>
        <p className="mt-3 font-mono text-[11px] text-ink-400">
          Each point = {bucketSeconds} s ({bucketSeconds === 1 ? 'raw rows' : 'average and maximum of the rows in that time'}). Telemetry is kept for 14 days.
        </p>
      </Card>

      {rangeError && <ErrorBox>{rangeError}</ErrorBox>}
      {error && <ErrorBox>{error}</ErrorBox>}
      {!rows && !error && !rangeError && <Spinner />}
      {rows && rows.length === 0 && <Empty>No telemetry in this range.</Empty>}
      {rows && rows.length > 0 && (
        <>
          <Card title="Force">
            <div className="h-72">
              <Line data={chartData} options={options} />
            </div>
          </Card>
          <Card title="Table" right={<span className="text-xs text-ink-400">{rows.length} points, newest first</span>}>
            <div className="-mx-4 overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="font-mono text-[10px] uppercase tracking-widest text-ink-500">
                  <tr>
                    <th className="px-4 py-2">Time</th>
                    <th className="px-2 py-2 text-right">Avg</th>
                    <th className="px-2 py-2 text-right">Max</th>
                    <th className="px-2 py-2 text-right">Peak</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {table.slice(page * PAGE, page * PAGE + PAGE).map((r) => (
                    <tr key={r.bucket} className="border-t border-ink-700">
                      <td className="px-4 py-1.5 font-mono text-xs text-ink-300">{dateTime(r.bucket)}</td>
                      <td className="px-2 py-1.5 text-right font-mono">{g(r.force_avg)}</td>
                      <td className={`px-2 py-1.5 text-right font-mono ${config && r.force_max >= config.acc_g100 ? 'text-crash' : config && r.force_max >= config.warn_g100 ? 'text-warn' : ''}`}>
                        {g(r.force_max)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">{g(r.peak)}</td>
                      <td className="px-4 py-1.5"><span className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${STATUS[r.worst_status].bg}`}>{STATUS[r.worst_status].label}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="mt-3 flex items-center justify-center gap-3 text-sm">
                <Button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>‹</Button>
                <span className="font-mono text-xs text-ink-400">{page + 1} / {pages}</span>
                <Button onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1}>›</Button>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
