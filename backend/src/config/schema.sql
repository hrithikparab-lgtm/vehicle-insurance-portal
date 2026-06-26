-- ============================================================
-- Vehicle Insurance Portal — Phase 1 POC schema (PostgreSQL)
-- ============================================================
-- Run this against the Render managed Postgres instance.
-- Idempotent-ish: uses IF NOT EXISTS so re-running is safe.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- for gen_random_uuid()

-- ------------------------------------------------------------
-- Customers
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name       TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  dl_number       TEXT,            -- driving licence, extracted from DL scan
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Vehicles
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vehicles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id         UUID REFERENCES customers(id) ON DELETE SET NULL,
  vehicle_class       TEXT NOT NULL,        -- private_car | two_wheeler | commercial
  registration_number TEXT,
  make                TEXT,
  model               TEXT,
  variant             TEXT,
  fuel_type           TEXT,
  engine_cc           INTEGER,
  gross_vehicle_weight INTEGER,             -- kg, for commercial
  chassis_number      TEXT,
  engine_number       TEXT,
  registration_date   DATE,
  ex_showroom_price   NUMERIC(12,2),
  city                TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Quotes
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id      UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  coverage_type   TEXT NOT NULL,            -- third_party | comprehensive
  idv             NUMERIC(12,2),
  claim_free_years INTEGER DEFAULT 0,
  voluntary_deductible NUMERIC(10,2) DEFAULT 0,
  addons          JSONB DEFAULT '[]'::jsonb,
  net_premium     NUMERIC(12,2),
  gst             NUMERIC(12,2),
  total_premium   NUMERIC(12,2),
  breakdown       JSONB,                    -- full calculation breakdown
  status          TEXT NOT NULL DEFAULT 'draft', -- draft | accepted | expired
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Policies
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS policies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id        UUID REFERENCES quotes(id) ON DELETE SET NULL,
  vehicle_id      UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  customer_id     UUID REFERENCES customers(id) ON DELETE SET NULL,
  policy_number   TEXT UNIQUE NOT NULL,
  coverage_type   TEXT NOT NULL,
  idv             NUMERIC(12,2),
  total_premium   NUMERIC(12,2),
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  ncb_carry_forward NUMERIC(4,2) DEFAULT 0, -- NCB % to carry into next renewal
  pdf_url         TEXT,                     -- S3 URL of generated policy PDF
  status          TEXT NOT NULL DEFAULT 'active', -- active | expired | cancelled
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Documents (RC, DL, previous policy, inspection photos, claim photos)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id      UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  doc_type        TEXT NOT NULL,            -- rc | dl | prev_policy | inspection | claim
  s3_key          TEXT NOT NULL,            -- object key in S3 bucket
  s3_url          TEXT,
  extracted_data  JSONB,                    -- AI-extracted fields from this doc
  extraction_status TEXT DEFAULT 'pending', -- pending | done | failed
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Inspections
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inspections (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id      UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | completed
  ai_summary      JSONB,                    -- detected damage, flags
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Claims
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS claims (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id       UUID REFERENCES policies(id) ON DELETE CASCADE,
  claim_number    TEXT UNIQUE NOT NULL,
  incident_date   DATE,
  description     TEXT,
  ai_severity     TEXT,                     -- minor | moderate | major | total_loss
  ai_assessment   JSONB,                    -- detail from claim photo analysis
  surveyor_name   TEXT,
  status          TEXT NOT NULL DEFAULT 'raised', -- raised | surveyor_assigned | approved | settled | rejected
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Helpful indexes
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_vehicles_customer ON vehicles(customer_id);
CREATE INDEX IF NOT EXISTS idx_quotes_vehicle ON quotes(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_policies_vehicle ON policies(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_documents_vehicle ON documents(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_claims_policy ON claims(policy_id);

-- ------------------------------------------------------------
-- File storage (replaces S3 — stores binary in Postgres)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS file_storage (
  id          UUID PRIMARY KEY,
  filename    TEXT NOT NULL,
  mime_type   TEXT,
  doc_type    TEXT,
  data        BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
