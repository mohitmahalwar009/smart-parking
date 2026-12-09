-- 001_schema.sql — SmartPark PostgreSQL Schema (re-runnable / idempotent)
-- Enables btree_gist (for non-overlapping reservation exclusion constraints) and pgcrypto.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Settings (configurable operational parameters, e.g. no_show_grace_minutes)
CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Parking Zones
CREATE TABLE IF NOT EXISTS zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  label text UNIQUE NOT NULL,
  description text NOT NULL DEFAULT '',
  x numeric NOT NULL DEFAULT 0,
  z numeric NOT NULL DEFAULT 0,
  width numeric NOT NULL DEFAULT 17.5,
  depth numeric NOT NULL DEFAULT 13.5,
  accent_hex text NOT NULL DEFAULT '#168BFF',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Parking Slots / Bays
CREATE TABLE IF NOT EXISTS slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  label text NOT NULL,
  type text NOT NULL CHECK (type IN ('car', 'bike', 'ev', 'accessible')),
  x numeric NOT NULL,
  z numeric NOT NULL,
  rotation numeric NOT NULL DEFAULT 0,
  is_blocked boolean NOT NULL DEFAULT false,
  blocked_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zone_id, label)
);

CREATE INDEX IF NOT EXISTS slots_zone_idx ON slots(zone_id);

-- 4. Profiles (roles stored strictly in DB, never trusted from client input)
CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL DEFAULT 'driver' CHECK (role IN ('driver', 'attendant')),
  display_name text NOT NULL,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  phone text NOT NULL DEFAULT '',
  campus_id text NOT NULL DEFAULT '',
  staff_id text NOT NULL DEFAULT '',
  assigned_lot text NOT NULL DEFAULT 'Campus Main Lot',
  avatar_url text,
  avatar_colour text NOT NULL DEFAULT '#168BFF',
  department text NOT NULL DEFAULT '',
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_disabled boolean NOT NULL DEFAULT false,
  min_token_iat bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sign_in_at timestamptz
);

-- 5. Vehicles (max 3 per user enforced by DB trigger)
CREATE TABLE IF NOT EXISTS vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  type text NOT NULL CHECK (type IN ('hatchback', 'sedan', 'suv', 'motorbike', 'ev')),
  colour text NOT NULL DEFAULT '#168BFF',
  plate_number text NOT NULL DEFAULT '',
  accessibility_flag boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vehicles_user_idx ON vehicles(user_id);

-- 6. Favourites (exactly one of slot_id or zone_id set; unique per user and target)
CREATE TABLE IF NOT EXISTS favourites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  slot_id uuid REFERENCES slots(id) ON DELETE CASCADE,
  zone_id uuid REFERENCES zones(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT favourites_target_xor CHECK (
    (slot_id IS NOT NULL AND zone_id IS NULL) OR
    (slot_id IS NULL AND zone_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS favourites_user_slot_uidx
  ON favourites(user_id, slot_id) WHERE slot_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS favourites_user_zone_uidx
  ON favourites(user_id, zone_id) WHERE zone_id IS NOT NULL;

-- 7. Reservations (stored statuses: confirmed | cancelled | completed | no_show)
-- Non-overlapping half-open interval [start_at, end_at) enforced via GIST exclusion constraint.
CREATE TABLE IF NOT EXISTS reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES slots(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES vehicles(id) ON DELETE SET NULL,
  reservation_code text UNIQUE NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show')),
  modified_count integer NOT NULL DEFAULT 0,
  extended_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reservations_valid_window CHECK (end_at > start_at),
  CONSTRAINT reservations_no_overlap EXCLUDE USING gist (
    slot_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (status = 'confirmed')
);

CREATE INDEX IF NOT EXISTS reservations_user_idx ON reservations(user_id, start_at DESC);
CREATE INDEX IF NOT EXISTS reservations_slot_idx ON reservations(slot_id, start_at);

-- 8. Visits (manual attendant entry & exit; PK = reservation_id prevents duplicate visits)
CREATE TABLE IF NOT EXISTS visits (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  reservation_id uuid PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
  entered_at timestamptz NOT NULL,
  exited_at timestamptz,
  plate_number text,
  vehicle_type text,
  vehicle_colour text,
  recorded_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  exit_recorded_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  CONSTRAINT visits_valid_exit CHECK (exited_at IS NULL OR exited_at >= entered_at)
);

-- 9. In-app Notifications (deduplicated via unique dedupe_key)
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL DEFAULT '',
  message text NOT NULL,
  reservation_id uuid REFERENCES reservations(id) ON DELETE SET NULL,
  slot_id uuid REFERENCES slots(id) ON DELETE SET NULL,
  dedupe_key text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);

-- 10. Reservation Audit Log (append-only; updates and deletes blocked by trigger)
CREATE TABLE IF NOT EXISTS reservation_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role text NOT NULL DEFAULT 'system',
  action text NOT NULL,
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reservation_audit_res_idx ON reservation_audit(reservation_id, created_at DESC);

-- 11. Auth Events (login attempt audit & server-side cooldown tracking)
CREATE TABLE IF NOT EXISTS auth_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  email_hash text NOT NULL,
  event text NOT NULL CHECK (event IN (
    'login_success',
    'login_failed',
    'login_locked',
    'register',
    'logout',
    'password_reset_request',
    'password_reset_complete',
    'password_change'
  )),
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_events_email_idx ON auth_events(email_hash, created_at DESC);

-- 12. Password Reset Tokens (stored hashed)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
