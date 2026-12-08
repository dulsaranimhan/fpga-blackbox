import {
  Chart as ChartJS,
  LinearScale,
  TimeScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
  Decimation,
} from 'chart.js'
import annotationPlugin from 'chartjs-plugin-annotation'
import 'chartjs-adapter-date-fns'

// Register only what we use (smaller bundle). No CDN: everything is bundled.
ChartJS.register(LinearScale, TimeScale, PointElement, LineElement, Filler, Tooltip, Legend, Decimation, annotationPlugin)

ChartJS.defaults.color = '#94a3b8'
ChartJS.defaults.borderColor = 'rgba(148,163,184,0.15)'
ChartJS.defaults.font.family = 'ui-sans-serif, system-ui, sans-serif'
ChartJS.defaults.animation = false
ChartJS.defaults.maintainAspectRatio = false

export const COLORS = {
  force: '#e2e8f0',
  max: '#f97316',
  ax: '#ef4444',
  ay: '#22c55e',
  az: '#3b82f6',
  warn: '#f59e0b',
  acc: '#dc2626',
}

export function thresholdLines(warn?: number, acc?: number) {
  const line = (v: number, color: string, label: string) => ({
    type: 'line' as const,
    yMin: v / 100,
    yMax: v / 100,
    borderColor: color,
    borderWidth: 1.5,
    borderDash: [6, 4],
    label: {
      display: true,
      content: label,
      position: 'start' as const,
      backgroundColor: 'rgba(2,6,23,0.8)',
      color,
      font: { size: 10 },
      padding: 2,
    },
  })
  const out: Record<string, ReturnType<typeof line>> = {}
  if (warn != null) out.warn = line(warn, COLORS.warn, `warning ${(warn / 100).toFixed(2)} g`)
  if (acc != null) out.acc = line(acc, COLORS.acc, `accident ${(acc / 100).toFixed(2)} g`)
  return out
}
