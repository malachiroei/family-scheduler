import { openApiDocument } from "@/app/lib/openapi";

export const dynamic = "force-dynamic";

export default function DocsPage() {
  const paths = Object.entries(openApiDocument.paths);
  return (
    <main className="min-h-screen bg-slate-50 p-4" dir="rtl">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <h1 className="text-2xl font-bold text-slate-800">Family Scheduler API</h1>
        <p className="text-sm text-slate-600">
          אימות עם <code>Authorization: Bearer &lt;API_KEY&gt;</code>. מפתח קריאה בלבד יכול לבצע GET.
          מפתח כתיבה יכול גם ליצור, לעדכן ולמחוק. כל התאריכים באזור הזמן Asia/Jerusalem.
        </p>
        <p className="text-sm text-slate-600">
          דוגמה: <code>GET /api/tasks?from=2027-01-01&amp;to=2027-01-31&amp;child=ravid&amp;when=future</code>
        </p>
        <p className="text-sm text-slate-600">
          ביצירה אפשר לשלוח <code>Idempotency-Key</code> כדי שניסיון חוזר לא ייצור כפילות.
        </p>
        <p className="text-sm">
          מסמך OpenAPI: <a className="text-indigo-700 font-bold" href="/api/openapi.json">/api/openapi.json</a>
        </p>
        <div className="space-y-3">
          {paths.map(([path, methods]) => (
            <section key={path} className="border border-slate-200 rounded-xl p-3">
              <h2 className="font-bold text-slate-800">{path}</h2>
              <ul className="text-sm text-slate-600 mt-1 space-y-1">
                {Object.entries(methods as Record<string, { summary?: string }>).map(([method, spec]) => (
                  <li key={method}>
                    <span className="font-bold uppercase">{method}</span> — {spec.summary}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <pre className="text-xs bg-slate-900 text-slate-100 rounded-xl p-3 overflow-x-auto" dir="ltr">{`curl -H "Authorization: Bearer muse_..." \\
  "https://YOUR_HOST/api/tasks?when=future"

curl -X POST "https://YOUR_HOST/api/tasks" \\
  -H "Authorization: Bearer muse_..." \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: 7c2f0d1a" \\
  -d '{"title":"אימון כדורסל","date":"2027-01-10","time":"16:30","child":"ravid"}'`}</pre>
      </div>
    </main>
  );
}
