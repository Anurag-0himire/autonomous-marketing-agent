import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthPageShell } from "./AuthPageShell";
import { authErrorMessage } from "./auth-errors";
import { useAuth } from "./AuthContext";

export function LoginPage() {
  const { authError, configured, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }

    setLoading(true);
    try {
      await login(email, password);
      navigate("/dashboard", { replace: true });
    } catch (loginError) {
      setError(authErrorMessage(loginError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthPageShell title="Welcome back" subtitle="Sign in to access your agency workspace.">
      {!configured && (
        <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Firebase Authentication is not configured. Add the four VITE_FIREBASE values to the
          project environment file to enable sign-in.
        </div>
      )}
      {authError && (
        <p aria-live="polite" className="mt-4 text-sm text-rose-700">
          {authError}
        </p>
      )}
      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <label className="block text-sm font-medium">
          Email
          <input
            autoComplete="email"
            className="mt-1.5 w-full rounded-lg border-slate-300 text-sm focus:border-accent focus:ring-accent"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            autoComplete="current-password"
            className="mt-1.5 w-full rounded-lg border-slate-300 text-sm focus:border-accent focus:ring-accent"
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        {error && (
          <p aria-live="polite" className="text-sm text-rose-700">
            {error}
          </p>
        )}
        <button
          className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={!configured || loading}
          type="submit"
        >
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        New to the workspace?{" "}
        <Link className="font-semibold text-accent hover:underline" to="/register">
          Create an account
        </Link>
      </p>
    </AuthPageShell>
  );
}
