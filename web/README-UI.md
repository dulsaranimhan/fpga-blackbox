# FPGA Black Box – web UI

React + Vite + TypeScript + Tailwind CSS 4 + Chart.js.

## Run it (no backend needed)

Needs Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. With no `.env.local` file the app starts in
**demo mode**: fake live data, a crash about every minute, sample events and
history. Any email and password works on the login page.

## Connect to the real Supabase backend

Copy `.env.example` to `.env.local` and fill in the two public values
(`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` = the `sb_publishable_...` key).
Never put the secret key here.

## Where things are

| Path | What |
|---|---|
| `src/index.css` | Theme: colours, fonts, panel style, animations |
| `src/components/ui.tsx` | Card, Button, Stat, Chip, Flag … |
| `src/components/Instruments.tsx` | Force gauge, G-ball, Z bar, WiFi bars (SVG) |
| `src/components/Icon.tsx` | Icon set and logo |
| `src/components/Layout.tsx` | Side rail, top bar, phone tab bar |
| `src/pages/*` | Live, Events, Event detail, History, Settings, Device, Login |
| `src/lib/demo.ts` | Demo-mode fake backend (only used without env values) |
| `src/lib/device.tsx`, `src/lib/types.ts` | Data loading and types: keep these as they are |

Units: all forces are integers in 1/100 g (102 = 1.02 g). Show them with
`g()` / `gs()` from `src/lib/format.ts`.
