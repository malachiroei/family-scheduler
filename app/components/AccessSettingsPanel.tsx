"use client";

import { useCallback, useEffect, useState } from "react";
import { formatIsraeliMobile } from "@/app/lib/phone";

type ApiKeyRow = {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  revoked_at: string | null;
};

type InviteRow = {
  id: string;
  expires_at: string;
  created_at: string;
};

type UserRow = {
  id: string;
  email: string | null;
  phone: string | null;
  role: "admin" | "member";
  display_name: string | null;
  created_at: string;
};

const formatWhen = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
};

export default function AccessSettingsPanel() {
  const [role, setRole] = useState<"admin" | "member" | null>(null);
  const [inviteUrl, setInviteUrl] = useState("");
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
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
      const [keysRes, invitesRes, usersRes] = await Promise.all([
        fetch("/api/auth/keys", { cache: "no-store" }),
        fetch("/api/auth/invites", { cache: "no-store" }),
        fetch("/api/auth/users", { cache: "no-store" }),
      ]);
      const keysData = (await keysRes.json().catch(() => ({}))) as { keys?: ApiKeyRow[] };
      const invitesData = (await invitesRes.json().catch(() => ({}))) as { invites?: InviteRow[] };
      const usersData = (await usersRes.json().catch(() => ({}))) as { users?: UserRow[] };
      setKeys(Array.isArray(keysData.keys) ? keysData.keys : []);
      setInvites(Array.isArray(invitesData.invites) ? invitesData.invites : []);
      setUsers(Array.isArray(usersData.users) ? usersData.users : []);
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
    else {
      setInviteUrl(`${window.location.origin}${data.url}`);
      await load();
    }
    setBusy(false);
  };

  const revokeInvite = async (id: string) => {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/auth/invites/${id}`, { method: "DELETE" });
    if (!res.ok) setError("ביטול הקישור נכשל");
    else await load();
    setBusy(false);
  };

  const removeUser = async (id: string) => {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/auth/users/${id}`, { method: "DELETE" });
    if (!res.ok) setError("הסרת הגישה נכשלה");
    else await load();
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
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">קישורי הזמנה פתוחים</div>
            {invites.length === 0 && <p className="text-[11px] text-slate-500">אין קישורים פתוחים.</p>}
            {invites.map((invite) => (
              <div key={invite.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>בתוקף עד {formatWhen(invite.expires_at)}</span>
                <button type="button" className="font-bold text-rose-700" onClick={() => void revokeInvite(invite.id)}>
                  בטל קישור
                </button>
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">משתמשים רשומים</div>
            {users.map((user) => (
              <div key={user.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>
                  {user.display_name || "ללא שם"} · {user.phone ? formatIsraeliMobile(user.phone) : user.email || "ללא פרטי קשר"} · {user.role === "admin" ? "מנהל" : "בן משפחה"} · {formatWhen(user.created_at)}
                </span>
                {user.role !== "admin" && (
                  <button type="button" className="font-bold text-rose-700" onClick={() => void removeUser(user.id)}>
                    הסר גישה
                  </button>
                )}
              </div>
            ))}
          </div>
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
