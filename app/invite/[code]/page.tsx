"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthForm from "@/app/components/AuthForm";

const GONE_MESSAGE = "קישור ההזמנה כבר נוצל או שפג תוקפו";

export default function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const router = useRouter();
  const [open, setOpen] = useState<boolean | null>(null);

  useEffect(() => {
    void fetch(`/api/auth/invite?code=${encodeURIComponent(code)}`, { cache: "no-store" })
      .then((res) => setOpen(res.ok))
      .catch(() => setOpen(false));
  }, [code]);

  if (open === false) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4" dir="rtl">
        <p className="text-slate-700 font-bold">{GONE_MESSAGE}</p>
      </main>
    );
  }

  if (open === null) {
    return <main className="min-h-screen bg-slate-50" />;
  }

  return (
    <AuthForm
      title="הצטרפות למשפחה"
      subtitle="החשבון נוצר רק עם קישור הזמנה מהמנהל. הקישור תקף לשימוש אחד."
      submitLabel="יצירת חשבון"
      onSubmit={async ({ email, password, displayName }) => {
        const res = await fetch("/api/auth/invite", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, email, password, displayName }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (res.status === 410 || res.status === 400) {
          setOpen(false);
          return GONE_MESSAGE;
        }
        if (!res.ok) return data.error || "ההצטרפות נכשלה";
        router.replace("/");
        router.refresh();
        return null;
      }}
    />
  );
}
