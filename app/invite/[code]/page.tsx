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
      <main className="min-h-screen bg-slate-50 flex items-center justify-center px-4 pb-6 pt-[max(1.5rem,env(safe-area-inset-top))] [color-scheme:light]" dir="rtl">
        <p className="text-slate-700 font-bold">{GONE_MESSAGE}</p>
      </main>
    );
  }

  if (open === null) {
    return <main className="min-h-screen bg-slate-50 pt-[max(1.5rem,env(safe-area-inset-top))]" />;
  }

  return (
    <AuthForm
      title="הצטרפות למשפחה"
      subtitle="החשבון נוצר רק עם קישור הזמנה מהמנהל. הקישור תקף לשימוש אחד."
      submitLabel="יצירת חשבון"
      showDisplayName={false}
      identifierLabel="מספר נייד"
      identifierType="tel"
      identifierInputMode="tel"
      identifierAutoComplete="tel"
      identifierPlaceholder="05X-XXXXXXX"
      onSubmit={async ({ identifier, password }) => {
        const res = await fetch("/api/auth/invite", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, phone: identifier, password }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (res.status === 410) {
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
