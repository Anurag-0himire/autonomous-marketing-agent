import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthPageShell } from "./AuthPageShell";
import { authErrorMessage } from "./auth-errors";
import { useAuth } from "./AuthContext";

export function RegisterPage() {
  const { authError, configured, register } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (name.trim().length < 2) {
      setError("Enter your name.");
      return;
    }
    if (password.length < 6) {
      setError("Choose a password with at least six characters.");
      return;
    }
    if (password !== confirmation) {
      setError("The password confirmation does not match.");
      return;
    }

    setLoading(true);
    try {
      await register(name, email, password);
      navigate("/dashboard", { replace: true });
    } catch (registrationError) {
      setError(authErrorMessage(registrationError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthPageShell title="Create your account" subtitle="Register to access an invited workspace.">
      {!configured && (
        <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Firebase Authentication is not configured. Add the four VITE_FIREBASE values to the
          project environment file to enable registration.
        </div>
      )}
      {authError && (
        <p aria-live="polite" className="mt-4 text-sm text-rose-700">
          {authError}
        </p>
      )}
      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <label className="block text-sm font-medium">
          Display name
          <input
            autoComplete="name"
            className="mt-1.5 w-full rounded-lg border-slate-300 text-sm focus:border-accent focus:ring-accent"
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </label>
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
            autoComplete="new-password"
            className="mt-1.5 w-full rounded-lg border-slate-300 text-sm focus:border-accent focus:ring-accent"
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        <label className="block text-sm font-medium">
          Confirm password
          <input
            autoComplete="new-password"
            className="mt-1.5 w-full rounded-lg border-slate-300 text-sm focus:border-accent focus:ring-accent"
            onChange={(event) => setConfirmation(event.target.value)}
            required
            type="password"
            value={confirmation}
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
          {loading ? "Creating account…" : "Create account"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already registered?{" "}
        <Link className="font-semibold text-accent hover:underline" to="/login">
          Sign in
        </Link>
      </p>
    </AuthPageShell>
  );
}
