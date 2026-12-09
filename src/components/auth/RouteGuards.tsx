import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { UserRole } from '../../shared/parking';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { Skeleton } from '../ui/Primitives';

export const ProtectedRoute: React.FC<{
  allowedRole: UserRole;
  children: React.ReactNode;
}> = ({ allowedRole, children }) => {
  const user = useSmartParkStore((s) => s.user);
  const authReady = useSmartParkStore((s) => s.authReady);
  const location = useLocation();

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[var(--sp-bg)] p-8 flex flex-col gap-4 max-w-4xl mx-auto">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if (user.role !== allowedRole) {
    if (allowedRole === 'attendant') {
      // Driver trying to access /ops -> /403
      return <Navigate to="/403" replace />;
    }
    // Attendant opening /app -> redirect to /ops
    return <Navigate to="/ops" replace />;
  }

  return <>{children}</>;
};
