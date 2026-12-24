-- One-click demo workspaces: a private workspace per visitor on the 'demo' plan, deleted when
-- demo_expires_at passes, owned by a 'demo' user that has no password.
ALTER TABLE workspaces DROP CONSTRAINT workspaces_plan_check;
ALTER TABLE workspaces ADD CONSTRAINT workspaces_plan_check CHECK (plan IN ('free', 'pro', 'team', 'enterprise', 'demo'));
ALTER TABLE workspaces ADD COLUMN demo_expires_at timestamptz;
CREATE INDEX workspaces_demo_expiry_idx ON workspaces (demo_expires_at) WHERE demo_expires_at IS NOT NULL;

ALTER TABLE users DROP CONSTRAINT users_signup_method_check;
ALTER TABLE users ADD CONSTRAINT users_signup_method_check CHECK (signup_method IN ('admin', 'password', 'google', 'demo'));
