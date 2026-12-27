import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { homePath } from './lib/workforce/nav'
import { canSchedule, hasRole, isAdmin, type Worker } from './lib/workforce/types'
import { CashflowPage } from './pages/CashflowPage'
import { ContactsPage } from './pages/ContactsPage'
import { IncomePage } from './pages/IncomePage'
import { ProfilePage } from './pages/ProfilePage'
import { ReceiptUploadPage } from './pages/ReceiptUploadPage'
import { TeamDocumentsPage } from './pages/TeamDocumentsPage'
import { InactivePage, LoadingPage, LoginPage, PendingPage, RegisterPage, UnreachablePage } from './pages/auth/AuthPages'
import { HoursPage } from './pages/hours/HoursPage'
import { MyHoursPage } from './pages/hours/MyHoursPage'
import { ReportShiftPage } from './pages/hours/ReportShiftPage'
import { ShiftEditorPage } from './pages/hours/ShiftEditorPage'
import { ArrangementPage } from './pages/schedule/ArrangementPage'
import { AvailabilityPage } from './pages/schedule/AvailabilityPage'
import { ScheduleViewPage } from './pages/schedule/ScheduleViewPage'
import { TemplatesPage } from './pages/schedule/TemplatesPage'
import { TeamPage } from './pages/team/TeamPage'
import { WorkerPage } from './pages/team/WorkerPage'
import { useAuthStore } from './store/authStore'

// The chart library is large, so load the overview only when it opens.
const OverviewPage = lazy(() => import('./pages/OverviewPage').then(module => ({ default: module.OverviewPage })))

function Allow({ when, worker, children }: { when: boolean; worker: Worker; children: ReactNode }) {
  return when ? <>{children}</> : <Navigate to={homePath(worker)} replace />
}

function SignedInApp({ worker }: { worker: Worker }) {
  const admin = isAdmin(worker)
  // Admins who only manage do not report hours.
  const reports = !admin || hasRole(worker, 'employee')
  const guard = (when: boolean, page: ReactNode) => <Allow when={when} worker={worker}>{page}</Allow>

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to={homePath(worker)} replace />} />

        <Route path="overview" element={guard(admin, <Suspense fallback={<LoadingPage />}><OverviewPage /></Suspense>)} />
        <Route path="team" element={guard(admin, <TeamPage />)} />
        <Route path="team/:id" element={guard(admin, <WorkerPage />)} />
        <Route path="hours" element={guard(admin, <HoursPage />)} />
        <Route path="hours/new" element={guard(admin, <ShiftEditorPage />)} />
        <Route path="hours/:id" element={guard(admin, <ShiftEditorPage />)} />
        <Route path="income" element={guard(admin, <IncomePage />)} />
        <Route path="cashflow" element={guard(admin, <CashflowPage />)} />
        <Route path="cashflow/upload" element={guard(admin, <ReceiptUploadPage />)} />
        <Route path="contacts" element={guard(admin, <ContactsPage />)} />

        <Route path="report" element={guard(reports, <ReportShiftPage />)} />
        <Route path="my-hours" element={guard(reports, <MyHoursPage />)} />
        <Route path="documents" element={<TeamDocumentsPage />} />

        <Route path="schedule" element={<ScheduleViewPage />} />
        <Route path="schedule/availability" element={guard(reports, <AvailabilityPage />)} />
        <Route path="schedule/arrange" element={guard(canSchedule(worker), <ArrangementPage />)} />
        <Route path="schedule/templates" element={guard(canSchedule(worker), <TemplatesPage />)} />

        <Route path="profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

function AuthGate() {
  const status = useAuthStore(state => state.status)
  const worker = useAuthStore(state => state.worker)
  const init = useAuthStore(state => state.init)

  useEffect(() => init(), [init])

  if (status === 'loading') return <LoadingPage />
  if (status === 'unreachable') return <UnreachablePage />
  if (status === 'signedOut') return <LoginPage />
  if (status === 'needsProfile') return <RegisterPage />
  if (status === 'pending') return <PendingPage />
  if (status === 'inactive' || !worker) return <InactivePage />
  // Remount on a different user so no page keeps the previous user's state.
  return <SignedInApp key={worker.id} worker={worker} />
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthGate />
    </BrowserRouter>
  )
}
