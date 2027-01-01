"use client";

import { useMemo, useState } from "react";

export type ImportPreviewEvent = {
  id: string;
  date: string;
  weekday: string;
  time: string;
  endTime: string | null;
  title: string;
  location: string | null;
  child: string;
  childLabel: string;
  type: string;
  classTags: string[];
  notes: string | null;
  duplicate: boolean;
  dateWarning: string | null;
  selected?: boolean;
};

export default function ImportPreviewModal({
  events,
  busy,
  onCancel,
  onConfirm,
}: {
  events: ImportPreviewEvent[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (payload: { events: ImportPreviewEvent[]; classes: string[] }) => void;
}) {
  const classOptions = useMemo(() => {
    const tags = new Set<string>(["כללי", "ללא כיתה"]);
    for (const event of events) {
      for (const tag of event.classTags) tags.add(tag);
    }
    return [...tags];
  }, [events]);

  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [rows, setRows] = useState(() =>
    events.map((event) => ({ ...event, selected: !event.duplicate })),
  );

  const visible = rows.filter((event) => {
    if (!selectedClasses.length) return true;
    if (!event.classTags.length) return selectedClasses.includes("כללי") || selectedClasses.includes("ללא כיתה");
    return event.classTags.some((tag) => selectedClasses.includes(tag));
  });

  const toggleClass = (tag: string) => {
    setSelectedClasses((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-start sm:items-center justify-center p-3">
      <div className="w-full max-w-2xl max-h-[90dvh] overflow-hidden bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-lg font-bold text-slate-800">תצוגה מקדימה לפני ייבוא</h3>
          <p className="text-xs text-slate-500 mt-1">בדקו תאריך ויום בשבוע. כפילויות מסומנות ולא יישמרו.</p>
        </div>
        <div className="px-4 py-2 border-b border-slate-100 flex flex-wrap gap-2">
          {classOptions.map((tag) => {
            const active = selectedClasses.includes(tag);
            return (
              <label key={tag} className={`text-xs font-bold rounded-full border px-2 py-1 ${active ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-700"}`}>
                <input type="checkbox" className="ml-1" checked={active} onChange={() => toggleClass(tag)} />
                {tag}
              </label>
            );
          })}
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {visible.map((event) => (
            <label key={event.id} className={`block rounded-xl border p-3 ${event.duplicate ? "bg-amber-50 border-amber-200" : "bg-slate-50 border-slate-200"}`}>
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(event.selected) && !event.duplicate}
                  disabled={event.duplicate}
                  onChange={(e) =>
                    setRows((prev) => prev.map((row) => (row.id === event.id ? { ...row, selected: e.target.checked } : row)))
                  }
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-800">{event.title}</div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {event.weekday} · {event.date} · {event.time}
                    {event.endTime ? `–${event.endTime}` : ""} · {event.childLabel}
                    {event.classTags.length ? ` · ${event.classTags.join(", ")}` : ""}
                  </div>
                  {event.location ? <div className="text-xs text-slate-500">{event.location}</div> : null}
                  {event.duplicate ? <div className="text-xs font-bold text-amber-800 mt-1">כבר קיים בלוח</div> : null}
                  {event.dateWarning ? <div className="text-xs font-bold text-rose-700 mt-1">{event.dateWarning}</div> : null}
                </div>
              </div>
            </label>
          ))}
        </div>
        <div className="px-4 py-3 border-t border-slate-200 flex gap-2">
          <button type="button" onClick={onCancel} className="flex-1 rounded-xl border border-slate-300 py-2 text-sm font-bold">ביטול</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm({ events: rows, classes: selectedClasses })}
            className="flex-1 rounded-xl bg-indigo-600 text-white py-2 text-sm font-bold disabled:opacity-60"
          >
            {busy ? "שומר..." : "ייבוא הנבחרים"}
          </button>
        </div>
      </div>
    </div>
  );
}
