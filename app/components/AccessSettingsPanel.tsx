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
  intended_for?: string | null;
  used_at?: string | null;
  open?: boolean;
};

type UserRow = {
  id: string;
  email: string | null;
  phone: string | null;
  role: "admin" | "member";
  display_name: string | null;
  created_at: string;
  last_login?: string | null;
  disabled_at?: string | null;
};

type FeedRow = {
  id: string;
  name: string;
  member_filter: string | null;
  token_prefix: string;
  revoked_at: string | null;
};

type AuditRow = {
  id: string;
  actor_type: string;
  actor_label: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
};

const formatWhen = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
};

export default function AccessSettingsPanel({ section = "access" }: { section?: "access" | "audit" }) {
  const [role, setRole] = useState<"admin" | "member" | null>(null);
  const [inviteUrl, setInviteUrl] = useState("");
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [feeds, setFeeds] = useState<FeedRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [freshToken, setFreshToken] = useState("");
  const [freshFeedUrl, setFreshFeedUrl] = useState("");
  const [keyName, setKeyName] = useState("");
  const [keyScope, setKeyScope] = useState<"read" | "write" | "admin">("write");
  const [feedMember, setFeedMember] = useState("");
  const [sessions, setSessions] = useState<Array<{ id: string; display_name: string | null; phone: string | null; email: string | null; last_seen_at: string }>>([]);
  const [inviteFor, setInviteFor] = useState("");
  const [rosterMembers, setRosterMembers] = useState<Array<{ key: string; name: string }>>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const me = await fetch("/api/auth/me", { cache: "no-store" });
    if (!me.ok) return;
    const data = (await me.json()) as { user?: { role?: "admin" | "member" } };
    setRole(data.user?.role ?? "member");
    if (data.user?.role === "admin") {
      const [keysRes, invitesRes, usersRes, feedsRes, auditRes, sessionsRes, familyRes] = await Promise.all([
        fetch("/api/auth/keys", { cache: "no-store" }),
        fetch("/api/auth/invites", { cache: "no-store" }),
        fetch("/api/auth/users", { cache: "no-store" }),
        fetch("/api/calendar/feeds", { cache: "no-store" }),
        fetch("/api/auth/audit", { cache: "no-store" }),
        fetch("/api/auth/sessions", { cache: "no-store" }),
        fetch("/api/family", { cache: "no-store" }),
      ]);
      const keysData = (await keysRes.json().catch(() => ({}))) as { keys?: ApiKeyRow[] };
      const invitesData = (await invitesRes.json().catch(() => ({}))) as { invites?: InviteRow[] };
      const usersData = (await usersRes.json().catch(() => ({}))) as { users?: UserRow[] };
      const feedsData = (await feedsRes.json().catch(() => ({}))) as { feeds?: FeedRow[] };
      const auditData = (await auditRes.json().catch(() => ({}))) as { entries?: AuditRow[] };
      const sessionsData = (await sessionsRes.json().catch(() => ({}))) as { sessions?: Array<{ id: string; display_name: string | null; phone: string | null; email: string | null; last_seen_at: string }> };
      const familyData = (await familyRes.json().catch(() => ({}))) as { members?: Array<{ key?: string; name?: string }> };
      setKeys(Array.isArray(keysData.keys) ? keysData.keys : []);
      setInvites(Array.isArray(invitesData.invites) ? invitesData.invites : []);
      setUsers(Array.isArray(usersData.users) ? usersData.users : []);
      setFeeds(Array.isArray(feedsData.feeds) ? feedsData.feeds : []);
      setAudit(Array.isArray(auditData.entries) ? auditData.entries : []);
      setSessions(Array.isArray(sessionsData.sessions) ? sessionsData.sessions : []);
      setRosterMembers(
        Array.isArray(familyData.members)
          ? familyData.members
              .map((member) => ({ key: String(member.key || ""), name: String(member.name || "") }))
              .filter((member) => member.key && member.name)
          : [],
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createInvite = async () => {
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intendedFor: inviteFor.trim() || null }),
    });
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

  const createKey = async () => {
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: keyName.trim() || "Muse", scope: keyScope }),
    });
    const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!res.ok) setError(data.error || "יצירת מפתח נכשלה");
    else {
      setFreshToken(data.token || "");
      setKeyName("");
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

  const createFeed = async () => {
    setBusy(true);
    setError("");
    const res = await fetch("/api/calendar/feeds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: feedMember ? `יומן ${feedMember}` : "יומן משפחתי", member: feedMember || null }),
    });
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok) setError(data.error || "יצירת קישור יומן נכשלה");
    else {
      setFreshFeedUrl(data.url || "");
      await load();
    }
    setBusy(false);
  };

  const revokeFeed = async (id: string) => {
    setBusy(true);
    const res = await fetch(`/api/calendar/feeds/${id}`, { method: "DELETE" });
    if (!res.ok) setError("ביטול קישור היומן נכשל");
    else await load();
    setBusy(false);
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };

  const joinedNames = new Set(
    users.flatMap((user) => [user.display_name, user.phone, user.email].filter((value): value is string => Boolean(value))),
  );
  const missingMembers = rosterMembers.filter((member) =>
    !users.some((user) => {
      const label = `${user.display_name || ""} ${user.phone || ""} ${user.email || ""}`;
      return label.includes(member.name) || user.display_name === member.key;
    }) && !joinedNames.has(member.name),
  );

  if (section === "audit") {
    return (
      <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
        <div className="text-xs font-bold text-slate-800">יומן שינויים</div>
        {role !== "admin" && <p className="text-[11px] text-slate-500">רק מנהל רואה את יומן השינויים.</p>}
        {role === "admin" && audit.length === 0 && <p className="text-[11px] text-slate-500">אין רשומות עדיין.</p>}
        {role === "admin" && audit.map((entry) => (
          <div key={entry.id} className="text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
            {formatWhen(entry.created_at)} · {entry.actor_label}
            {entry.actor_type === "api_key" ? " (מפתח API)" : ""} · {entry.action} · {entry.entity_type}
            {entry.entity_id ? ` ${entry.entity_id.slice(0, 8)}` : ""}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
      <div className="text-xs font-bold text-slate-800">גישה למיוז / API</div>
      {role === "admin" && (
        <>
          <input
            value={inviteFor}
            onChange={(event) => setInviteFor(event.target.value)}
            placeholder="למי ההזמנה, למשל סיון"
            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void createInvite()}
            className="w-full rounded-lg bg-indigo-600 text-white text-sm font-bold px-3 py-2"
          >
            יצירת קישור הזמנה לבן משפחה
          </button>
          <p className="text-[11px] text-slate-500">קישור הזמנה תקף ל-7 ימים ואפשר לבטל אותו.</p>
          {inviteUrl && (
            <p className="text-[11px] break-all text-indigo-800 bg-indigo-50 rounded-lg p-2">{inviteUrl}</p>
          )}
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">קישורי הזמנה פתוחים</div>
            {invites.length === 0 && <p className="text-[11px] text-slate-500">אין קישורים פתוחים.</p>}
            {invites.map((invite) => (
              <div key={invite.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>
                  {invite.intended_for ? `עבור ${invite.intended_for} · ` : ""}
                  {invite.used_at ? "נוצל" : invite.open === false ? "לא פעיל" : `בתוקף עד ${formatWhen(invite.expires_at)}`}
                </span>
                {!invite.used_at && (
                <button type="button" className="font-bold text-rose-700" onClick={() => void revokeInvite(invite.id)}>
                  בטל קישור
                </button>
                )}
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">משתמשים רשומים</div>
            {users.map((user) => (
              <div key={user.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>
                  {user.display_name || "ללא שם"} · {user.phone ? formatIsraeliMobile(user.phone) : user.email || "ללא פרטי קשר"} · {user.role === "admin" ? "מנהל" : "בן משפחה"} · כניסה אחרונה {user.last_login ? formatWhen(user.last_login) : "אין"}{user.disabled_at ? " · הגישה כבויה" : ""}
                </span>
                {user.role !== "admin" && !user.disabled_at && (
                  <button type="button" className="font-bold text-rose-700" onClick={() => void removeUser(user.id)}>
                    כבה גישה
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">עדיין בלי חשבון</div>
            {missingMembers.length === 0 ? (
              <p className="text-[11px] text-slate-500">כל בני המשפחה הצטרפו.</p>
            ) : (
              missingMembers.map((member) => (
                <div key={member.key} className="text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                  {member.name} · עדיין לא הצטרף/ה
                </div>
              ))
            )}
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">מפתחות API</div>
            <p className="text-[11px] text-slate-500">אפשר כמה מפתחות פעילים יחד, למשל `רועי` לעדכון הלוח ו-`אריאל - Muse` ל-Muse שלהם. ביטול מפתח אחד לא מבטל את האחרים.</p>
            <input
              value={keyName}
              onChange={(event) => setKeyName(event.target.value)}
              placeholder='שם, למשל רועי או סיון'
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={keyScope}
                onChange={(event) => setKeyScope(event.target.value === "admin" ? "admin" : event.target.value === "read" ? "read" : "write")}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="write">קריאה וכתיבה</option>
                <option value="read">קריאה בלבד</option>
                <option value="admin">מנהל</option>
              </select>
              <button type="button" disabled={busy} onClick={() => void createKey()} className="rounded-lg bg-white border border-slate-300 text-xs font-bold px-2 py-2">
                יצירת מפתח
              </button>
            </div>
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
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">יומן ICS לגוגל</div>
            <select
              value={feedMember}
              onChange={(event) => setFeedMember(event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              <option value="">כל המשפחה</option>
              <option value="ravid">רביד</option>
              <option value="amit">עמית</option>
              <option value="alin">אלין</option>
              <option value="roi">רועי</option>
              <option value="sivan">סיון</option>
            </select>
            <button type="button" disabled={busy} onClick={() => void createFeed()} className="w-full rounded-lg bg-white border border-slate-300 text-xs font-bold px-2 py-2">
              יצירת קישור מנוי פרטי
            </button>
            {freshFeedUrl && <p className="text-[11px] break-all text-emerald-800 bg-emerald-50 rounded-lg p-2">{freshFeedUrl}</p>}
            {feeds.map((feed) => (
              <div key={feed.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>
                  {feed.name} · {feed.token_prefix}… {feed.member_filter ? `· ${feed.member_filter}` : ""}
                  {feed.revoked_at ? " · בוטל" : ""}
                </span>
                {!feed.revoked_at && (
                  <button type="button" className="font-bold text-rose-700" onClick={() => void revokeFeed(feed.id)}>ביטול</button>
                )}
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-600">חיבורים פעילים</div>
            {sessions.map((session) => (
              <div key={session.id} className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                <span>{session.display_name || session.phone || session.email || "משתמש"} · {formatWhen(session.last_seen_at)}</span>
                <button
                  type="button"
                  className="font-bold text-rose-700"
                  onClick={() => {
                    void fetch(`/api/auth/sessions/${session.id}`, { method: "DELETE" }).then(() => load());
                  }}
                >
                  נתק
                </button>
              </div>
            ))}
          </div>
          <a href="/docs" className="block text-xs font-bold text-indigo-700">תיעוד API</a>
        </>
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <button type="button" onClick={() => void logout()} className="w-full rounded-lg bg-slate-800 text-white text-sm font-bold px-3 py-2">
        יציאה מהחשבון
      </button>
    </div>
  );
}
