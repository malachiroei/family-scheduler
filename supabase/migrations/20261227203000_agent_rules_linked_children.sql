-- Linked-board assignees for a remembered agent rule. Safe to run more than once.
ALTER TABLE agent_rules
  ADD COLUMN IF NOT EXISTS linked_children JSONB NOT NULL DEFAULT '[]'::jsonb;
