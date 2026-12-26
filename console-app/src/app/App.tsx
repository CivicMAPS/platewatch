import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppShell from '../components/AppShell';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { AuthProvider, useAuth } from '../features/auth/auth-context';
import LoginPage from '../features/auth/LoginPage';
import { ThemeProvider } from '../features/theme/ThemeProvider';
import NotPorted from '../pages/NotPorted';
import DashboardPage from '../features/dashboard/DashboardPage';
import LivePage from '../features/live/LivePage';
import InfringementsPage from '../features/infringements/InfringementsPage';
import PostingPage from '../features/posting/PostingPage';
import SightingsPage from '../features/sightings/SightingsPage';
import ReviewsPage from '../features/reviews/ReviewsPage';
import OnlinePage from '../features/online/OnlinePage';
import PayPage from '../features/pay/PayPage';
import PaidSessionsPage from '../features/paid/PaidSessionsPage';
import AnalyticsPage from '../features/analytics/AnalyticsPage';
import ListsPage from '../features/lists/ListsPage';
import ListEditor from '../features/lists/ListEditor';
import PublishFromReport from '../features/reports/PublishFromReport';
import MergeLists from '../features/lists/MergeLists';
import SharedHotLists from '../features/lists/SharedHotLists';
import TagsPage from '../features/tags/TagsPage';
import ReportsPage from '../features/reports/ReportsPage';
import RosterPage from '../features/roster/RosterPage';
import DutyPage from '../features/duty/DutyPage';
import DevicesPage from '../features/devices/DevicesPage';
import AccountsPage from '../features/accounts/AccountsPage';
import AuditPage from '../features/audit/AuditPage';
import { ToastProvider } from '../components/ui';
import { allowed, PAGE_LABEL, type PageKey } from './nav';

/** As CommandMAPS (app/App.tsx): one query client, auth, theme, router; sign-in until signed in. */
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } });

/** Pages already ported replace NotPorted here, one commit each (WORKPLAN step 3). */
const PAGES: Partial<Record<PageKey, () => ReactNode>> = {
  live: () => <Routes><Route index element={<DashboardPage />} /><Route path="history" element={<LivePage />} /><Route path=":id" element={<LivePage />} /></Routes>,
  posting: () => <PostingPage />,
  sightings: () => <SightingsPage />,
  reviews: () => <ReviewsPage />,
  online: () => <OnlinePage />,
  pay: () => <PayPage />,
  payments: () => <PaidSessionsPage />,
  analytics: () => <AnalyticsPage />,
  lists: () => <Routes><Route index element={<ListsPage />} /><Route path="merge" element={<MergeLists />} /><Route path="other-councils" element={<SharedHotLists />} /><Route path=":id" element={<ListEditor />} /></Routes>,
  tags: () => <TagsPage />,
  reports: () => <Routes><Route index element={<ReportsPage />} /><Route path=":id/publish" element={<PublishFromReport />} /></Routes>,
  roster: () => <RosterPage />,
  duty: () => <DutyPage />,
  devices: () => <DevicesPage />,
  accounts: () => <AccountsPage />,
  audit: () => <AuditPage />,
  infringements: () => <Routes><Route index element={<InfringementsPage />} /><Route path=":number" element={<InfringementsPage />} /></Routes>,
};

function Gate() {
  const { auth } = useAuth();
  if (!auth) return <LoginPage />;
  if (auth.role === 'officer') return <p className="p-6 text-status-emergency">Officers use the handset, not the console.</p>;
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/live" replace />} />
        {(Object.keys(PAGE_LABEL) as PageKey[]).map((k) => (
          <Route key={k} path={`/${k}/*`} element={allowed(auth, k) ? (PAGES[k]?.() ?? <NotPorted page={k} />) : <Navigate to="/live" replace />} />
        ))}
        <Route path="*" element={<Navigate to="/live" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <ErrorBoundary label="root">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ThemeProvider>
            <ToastProvider>
              <BrowserRouter basename="/console">
                <Gate />
              </BrowserRouter>
            </ToastProvider>
          </ThemeProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
