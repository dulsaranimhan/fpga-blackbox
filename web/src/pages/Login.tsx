import { useState, type FormEvent } from 'react'
import { demoMode, supabase } from '../lib/supabase'
import { Button, ErrorBox, inputCls } from '../components/ui'
import { Logo } from '../components/Icon'

// Email + password login (Supabase Auth). There is no public sign-up:
// users are added by the admin in the Supabase dashboard (see README).
export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setErr(error.message)
    setBusy(false)
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Left: brand + animated crash trace */}
      <div className="relative hidden overflow-hidden border-r border-ink-700 bg-ink-900 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="pointer-events-none absolute -left-40 top-1/3 h-[28rem] w-[28rem] rounded-full bg-bb/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <Logo className="h-10 w-10" />
          <span className="font-mono text-xs uppercase tracking-[0.3em] text-ink-400">Crash recorder</span>
        </div>
        <div className="relative">
          <svg viewBox="0 0 600 160" className="w-full" aria-hidden="true">
            <path d="M0 80h600" stroke="#22262d" strokeDasharray="4 6" />
            <path
              className="trace"
              d="M0 80 L120 80 L140 76 L160 84 L180 80 L250 80 L262 20 L276 150 L290 40 L304 118 L318 62 L332 96 L346 74 L360 86 L380 80 L600 80"
              fill="none" stroke="#ff6b1a" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"
            />
          </svg>
          <h1 className="mt-8 text-5xl font-bold leading-[1.05] tracking-tight">
            Every impact,<br />
            <span className="text-bb">recorded in hardware.</span>
          </h1>
          <p className="mt-4 max-w-md text-ink-400">
            Live force, crash waveforms and remote control for the FPGA black box. Detection runs on the Nexys A7, the cloud just watches.
          </p>
        </div>
        <div className="relative flex gap-6 font-mono text-[11px] uppercase tracking-widest text-ink-500">
          <span>Nexys A7-100T</span><span>MPU6050</span><span>ESP32-C3</span>
        </div>
      </div>

      {/* Right: form */}
      <div className="flex items-center justify-center p-5">
        <form onSubmit={submit} className="panel rise w-full max-w-sm space-y-5 p-7">
          <div>
            <Logo className="h-11 w-11 lg:hidden" />
            <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.3em] text-ink-500 lg:mt-0">Secure access</div>
            <h2 className="mt-1 text-3xl font-bold tracking-tight">FPGA Black Box</h2>
            {demoMode && (
              <p className="mt-2 rounded-lg border border-bb/40 bg-bb/10 px-3 py-2 text-xs text-bb">
                Demo mode: no backend connected. Any email and password will work.
              </p>
            )}
          </div>
          {err && <ErrorBox>{err}</ErrorBox>}
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-ink-400">Email</span>
            <input
              type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)}
              className={`${inputCls} mt-1.5 w-full py-2.5`}
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-ink-400">Password</span>
            <input
              type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
              className={`${inputCls} mt-1.5 w-full py-2.5`}
            />
          </label>
          <Button type="submit" tone="primary" disabled={busy} className="w-full py-3">
            {busy ? 'Signing in…' : 'Sign in →'}
          </Button>
        </form>
      </div>
    </div>
  )
}
