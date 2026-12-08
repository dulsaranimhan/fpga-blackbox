import { lazy, useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { configMissing, supabase } from './lib/supabase'
import { DeviceProvider } from './lib/device'
import { ToastProvider } from './components/Toast'
import { Layout } from './components/Layout'
import { ErrorBox, Spinner } from './components/ui'
import Login from './pages/Login'
// Pages are loaded on demand (smaller first download on phones)
const Live = lazy(() => import('./pages/Live'))
const Events = lazy(() => import('./pages/Events'))
const EventDetail = lazy(() => import('./pages/EventDetail'))
const Settings = lazy(() => import('./pages/Settings'))
const History = lazy(() => import('./pages/History'))
const DevicePage = lazy(() => import('./pages/Device'))

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (configMissing) {
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorBox>
          VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set. Copy <code>web/.env.example</code> to{' '}
          <code>web/.env.local</code> and fill them in (see README).
        </ErrorBox>
      </div>
    )
  }
  if (session === undefined) return <Spinner />
  if (!session) return <Login />

  return (
    <BrowserRouter>
      <ToastProvider>
        <DeviceProvider key={session.user.id}>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Live />} />
              <Route path="events" element={<Events />} />
              <Route path="events/:id" element={<EventDetail />} />
              <Route path="history" element={<History />} />
              <Route path="settings" element={<Settings />} />
              <Route path="device" element={<DevicePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </DeviceProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
