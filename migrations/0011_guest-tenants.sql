-- Up Migration

-- The public demo's guests: a tenant made by an invite link, deleted once it
-- expires. Null for every other tenant (seeded ones never expire).
ALTER TABLE tenants ADD COLUMN guest_expires_at timestamptz;

-- Serves the sign-in's count of live guests and the deletion of expired ones,
-- reading guests only.
CREATE INDEX tenants_guest_expires_at_idx
  ON tenants (guest_expires_at)
  WHERE guest_expires_at IS NOT NULL;

-- Down Migration

DROP INDEX tenants_guest_expires_at_idx;
ALTER TABLE tenants DROP COLUMN guest_expires_at;
