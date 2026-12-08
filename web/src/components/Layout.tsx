import { Suspense } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { STATUS } from '../lib/format'
import { supabase } from '../lib/supabase'
import { AccidentAlert } from './AccidentAlert'
import { Spinner } from './ui'

const NAV = [
  { to: '/', label: 'Live', icon: '📡' },
  { to: '/events', label: 'Events', icon: '💥' },
  { to: '/history', label: 'History', icon: '📈' },
  { to: '/settings', label: 'Settings', icon: '⚙️' },
  { to: '/device', label: 'Device', icon: '🔧' },
]

export function Layout() {
  const { devices, device, selectDevice, displayStatus } = useDevice()
  const st = STATUS[displayStatus]
  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col pb-20 sm:pb-6">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500">FPGA Black Box</div>
            {devices.length > 1 ? (
              <select
                value={device?.id ?? ''}
                onChange={(e) => selectDevice(e.target.value)}
                className="mt-0.5 rounded bg-slate-900 text-sm font-semibold"
                aria-label="Device"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            ) : (
              <div className="text-sm font-semibold">{device?.name ?? 'No device'}</div>
            )}
          </div>
          <span className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold ${st.bg} ${displayStatus === 'A' ? 'animate-pulse' : ''}`}>
            {st.label}
          </span>
          <button onClick={() => supabase.auth.signOut()} className="text-xs text-slate-400 hover:text-slate-200">
            Log out
          </button>
        </div>
        <nav className="mt-3 hidden gap-1 sm:flex">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) => `rounded-lg px-3 py-1.5 text-sm font-semibold ${isActive ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="flex-1 px-3 py-4 sm:px-4">
        <Suspense fallback={<Spinner />}>
          <Outlet />
        </Suspense>
      </main>

      {/* bottom tab bar on phones */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-800 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) => `flex flex-col items-center py-2 text-[11px] font-semibold ${isActive ? 'text-white' : 'text-slate-500'}`}
          >
            <span className="text-lg leading-none">{n.icon}</span>
            {n.label}
          </NavLink>
        ))}
      </nav>
      <AccidentAlert />
    </div>
  )
}
