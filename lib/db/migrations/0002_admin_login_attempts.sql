BEGIN;

CREATE TABLE admin_login_attempts (
  ip_hash text PRIMARY KEY,
  attempts integer NOT NULL,
  window_expires_at timestamptz NOT NULL
);

CREATE INDEX admin_login_attempts_expires_at_idx
  ON admin_login_attempts(window_expires_at);

COMMIT;
