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
  identifierLabel?: string;
  identifierType?: "email" | "tel" | "text";
  identifierInputMode?: "email" | "tel" | "text";
  identifierAutoComplete?: string;
  identifierPlaceholder?: string;
  onSubmit: (values: { identifier: string; email: string; password: string; displayName: string }) => Promise<string | null>;
};

export default function AuthForm({
  title,
  subtitle,
  submitLabel,
  extraFields,
  showDisplayName = true,
  identifierLabel = "אימייל",
  identifierType = "email",
  identifierInputMode = "email",
  identifierAutoComplete = "username",
  identifierPlaceholder,
  onSubmit,
}: AuthFormProps) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const message = await onSubmit({ identifier, email: identifier, password, displayName });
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
          <span className="text-xs font-bold text-slate-600">{identifierLabel}</span>
          <input
            type={identifierType}
            inputMode={identifierInputMode}
            required
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            className={AUTH_INPUT_CLASS}
            autoComplete={identifierAutoComplete}
            placeholder={identifierPlaceholder}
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
