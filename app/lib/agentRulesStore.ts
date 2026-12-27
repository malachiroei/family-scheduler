import { sql, sqlJson } from "@/app/lib/db";
import type { FamilyRoster } from "@/app/lib/familyMembers";

export const AGENT_RULE_MATCH_TYPES = ["sender", "group", "keyword", "topic"] as const;
export type AgentRuleMatchType = (typeof AGENT_RULE_MATCH_TYPES)[number];

export type AgentRule = {
  id: string;
  match_type: AgentRuleMatchType;
  match_value: string;
  children: string[];
  default_type: string | null;
  sync_to_linked: boolean;
  linked_child: string | null;
  linked_children: string[];
  note: string | null;
  created_at: string;
};

export type SuggestedRule = {
  match_type: AgentRuleMatchType;
  match_value: string;
  label_he: string;
};

export type DetectedContext = {
  sender_name: string | null;
  group_name: string | null;
  summary: string | null;
};

let tableReady = false;

const asMatchType = (value: unknown): AgentRuleMatchType | null => {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (AGENT_RULE_MATCH_TYPES as readonly string[]).includes(raw) ? (raw as AgentRuleMatchType) : null;
};

const parseChildren = (raw: unknown): string[] => {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return raw.trim() ? [raw.trim()] : [];
    }
  }
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item ?? "").trim()).filter(Boolean))];
};

const rowToRule = (row: Record<string, unknown>): AgentRule | null => {
  const matchType = asMatchType(row.match_type);
  const matchValue = typeof row.match_value === "string" ? row.match_value.trim() : "";
  const id = typeof row.id === "string" ? row.id : row.id != null ? String(row.id) : "";
  if (!id || !matchType || !matchValue) return null;
  return {
    id,
    match_type: matchType,
    match_value: matchValue,
    children: parseChildren(row.children),
    default_type: typeof row.default_type === "string" && row.default_type.trim() ? row.default_type.trim() : null,
    sync_to_linked: row.sync_to_linked === true || row.sync_to_linked === "t" || row.sync_to_linked === "true",
    linked_child: typeof row.linked_child === "string" && row.linked_child.trim() ? row.linked_child.trim() : null,
    linked_children: (() => {
      const parsed = parseChildren(row.linked_children);
      if (parsed.length) return parsed;
      return typeof row.linked_child === "string" && row.linked_child.trim() ? [row.linked_child.trim()] : [];
    })(),
    note: typeof row.note === "string" && row.note.trim() ? row.note.trim() : null,
    created_at: row.created_at ? String(row.created_at) : new Date().toISOString(),
  };
};

