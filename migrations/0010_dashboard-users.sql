-- Up Migration

-- The dashboard's users: one seeded per tenant (no sign-up flow in the MVP).
-- A user logs in by email and gets a token for its tenant only.
CREATE TABLE users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid        NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- Unique across tenants, since the login names no tenant. Stored in lower
  -- case, so the one unique index also makes the login case-insensitive.
  email         text        NOT NULL UNIQUE CHECK (email = lower(email)),
  -- scrypt$N$r$p$<salt>$<hash> (base64), never the password.
  password_hash text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX users_tenant_id_idx ON users (tenant_id);

-- Down Migration

DROP TABLE users;
