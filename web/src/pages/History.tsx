import { useEffect, useMemo, useState } from 'react'
import { Line } from 'react-chartjs-2'
import type { ChartOptions } from 'chart.js'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import type { HistoryBucket } from '../lib/types'
import { STATUS, dateTime, errorText, g } from '../lib/format'
import { COLORS, thresholdLines } from '../lib/charts'
import { download, excelDate, toCsv } from '../lib/csv'
import { Button, Card, Empty, ErrorBox, Spinner } from '../components/ui'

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
    if (!device || rangeError) return
    setRows(null)
    setError(null)
    setPage(0)
    // The database groups rows into at most ~1000 time buckets (006_history.sql)
    supabase
      .rpc('telemetry_history', { p_device_id: device.id, p_from: from.toISOString(), p_to: to.toISOString(), p_max_points: 1000 })
      .then(({ data, error }) => {
        if (error) setError(errorText(error))
        else setRows((data as HistoryBucket[]) ?? [])
      })
  }, [device, from, to, rangeError])

  const chartData = useMemo(
    () => ({
      datasets: [
        {
          label: 'force (avg, g)',
          data: (rows ?? []).map((r) => ({ x: new Date(r.bucket).getTime(), y: r.force_avg / 100 })),
          borderColor: COLORS.force,
          pointRadius: 0,
          borderWidth: 1.5,
        },
        {
          label: 'max force (g)',
          data: (rows ?? []).map((r) => ({ x: new Date(r.bucket).getTime(), y: r.force_max / 100 })),
          borderColor: COLORS.max,
          pointRadius: 0,
          borderWidth: 1,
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
        legend: { labels: { boxWidth: 12 } },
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
      <Card title="Range">
        <div className="flex flex-wrap items-end gap-2">
          {RANGES.map((r) => (
            <button
              key={r.key}
              onClick={() => (r.key === range ? setReload((x) => x + 1) : setRange(r.key))}
              aria-pressed={range === r.key}
              className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${range === r.key ? 'border-sky-500 bg-sky-900' : 'border-slate-700'}`}
            >
              {r.label}
            </button>
          ))}
          {range === 'custom' && (
            <>
              <label className="text-sm">
                <span className="block text-slate-400">From</span>
                <input type="datetime-local" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-2 py-1" />
              </label>
              <label className="text-sm">
                <span className="block text-slate-400">To</span>
                <input type="datetime-local" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-2 py-1" />
              </label>
            </>
          )}
          <div className="ml-auto">
            <Button onClick={exportCsv} disabled={!rows || rows.length === 0}>CSV</Button>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-400">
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
          <Card title="Table" right={<span className="text-xs text-slate-400">{rows.length} points, newest first</span>}>
            <div className="-mx-4 overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="text-xs uppercase text-slate-400">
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
                    <tr key={r.bucket} className="border-t border-slate-800">
                      <td className="px-4 py-1.5">{dateTime(r.bucket)}</td>
                      <td className="px-2 py-1.5 text-right font-mono">{g(r.force_avg)}</td>
                      <td className={`px-2 py-1.5 text-right font-mono ${config && r.force_max >= config.acc_g100 ? 'text-red-400' : config && r.force_max >= config.warn_g100 ? 'text-amber-400' : ''}`}>
                        {g(r.force_max)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">{g(r.peak)}</td>
                      <td className={`px-4 py-1.5 font-semibold ${STATUS[r.worst_status].text}`}>{STATUS[r.worst_status].label}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="mt-3 flex items-center justify-center gap-3 text-sm">
                <Button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>‹</Button>
                <span>{page + 1} / {pages}</span>
                <Button onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1}>›</Button>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
