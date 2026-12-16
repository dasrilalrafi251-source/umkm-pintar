-- Skema Relational PostgreSQL untuk Platform UMKM Pintar
-- Selaras dengan Entity Relationship Diagram (ERD) + Tabel Sessions untuk Serverless Vercel

CREATE SEQUENCE IF NOT EXISTS trx_seq START 1001;
CREATE SEQUENCE IF NOT EXISTS exp_seq START 101;
CREATE SEQUENCE IF NOT EXISTS aud_seq START 1;

CREATE TABLE IF NOT EXISTS business_profile (
  id INTEGER PRIMARY KEY DEFAULT 1,
  name TEXT NOT NULL,
  owner TEXT NOT NULL,
  category TEXT NOT NULL,
  address TEXT NOT NULL,
  investor_partner TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'kasir')),
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
  min_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  shelf_life_days INTEGER NOT NULL DEFAULT 1,
  days_to_expiry INTEGER NOT NULL DEFAULT 1,
  category TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price INTEGER NOT NULL,
  icon TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS menu_recipes (
  menu_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  qty NUMERIC(12, 2) NOT NULL,
  PRIMARY KEY (menu_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  seq_num INTEGER NOT NULL DEFAULT 0,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cashier TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('Tunai', 'QRIS', 'Transfer')),
  total_amount INTEGER NOT NULL,
  total_hpp INTEGER NOT NULL,
  gross_profit INTEGER NOT NULL,
  cash_received INTEGER NOT NULL,
  change_amount INTEGER NOT NULL DEFAULT 0
);

-- Migrasi sekali untuk instalasi lama. Nama yang ambigu tetap khusus pemilik.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_attribute WHERE attrelid = 'transactions'::regclass
      AND attname = 'cashier_id' AND NOT attisdropped
  ) THEN
    ALTER TABLE transactions ADD COLUMN cashier_id TEXT;
    UPDATE transactions t SET cashier_id = u.id
    FROM users u WHERE t.cashier = u.name
      AND NOT EXISTS (SELECT 1 FROM users other WHERE other.name = u.name AND other.id <> u.id);
  END IF;
END
$migration$;

CREATE INDEX IF NOT EXISTS idx_transactions_cashier ON transactions (cashier_id, timestamp DESC, seq_num DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_timestamp ON transactions (timestamp DESC, seq_num DESC);

CREATE TABLE IF NOT EXISTS transaction_items (
  id SERIAL PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  menu_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  unit_hpp INTEGER NOT NULL,
  subtotal INTEGER NOT NULL,
  total_hpp INTEGER NOT NULL,
  recipe JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_tx_items_tx_id ON transaction_items (transaction_id);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  seq_num INTEGER NOT NULL DEFAULT 0,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL,
  recorded_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expenses_timestamp ON expenses (timestamp DESC, seq_num DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  seq_num INTEGER NOT NULL DEFAULT 0,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_seq ON audit_logs (seq_num DESC);
