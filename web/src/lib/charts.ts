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

ChartJS.defaults.color = '#7d838d'
ChartJS.defaults.borderColor = 'rgba(125,131,141,0.12)'
ChartJS.defaults.font.family = '"JetBrains Mono Variable", ui-monospace, monospace'
ChartJS.defaults.font.size = 10
ChartJS.defaults.plugins.legend.labels.usePointStyle = true
ChartJS.defaults.plugins.tooltip.backgroundColor = 'rgba(13,15,18,0.95)'
ChartJS.defaults.plugins.tooltip.borderColor = '#2e333b'
ChartJS.defaults.plugins.tooltip.borderWidth = 1
ChartJS.defaults.plugins.tooltip.padding = 10
ChartJS.defaults.animation = false
ChartJS.defaults.maintainAspectRatio = false

export const COLORS = {
  force: '#ff6b1a',
  max: '#ecebe7',
  ax: '#ff5c7a',
  ay: '#3ddc97',
  az: '#38bdf8',
  warn: '#ffb020',
  acc: '#ff3b3b',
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
      backgroundColor: 'rgba(7,8,10,0.85)',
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

// Orange glow under a line (Chart.js scriptable background)
export function orangeFill(ctx: { chart: { ctx: CanvasRenderingContext2D; chartArea?: { top: number; bottom: number } } }) {
  const area = ctx.chart.chartArea
  if (!area) return 'rgba(255,107,26,0.1)'
  const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom)
  g.addColorStop(0, 'rgba(255,107,26,0.35)')
  g.addColorStop(1, 'rgba(255,107,26,0)')
  return g
}
