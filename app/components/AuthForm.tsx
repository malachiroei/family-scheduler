"use client";

import { FormEvent, useState } from "react";

const AUTH_INPUT_CLASS =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 [color-scheme:light]";

type AuthFormProps = {
  title: string;
  subtitle: string;
  submitLabel: string;
  extraFields?: React.ReactNode;
  showDisplayName?: boolean;
  onSubmit: (values: { email: string; password: string; displayName: string }) => Promise<string | null>;
};

export default function AuthForm({ title, subtitle, submitLabel, extraFields, showDisplayName = true, onSubmit }: AuthFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const message = await onSubmit({ email, password, displayName });
    if (message) setError(message);
    setBusy(false);
  };

  return (
    <main
      className="min-h-screen bg-slate-50 flex items-start sm:items-center justify-center px-4 pb-6 pt-[max(1.5rem,env(safe-area-inset-top))] [color-scheme:light]"
      dir="rtl"
    >
      <form onSubmit={handleSubmit} className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4 text-slate-900">
        <div>
          <h1 className="text-xl font-bold text-slate-800">{title}</h1>
          <p className="text-sm text-slate-500 mt-1">{subtitle}</p>
        </div>
        {extraFields}
        {showDisplayName && (
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-600">שם לתצוגה</span>
            <input
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              className={AUTH_INPUT_CLASS}
              autoComplete="name"
            />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-600">אימייל</span>
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={AUTH_INPUT_CLASS}
            autoComplete="username"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-600">סיסמה</span>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={AUTH_INPUT_CLASS}
            autoComplete="current-password"
          />
        </label>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-slate-800 text-white font-bold py-2.5 hover:bg-slate-700 disabled:opacity-60"
        >
          {busy ? "רגע..." : submitLabel}
        </button>
      </form>
    </main>
  );
}
