BEGIN;

ALTER TABLE users
  ADD COLUMN registration_flow text NOT NULL DEFAULT 'legacy',
  ADD COLUMN profile_completed boolean NOT NULL DEFAULT true,
  ADD COLUMN account_claim_token_hash text,
  ADD COLUMN account_claim_expires_at timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM users
    WHERE email IS NOT NULL
    GROUP BY lower(email)
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot add case-insensitive email index: duplicate emails exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM payments p
    LEFT JOIN users u ON u.id = p.user_id
    WHERE u.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot add payment user foreign key: orphaned payment rows exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM payments
    GROUP BY upper(mpesa_code)
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot add unique M-PESA code index: duplicate codes exist';
  END IF;
END
$$;

CREATE UNIQUE INDEX users_email_lower_unique ON users(lower(email));

ALTER TABLE payments
  ADD CONSTRAINT payments_user_id_users_id_fk
  FOREIGN KEY (user_id) REFERENCES users(id);

CREATE INDEX payments_user_id_idx ON payments(user_id);
CREATE UNIQUE INDEX payments_mpesa_code_unique ON payments(upper(mpesa_code));

COMMIT;
