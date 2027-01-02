"use client";

import { useEffect, useState } from "react";

type OpenApiDoc = {
  paths: Record<string, Record<string, { summary?: string }>>;
};

export default function DocsPage() {
  const [doc, setDoc] = useState<OpenApiDoc | null>(null);
  const [error, setError] = useState("");
  const [apiKey, setApiKey] = useState("");

  const load = async (key?: string) => {
    const params = key ? `?api_key=${encodeURIComponent(key)}` : "";
    const res = await fetch(`/api/openapi.json${params}`, {
      cache: "no-store",
      headers: key ? { Authorization: `Bearer ${key}` } : undefined,
    });
    if (!res.ok) {
      setError("צריך להתחבר או להזין מפתח API תקף.");
      setDoc(null);
      return;
    }
    setDoc((await res.json()) as OpenApiDoc);
    setError("");
  };

  useEffect(() => {
    const fromQuery = new URLSearchParams(window.location.search).get("api_key") || "";
    if (fromQuery) setApiKey(fromQuery);
    void load(fromQuery || undefined);
  }, []);

  const paths = Object.entries(doc?.paths ?? {});
  return (
    <main className="min-h-screen bg-slate-50 p-4" dir="rtl">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <h1 className="text-2xl font-bold text-slate-800">Family Scheduler API</h1>
        <p className="text-sm text-slate-600">
          קריאה ועדכון עם <code>Authorization: Bearer muse_...</code>. רווחים, ירידת שורה ומרכאות מסביב למפתח מתעלמים מהם.
          דוגמה: <code>GET /api/schedule?weekStart=2027-01-04&amp;start=2027-01-04&amp;end=2027-01-10</code> ו-
          <code>GET /api/tasks?from=2027-01-04&amp;to=2027-01-10</code>.
          מפתח קריאה בלבד יכול לבצע GET. מפתח כתיבה יכול גם ליצור, לעדכן ולמחוק משימות.
          בלוח הפתוח (<code>AUTH_DISABLED=true</code>) הדף הזה והמסמך נפתחים בלי התחברות. בלוח הנעול צריך כניסה או מפתח.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void load(apiKey.trim());
          }}
        >
          <input
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="הדביקו מפתח API"
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          />
          <button type="submit" className="rounded-lg bg-slate-800 text-white text-sm font-bold px-3 py-2">
            הצג תיעוד
          </button>
        </form>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        {doc && (
          <>
            <p className="text-sm">
              מסמך OpenAPI: <a className="text-indigo-700 font-bold" href={`/api/openapi.json${apiKey ? `?api_key=${encodeURIComponent(apiKey)}` : ""}`}>/api/openapi.json</a>
            </p>
            <div className="space-y-3">
              {paths.map(([path, methods]) => (
                <section key={path} className="border border-slate-200 rounded-xl p-3">
                  <h2 className="font-bold text-slate-800">{path}</h2>
                  <ul className="text-sm text-slate-600 mt-1 space-y-1">
                    {Object.entries(methods).map(([method, spec]) => (
                      <li key={method}>
                        <span className="font-bold uppercase">{method}</span> — {spec.summary}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
