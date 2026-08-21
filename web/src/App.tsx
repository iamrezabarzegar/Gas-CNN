import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '@/lib/store'
import { ConsoleShell } from '@/components/layout/ConsoleShell'
import { MarketingShell } from '@/components/layout/MarketingShell'

import Landing from '@/pages/Landing'
import Science from '@/pages/Science'
import Roadmap from '@/pages/Roadmap'
import Login from '@/pages/Login'

import Overview from '@/pages/console/Overview'
import LiveView from '@/pages/console/LiveView'
import Trends from '@/pages/console/Trends'
import Alerts from '@/pages/console/Alerts'
import Diagnostics from '@/pages/console/Diagnostics'
import AdvisoryPage from '@/pages/console/Advisory'
import Compliance from '@/pages/console/Compliance'
import CalibrationLab from '@/pages/console/CalibrationLab'
import ModelStudio from '@/pages/console/ModelStudio'
import DatasetPage from '@/pages/console/Dataset'
import Devices from '@/pages/console/Devices'
import Knowledge from '@/pages/console/Knowledge'
import AuditPage from '@/pages/console/Audit'

function ScrollToTop() {
  const { pathname } = useLocation()
  // Block body, not an implicit-return arrow. React treats *any* non-undefined
  // return from an effect as a cleanup function, and `window.scrollTo` is not
  // guaranteed to return undefined — some browser extensions patch it to return a
  // value. React then calls that value as `destroy()`, throws "destroy is not a
  // function", and unmounts the whole tree, which renders as a blank page.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

function Protected({ children }: { children: React.ReactNode }) {
  const status = useAuth((s) => s.status)
  const location = useLocation()
  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="size-8 animate-spin rounded-full border-2 border-ink-600 border-t-beam-400" />
          <p className="label-eyebrow">Restoring session</p>
        </div>
      </div>
    )
  }
  if (status === 'anonymous') return <Navigate to="/login" state={{ from: location.pathname }} replace />
  return <>{children}</>
}

export default function App() {
  const restore = useAuth((s) => s.restore)
  useEffect(() => {
    void restore()
  }, [restore])

  return (
    <>
      <ScrollToTop />
      {/* Skip link: first tab stop on every page. */}
      <a
        href="#main"
        className="sr-only rounded-lg bg-beam-400 px-4 py-2 font-medium text-ink-950 focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100]"
      >
        Skip to main content
      </a>
      <Routes>
        <Route element={<MarketingShell />}>
          <Route path="/" element={<Landing />} />
          <Route path="/science" element={<Science />} />
          <Route path="/roadmap" element={<Roadmap />} />
        </Route>
        <Route path="/login" element={<Login />} />
        <Route
          path="/console"
          element={
            <Protected>
              <ConsoleShell />
            </Protected>
          }
        >
          <Route index element={<Overview />} />
          <Route path="live" element={<LiveView />} />
          <Route path="trends" element={<Trends />} />
          <Route path="alerts" element={<Alerts />} />
          <Route path="diagnostics" element={<Diagnostics />} />
          <Route path="advisory" element={<AdvisoryPage />} />
          <Route path="compliance" element={<Compliance />} />
          <Route path="calibration" element={<CalibrationLab />} />
          <Route path="model" element={<ModelStudio />} />
          <Route path="dataset" element={<DatasetPage />} />
          <Route path="devices" element={<Devices />} />
          <Route path="knowledge" element={<Knowledge />} />
          <Route path="audit" element={<AuditPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
