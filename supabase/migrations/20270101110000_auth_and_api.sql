-- Invite-only family auth, hashed API keys, audit log, and closed RLS.
-- Safe to run more than once. Does not delete schedule rows or family members.

CREATE TABLE IF NOT EXISTS family_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  display_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES family_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash TEXT NOT NULL UNIQUE,
  created_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL,
  created_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  actor_label TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  before JSONB,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_idempotency (
  idempotency_key TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (actor_id, idempotency_key)
);

ALTER TABLE IF EXISTS public.schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.scheduler_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.agent_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.family_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.family_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.family_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.api_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.api_idempotency ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.schedule FROM anon, authenticated;
REVOKE ALL ON TABLE public.scheduler_state FROM anon, authenticated;

DROP POLICY IF EXISTS scheduler_state_all ON public.scheduler_state;
DROP POLICY IF EXISTS "Service role full access on scheduler_state" ON public.scheduler_state;
CREATE POLICY "Service role full access on scheduler_state"
  ON public.scheduler_state
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
