/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useSmartParkStore } from './store/useSmartParkStore';
import { ToastContainer } from './components/ui/Primitives';
import { SessionManager } from './components/auth/SessionManager';
import { ProtectedRoute } from './components/auth/RouteGuards';
import { DriverShell } from './components/layout/DriverShell';
import { AttendantShell } from './components/layout/AttendantShell';
import { ExplorePublicMapPage, PublicLandingPage } from './pages/PublicLandingPage';
import {
  ForgotPasswordPage,
  LoginPage,
  LogoutPage,
  RegisterPage,
  ResetPasswordPage,
} from './pages/AuthPages';
import {
  ErrorBoundary,
  ForbiddenPage,
  HowItWorksPage,
  NotFoundPage,
  OfflinePage,
  TransparencyPage,
} from './pages/SupportPages';
import { DriverHomePage } from './pages/driver/DriverHomePage';
import { DriverReservePage } from './pages/driver/DriverReservePage';
import {
  DriverReservationDetailPage,
  DriverReservationsPage,
} from './pages/driver/DriverReservationsPage';
import {
  DriverFavouritesPage,
  DriverNotificationsPage,
  DriverProfilePage,
  DriverSettingsPage,
  DriverVehiclesPage,
} from './pages/driver/DriverExtrasPages';
import { OpsLiveBoardPage } from './pages/ops/OpsLiveBoardPage';
import {
  OpsArrivalsPage,
  OpsFindVehiclePage,
  OpsInsideNowPage,
  OpsProfilePage,
  OpsReservationsPage,
  OpsSettingsPage,
  OpsShiftSummaryPage,
  OpsVisitHistoryPage,
  OpsZonesPage,
} from './pages/ops/OpsPages';

const AppBootstrap: React.FC = () => {
  const initTheme = useSmartParkStore((s) => s.initTheme);
  const bootstrapAuth = useSmartParkStore((s) => s.bootstrapAuth);
  const toasts = useSmartParkStore((s) => s.toasts);
  const dismissToast = useSmartParkStore((s) => s.dismissToast);
  const user = useSmartParkStore((s) => s.user);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const location = useLocation();

  useEffect(() => {
    initTheme();
    bootstrapAuth();
  }, [initTheme, bootstrapAuth]);

  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => setIsOffline(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Apply text scaling preference cleanly at root html level
  useEffect(() => {
    const large = Boolean(user?.preferences?.text_scale === 'large');
    document.documentElement.classList.toggle('sp-text-large', large);
  }, [user?.preferences?.text_scale]);

  useEffect(() => {
    const rm = Boolean(user?.preferences?.reduce_motion_override);
    document.documentElement.classList.toggle('sp-reduce-motion', rm);
  }, [user?.preferences?.reduce_motion_override]);

  return (
    <>
      {isOffline && location.pathname !== '/offline' && (
        <div
          role="status"
          className="bg-amber-500 text-slate-950 text-xs font-semibold px-4 py-1.5 text-center"
        >
          You are currently offline. Reconnect to sync live SmartPark reservations.
        </div>
      )}

      <SessionManager />

      <Routes>
        {/* Public Routes */}
        <Route path="/" element={<PublicLandingPage />} />
        <Route path="/explore" element={<ExplorePublicMapPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/transparency" element={<TransparencyPage />} />
        <Route path="/logout" element={<LogoutPage />} />
        <Route path="/403" element={<ForbiddenPage />} />
        <Route path="/404" element={<NotFoundPage />} />
        <Route path="/offline" element={<OfflinePage />} />

        {/* Driver Portal (/app) */}
        <Route
          path="/app"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverHomePage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/reserve"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverReservePage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/reservations"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverReservationsPage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/reservations/:id"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverReservationDetailPage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/vehicles"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverVehiclesPage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/favourites"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverFavouritesPage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/notifications"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverNotificationsPage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/profile"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverProfilePage />
              </DriverShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/settings"
          element={
            <ProtectedRoute allowedRole="driver">
              <DriverShell>
                <DriverSettingsPage />
              </DriverShell>
            </ProtectedRoute>
          }
        />

        {/* Attendant Operations Console (/ops) */}
        <Route
          path="/ops"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsLiveBoardPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/arrivals"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsArrivalsPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/inside"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsInsideNowPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/find"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsFindVehiclePage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/history"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsVisitHistoryPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/reservations"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsReservationsPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/zones"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsZonesPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/shift"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsShiftSummaryPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/profile"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsProfilePage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/ops/settings"
          element={
            <ProtectedRoute allowedRole="attendant">
              <AttendantShell>
                <OpsSettingsPage />
              </AttendantShell>
            </ProtectedRoute>
          }
        />

        {/* Fallback */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppBootstrap />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
