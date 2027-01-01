"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthForm from "@/app/components/AuthForm";

export default function SetupPage() {
  const router = useRouter();
  const [token, setToken] = useState("");

  useEffect(() => {
    void fetch("/api/auth/status", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { needsSetup?: boolean }) => {
        if (!data.needsSetup) router.replace("/login");
      })
      .catch(() => undefined);
  }, [router]);

  return (
    <AuthForm
      title="הגדרת מנהל ראשון"
      subtitle="החשבון הראשון נוצר רק עם קוד ההגדרה מהשרת. אין הרשמה פתוחה."
      submitLabel="יצירת חשבון מנהל"
      extraFields={
        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-600">קוד הגדרה</span>
          <input
            value={token}
            onChange={(event) => setToken(event.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 [color-scheme:light]"
            required
          />
        </label>
      }
      onSubmit={async ({ email, password, displayName }) => {
        const res = await fetch("/api/auth/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, email, password, displayName: displayName || "רועי" }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) return data.error || "ההגדרה נכשלה";
        router.replace("/");
        router.refresh();
        return null;
      }}
    />
  );
}
