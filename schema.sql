-- Diese Tabelle einmalig im Neon SQL Editor ausführen.
CREATE TABLE IF NOT EXISTS orders (
  id                SERIAL PRIMARY KEY,
  stripe_session_id TEXT UNIQUE NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  customer_name     TEXT NOT NULL,
  phone             TEXT NOT NULL,
  order_type        TEXT NOT NULL,      -- 'delivery' oder 'pickup'
  street            TEXT,
  house_number      TEXT,
  zip               TEXT,
  city              TEXT,
  note              TEXT,
  items             JSONB NOT NULL,     -- [{ "id": "pizza", "name": "Pizza", "quantity": 2 }]
  delivery_cents    INTEGER NOT NULL DEFAULT 0,
  total_cents       INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'paid'
);
