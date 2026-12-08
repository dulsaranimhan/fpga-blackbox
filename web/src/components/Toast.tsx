import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

interface Toast {
  id: number
  text: string
  tone: 'info' | 'error' | 'success' | 'danger'
  link?: string
}

const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {})

export function useToast() {
  return useContext(ToastCtx)
}

const TONE = {
  info: 'bg-ink-850/95 border-ink-600 text-ink-100',
  success: 'bg-ink-850/95 border-ok/50 text-ok',
  error: 'bg-ink-850/95 border-crash/50 text-red-200',
  danger: 'bg-crash/95 border-red-300 text-white',
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random()
    setToasts((all) => [...all.slice(-3), { ...t, id }])
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 6000)
  }, [])
  const close = (id: number) => setToasts((all) => all.filter((x) => x.id !== id))

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rise rounded-xl border px-4 py-3 text-sm shadow-2xl backdrop-blur ${TONE[t.tone]}`}
          >
            <span className="flex-1">{t.text}</span>
            {t.link && (
              <Link to={t.link} onClick={() => close(t.id)} className="font-semibold underline">
                Open
              </Link>
            )}
            <button onClick={() => close(t.id)} aria-label="Close" className="opacity-70 hover:opacity-100">
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}
