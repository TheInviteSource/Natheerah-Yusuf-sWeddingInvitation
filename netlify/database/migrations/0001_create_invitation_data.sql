CREATE TABLE IF NOT EXISTS invited_guests (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  party_limit INTEGER NOT NULL CHECK (party_limit >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rsvps (
  guest_id BIGINT PRIMARY KEY REFERENCES invited_guests(id) ON DELETE CASCADE,
  attendance TEXT NOT NULL CHECK (attendance IN ('yes', 'no')),
  attendee_names TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS private_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  client_key TEXT NOT NULL,
  window_start BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, window_start)
);