export const ensureAgentRulesTable = async () => {
  if (tableReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS agent_rules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      match_type TEXT NOT NULL,
      match_value TEXT NOT NULL,
      children JSONB NOT NULL DEFAULT '[]'::jsonb,
      default_type TEXT,
      sync_to_linked BOOLEAN NOT NULL DEFAULT FALSE,
      linked_child TEXT,
      linked_children JSONB NOT NULL DEFAULT '[]'::jsonb,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    ALTER TABLE agent_rules
    ADD COLUMN IF NOT EXISTS linked_children JSONB NOT NULL DEFAULT '[]'::jsonb
  `;
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS agent_rules_match_uidx
    ON agent_rules (match_type, lower(match_value))
  `;
  tableReady = true;
};

export const loadAgentRules = async (): Promise<AgentRule[]> => {
  await ensureAgentRulesTable();
  const result = await sql`
    SELECT id::text AS id, match_type, match_value, children, default_type,
           sync_to_linked, linked_child, linked_children, note, created_at
    FROM agent_rules
    ORDER BY created_at DESC
  `;
  return (result.rows as Record<string, unknown>[]).map(rowToRule).filter((rule): rule is AgentRule => Boolean(rule));
};

export const deleteAgentRule = async (id: string): Promise<boolean> => {
  await ensureAgentRulesTable();
  const result = await sql`DELETE FROM agent_rules WHERE id::text = ${id}`;
  return result.rowCount > 0;
};

export const upsertAgentRule = async (input: {
  match_type: AgentRuleMatchType;
  match_value: string;
  children: string[];
  default_type?: string | null;
  sync_to_linked?: boolean;
  linked_child?: string | null;
  linked_children?: string[];
  note?: string | null;
}): Promise<AgentRule> => {
  await ensureAgentRulesTable();
  const matchValue = input.match_value.trim();
  const children = [...new Set(input.children.map((child) => child.trim()).filter(Boolean))];
  const linkedChildren = [...new Set((input.linked_children ?? []).map((child) => child.trim()).filter(Boolean))];
  const linkedChild = linkedChildren[0] ?? (input.linked_child?.trim() || null);
  const existing = await sql`
    SELECT id::text AS id FROM agent_rules
    WHERE match_type = ${input.match_type} AND lower(match_value) = lower(${matchValue})
    LIMIT 1
  `;
  const existingId = typeof existing.rows[0]?.id === "string" ? existing.rows[0].id : "";
  const result = existingId
    ? await sql`
        UPDATE agent_rules SET
          children = ${sqlJson(children)},
          default_type = COALESCE(${input.default_type ?? null}, default_type),
          sync_to_linked = ${Boolean(input.sync_to_linked)},
          linked_child = ${linkedChild},
          linked_children = ${sqlJson(linkedChildren)},
          note = COALESCE(${input.note ?? null}, note)
        WHERE id::text = ${existingId}
        RETURNING id::text AS id, match_type, match_value, children, default_type,
                  sync_to_linked, linked_child, linked_children, note, created_at
      `
    : await sql`
        INSERT INTO agent_rules (match_type, match_value, children, default_type, sync_to_linked, linked_child, linked_children, note)
        VALUES (
          ${input.match_type},
          ${matchValue},
          ${sqlJson(children)},
          ${input.default_type ?? null},
          ${Boolean(input.sync_to_linked)},
          ${linkedChild},
          ${sqlJson(linkedChildren)},
          ${input.note ?? null}
        )
        RETURNING id::text AS id, match_type, match_value, children, default_type,
                  sync_to_linked, linked_child, linked_children, note, created_at
      `;
  const rule = rowToRule((result.rows[0] ?? {}) as Record<string, unknown>);
  if (!rule) throw new Error("שמירת כלל הזיכרון נכשלה");
  return rule;
};

const fold = (value: string) =>
  value
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/["'`׳״]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const containsFolded = (haystack: string, needle: string) => {
  const hay = fold(haystack);
  const need = fold(needle);
  return Boolean(need) && hay.includes(need);
};

export const resolveRuleChildren = (rule: AgentRule, roster: FamilyRoster): string[] => {
  const keys: string[] = [];
  for (const raw of rule.children) {
    const key = roster.resolveMemberKey(raw);
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
};

export type RuleMatch = {
  rule: AgentRule;
  children: string[];
};

/**
 * A rule matches only on its own field. A roster first name inside a longer
 * sender name ("עמית גובני") is not a rule and must not assign that child.
 */
export const matchAgentRules = (
  rules: AgentRule[],
  context: DetectedContext,
  haystack: string,
  roster: FamilyRoster,
): RuleMatch[] => {
  const sender = context.sender_name ?? "";
  const group = context.group_name ?? "";
  const text = `${haystack} ${context.summary ?? ""}`;
  const hits: RuleMatch[] = [];
  for (const rule of rules) {
    const children = resolveRuleChildren(rule, roster);
    if (!children.length) continue;
    let matched = false;
    if (rule.match_type === "sender") matched = containsFolded(sender, rule.match_value) || fold(sender) === fold(rule.match_value);
    else if (rule.match_type === "group") matched = containsFolded(group, rule.match_value) || fold(group) === fold(rule.match_value);
    else matched = containsFolded(text, rule.match_value) || containsFolded(group, rule.match_value) || containsFolded(sender, rule.match_value);
    if (matched) hits.push({ rule, children });
  }
  return hits;
};

/** One confident assignment: every matching rule names the same children. */
export const confidentRuleMatch = (matches: RuleMatch[]): RuleMatch | null => {
  if (!matches.length) return null;
  const signature = (children: string[]) => [...children].sort().join("|");
  const first = signature(matches[0].children);
  if (matches.some((match) => signature(match.children) !== first)) return null;
  return matches[0];
};

const WEEKDAY_ONLY_RE = /^(?:יום(?:\s+(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת))?|שבוע)$/;

export const suggestRuleFromContext = (context: DetectedContext, haystack: string): SuggestedRule | null => {
  const group = context.group_name?.trim() ?? "";
  const sender = context.sender_name?.trim() ?? "";
  if (group && !WEEKDAY_ONLY_RE.test(group)) {
    return {
      match_type: "group",
      match_value: group,
      label_he: `קבוצה: ${group}`,
    };
  }
  if (sender && !WEEKDAY_ONLY_RE.test(sender)) {
    return {
      match_type: "sender",
      match_value: sender,
      label_he: `שולח: ${sender}`,
    };
  }
  return null;
};

export const rulesForPrompt = (rules: AgentRule[], roster: FamilyRoster) =>
  rules.slice(0, 80).map((rule) => ({
    id: rule.id,
    match_type: rule.match_type,
    match_value: rule.match_value,
    children: resolveRuleChildren(rule, roster).map((key) => roster.labelForMemberKey(key) || key),
    default_type: rule.default_type,
    note: rule.note,
  }));
