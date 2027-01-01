BEGIN;

-- Add Daraja STK metadata without changing or deleting existing payment rows.
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS checkout_request_id text,
  ADD COLUMN IF NOT EXISTS merchant_request_id text,
  ADD COLUMN IF NOT EXISTS phone_number text,
  ADD COLUMN IF NOT EXISTS payment_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS result_code integer,
  ADD COLUMN IF NOT EXISTS result_description text,
  ADD COLUMN IF NOT EXISTS mpesa_receipt_number text;

CREATE UNIQUE INDEX IF NOT EXISTS payments_checkout_request_unique
  ON payments(checkout_request_id);

CREATE UNIQUE INDEX IF NOT EXISTS payments_mpesa_receipt_unique
  ON payments(upper(mpesa_receipt_number));

COMMIT;
