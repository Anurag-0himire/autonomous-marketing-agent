import type { ReactNode } from "react";

export function AuthPageShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
        <a className="flex items-center gap-3 font-semibold tracking-tight" href="/login">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-sm text-white">
            M
          </span>
          <span>Marketing Workspace</span>
        </a>
        <h1 className="mt-8 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">{subtitle}</p>
        {children}
      </section>
    </main>
  );
}
