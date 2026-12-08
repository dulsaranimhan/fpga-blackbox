import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { STATUS } from '../lib/format'
import { supabase } from '../lib/supabase'
import { AccidentAlert } from './AccidentAlert'
import { Icon, Logo } from './Icon'
import { Spinner } from './ui'

const NAV = [
  { to: '/', label: 'Live', icon: 'live' },
  { to: '/events', label: 'Events', icon: 'events' },
  { to: '/history', label: 'History', icon: 'history' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
  { to: '/device', label: 'Device', icon: 'device' },
]

function Clock() {
  const [t, setT] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setT(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return <span className="font-mono text-xs tabular-nums text-ink-400">{t.toLocaleTimeString([], { hour12: false })}</span>
}

export function Layout() {
  const { devices, device, selectDevice, displayStatus } = useDevice()
  const st = STATUS[displayStatus]
  return (
    <div className="min-h-screen sm:pl-20 lg:pl-56">
      {/* Side rail (tablet / desktop) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-20 flex-col border-r border-ink-700 bg-ink-900/90 backdrop-blur sm:flex lg:w-56">
        <div className="flex items-center gap-3 px-5 py-5">
          <Logo className="h-9 w-9 shrink-0" />
          <div className="hidden leading-tight lg:block">
            <div className="text-sm font-bold tracking-wide">BLACK BOX</div>
            <div className="font-mono text-[10px] text-ink-400">FPGA crash recorder</div>
          </div>
        </div>
        <nav className="mt-2 flex flex-1 flex-col gap-1 px-3">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              title={n.label}
              className={({ isActive }) =>
                `group relative flex items-center justify-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition lg:justify-start ${
                  isActive ? 'bg-bb/12 text-bb' : 'text-ink-400 hover:bg-ink-800 hover:text-ink-100'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute -left-3 top-2 bottom-2 w-1 rounded-r bg-bb" />}
                  <Icon name={n.icon} />
                  <span className="hidden lg:inline">{n.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <button
          onClick={() => supabase.auth.signOut()}
          className="m-3 flex items-center justify-center gap-3 rounded-xl px-3 py-2.5 text-sm text-ink-400 hover:bg-ink-800 hover:text-ink-100 lg:justify-start"
          title="Log out"
        >
          <Icon name="logout" />
          <span className="hidden lg:inline">Log out</span>
        </button>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-20 border-b border-ink-700 bg-ink-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Logo className="h-8 w-8 sm:hidden" />
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-500">Device</div>
            {devices.length > 1 ? (
              <select
                value={device?.id ?? ''}
                onChange={(e) => selectDevice(e.target.value)}
                className="-ml-1 max-w-full truncate rounded bg-transparent text-base font-bold outline-none focus:ring-2 focus:ring-bb/40"
                aria-label="Device"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id} className="bg-ink-900">{d.name}</option>
                ))}
              </select>
            ) : (
              <div className="truncate text-base font-bold">{device?.name ?? 'No device'}</div>
            )}
          </div>
          <div className="hidden sm:block"><Clock /></div>
          <span
            className={`flex items-center gap-2 rounded-full px-3 py-1.5 font-mono text-[11px] font-bold tracking-wider ${st.bg} ${displayStatus === 'A' ? 'animate-pulse' : ''}`}
          >
            <span className={`h-2 w-2 rounded-full led ${displayStatus === 'OFFLINE' || displayStatus === 'UNKNOWN' ? '' : 'blink'}`} style={{ background: 'currentColor' }} />
            {st.label}
          </span>
          <button onClick={() => supabase.auth.signOut()} className="text-ink-400 hover:text-ink-100 sm:hidden" aria-label="Log out">
            <Icon name="logout" />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 py-5 pb-28 sm:px-5 sm:pb-10">
        <Suspense fallback={<Spinner />}>
          <Outlet />
        </Suspense>
      </main>

      {/* Bottom tab bar on phones */}
      <nav className="fixed inset-x-3 bottom-3 z-30 grid grid-cols-5 rounded-2xl border border-ink-700 bg-ink-900/95 p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur sm:hidden">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 rounded-xl py-2 text-[10px] font-semibold transition ${isActive ? 'bg-bb/15 text-bb' : 'text-ink-400'}`
            }
          >
            <Icon name={n.icon} className="h-5 w-5" />
            {n.label}
          </NavLink>
        ))}
      </nav>
      <AccidentAlert />
    </div>
  )
}
