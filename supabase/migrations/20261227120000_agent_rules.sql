-- Agent memory rules. Safe to run more than once.
CREATE TABLE IF NOT EXISTS agent_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_type TEXT NOT NULL CHECK (match_type IN ('sender', 'group', 'keyword', 'topic')),
  match_value TEXT NOT NULL,
  children JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_type TEXT,
  sync_to_linked BOOLEAN NOT NULL DEFAULT FALSE,
  linked_child TEXT,
  linked_children JSONB NOT NULL DEFAULT '[]'::jsonb,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_rules_match_uidx
  ON agent_rules (match_type, lower(match_value));
