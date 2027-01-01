"use client";

import { useCallback, useEffect, useState } from "react";

type ApiKeyRow = {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  revoked_at: string | null;
};

export default function AccessSettingsPanel() {
  const [role, setRole] = useState<"admin" | "member" | null>(null);
  const [inviteUrl, setInviteUrl] = useState("");
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [freshToken, setFreshToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const me = await fetch("/api/auth/me", { cache: "no-store" });
    if (!me.ok) return;
    const data = (await me.json()) as { user?: { role?: "admin" | "member" } };
    setRole(data.user?.role ?? "member");
    if (data.user?.role === "admin") {
      const keysRes = await fetch("/api/auth/keys", { cache: "no-store" });
      const keysData = (await keysRes.json().catch(() => ({}))) as { keys?: ApiKeyRow[] };
      setKeys(Array.isArray(keysData.keys) ? keysData.keys : []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createInvite = async () => {
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/invites", { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok) setError(data.error || "יצירת הזמנה נכשלה");
    else setInviteUrl(`${window.location.origin}${data.url}`);
    setBusy(false);
  };

  const createKey = async (scope: "read" | "write") => {
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: scope === "write" ? "Muse write" : "Muse read", scope }),
    });
    const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!res.ok) setError(data.error || "יצירת מפתח נכשלה");
    else {
      setFreshToken(data.token || "");
      await load();
    }
    setBusy(false);
  };

  const rotateKey = async (id: string) => {
    setBusy(true);
    const res = await fetch(`/api/auth/keys/${id}`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!res.ok) setError(data.error || "החלפת מפתח נכשלה");
    else {
      setFreshToken(data.token || "");
      await load();
    }
    setBusy(false);
  };

  const revokeKey = async (id: string) => {
    setBusy(true);
    const res = await fetch(`/api/auth/keys/${id}`, { method: "DELETE" });
    if (!res.ok) setError("ביטול מפתח נכשל");
    else await load();
    setBusy(false);
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };

  return (
    <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
      <div className="text-xs font-bold text-slate-800">גישה ואבטחה</div>
      {role === "admin" && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void createInvite()}
            className="w-full rounded-lg bg-indigo-600 text-white text-sm font-bold px-3 py-2"
          >
            יצירת קישור הזמנה לבן משפחה
          </button>
          {inviteUrl && (
            <p className="text-[11px] break-all text-indigo-800 bg-indigo-50 rounded-lg p-2">{inviteUrl}</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => void createKey("read")} className="rounded-lg bg-white border border-slate-300 text-xs font-bold px-2 py-2">
              מפתח Muse לקריאה
            </button>
            <button type="button" disabled={busy} onClick={() => void createKey("write")} className="rounded-lg bg-white border border-slate-300 text-xs font-bold px-2 py-2">
              מפתח Muse לקריאה וכתיבה
            </button>
          </div>
          {freshToken && (
            <p className="text-[11px] break-all text-emerald-800 bg-emerald-50 rounded-lg p-2">
              העתיקו עכשיו, המפתח לא יוצג שוב: {freshToken}
            </p>
          )}
          <div className="space-y-1">
            {keys.map((key) => (
              <div key={key.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>
                  {key.name} · {key.key_prefix}… · {key.scopes.join("+")}
                  {key.revoked_at ? " · בוטל" : ""}
                </span>
                {!key.revoked_at && (
                  <span className="flex gap-1">
                    <button type="button" className="font-bold text-indigo-700" onClick={() => void rotateKey(key.id)}>החלפה</button>
                    <button type="button" className="font-bold text-rose-700" onClick={() => void revokeKey(key.id)}>ביטול</button>
                  </span>
                )}
              </div>
            ))}
          </div>
          <a href="/docs" className="block text-xs font-bold text-indigo-700">תיעוד API ל-Muse</a>
        </>
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <button type="button" onClick={() => void logout()} className="w-full rounded-lg bg-slate-800 text-white text-sm font-bold px-3 py-2">
        יציאה מהחשבון
      </button>
    </div>
  );
}
