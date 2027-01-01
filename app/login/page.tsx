"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import AuthForm from "@/app/components/AuthForm";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/status", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { needsSetup?: boolean }) => setNeedsSetup(Boolean(data.needsSetup)))
      .catch(() => undefined);
  }, []);

  return (
    <AuthForm
      title="כניסה ללוח המשפחתי"
      subtitle={needsSetup ? "עדיין אין חשבון מנהל. עברו קודם להגדרה הראשונית." : "רק בני המשפחה עם חשבון יכולים להיכנס."}
      submitLabel="כניסה"
      showDisplayName={false}
      identifierLabel="נייד או אימייל"
      identifierType="text"
      identifierInputMode="text"
      identifierPlaceholder="05X-XXXXXXX או אימייל"
      extraFields={
        needsSetup ? (
          <a href="/setup" className="block text-sm font-bold text-indigo-700">
            יצירת חשבון המנהל הראשון
          </a>
        ) : null
      }
      onSubmit={async ({ identifier, password }) => {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier, email: identifier, password }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) return data.error || "הכניסה נכשלה";
        router.replace(searchParams.get("next") || "/");
        router.refresh();
        return null;
      }}
    />
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-slate-50 pt-[max(1.5rem,env(safe-area-inset-top))]" />}>
      <LoginForm />
    </Suspense>
  );
}
