import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../features/auth/AuthContext";

export function ProtectedRoute() {
  const { configured, loading, user } = useAuth();

  if (loading) {
    return <p className="p-8 text-center text-slate-600">Checking your session…</p>;
  }
  if (!configured || !user) return <Navigate to="/login" replace />;
  return <Outlet />;
}

export function GuestRoute() {
  const { loading, user } = useAuth();

  if (loading) return <p className="p-8 text-center text-slate-600">Checking your session…</p>;
  if (user) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
