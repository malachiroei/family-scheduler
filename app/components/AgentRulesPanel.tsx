"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Trash2 } from "lucide-react";

type RuleRow = {
  id: string;
  match_type: string;
  match_value: string;
  children_labels?: string[];
  children?: string[];
  sync_to_linked?: boolean;
  linked_children?: string[];
  linked_child?: string | null;
  note?: string | null;
};

const MATCH_LABEL: Record<string, string> = {
  sender: "שולח",
  group: "קבוצה",
  keyword: "מילת מפתח",
  topic: "נושא",
};

export default function AgentRulesPanel() {
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/agent/rules", { cache: "no-store" });
      const data = (await res.json()) as { ok?: boolean; rules?: RuleRow[]; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || "לא הצלחתי לטעון את כללי הזיכרון");
        return;
      }
      setRules(Array.isArray(data.rules) ? data.rules : []);
      setError("");
    } catch {
      setError("לא הצלחתי לטעון את כללי הזיכרון");
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const remove = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/agent/rules?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || "מחיקת הכלל נכשלה");
        return;
      }
      setRules((prev) => prev.filter((rule) => rule.id !== id));
    } catch {
      setError("מחיקת הכלל נכשלה");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-right"
      >
        <span className="text-xs font-bold text-slate-700">כללי זיכרון של הסוכן</span>
        <ChevronDown size={16} className={`text-slate-500 transition-transform ${open ? "rotate-0" : "rotate-90"}`} />
      </button>
      {open ? (
        <div className="space-y-1.5">
          {error ? <p className="text-xs font-semibold text-rose-700">{error}</p> : null}
          {rules.length === 0 && !error ? (
            <p className="text-xs text-slate-500">אין עדיין כללים שמורים. אחרי אישור שיבוץ אפשר לסמן &quot;לזכור לפעם הבאה&quot;.</p>
          ) : (
            rules.map((rule) => (
              <div key={rule.id} className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-800 truncate">
                    {MATCH_LABEL[rule.match_type] ?? rule.match_type}: {rule.match_value}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {(rule.children_labels?.length ? rule.children_labels : rule.children ?? []).join(", ") || "ללא שיוך"}
                    {rule.sync_to_linked
                      ? ` · מסונכרן ללוח החברים${
                          (rule.linked_children?.length ? rule.linked_children : rule.linked_child ? [rule.linked_child] : []).length
                            ? ` (${(rule.linked_children?.length ? rule.linked_children : [rule.linked_child]).filter(Boolean).join(", ")})`
                            : ""
                        }`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void remove(rule.id)}
                  disabled={busyId === rule.id}
                  className="shrink-0 rounded-md p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  aria-label={`מחק כלל ${rule.match_value}`}
                  title="מחק כלל"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
