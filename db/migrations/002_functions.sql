-- 002_functions.sql — Triggers, Read-Time Status Derivation View, and sweep_reservations()

-- 1. Enforce max 3 vehicles per driver in the database
CREATE OR REPLACE FUNCTION enforce_max_three_vehicles()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM vehicles
  WHERE user_id = NEW.user_id;

  IF v_count >= 3 THEN
    RAISE EXCEPTION 'You can save up to 3 vehicles.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vehicles_max_three ON vehicles;
CREATE TRIGGER trg_vehicles_max_three
  BEFORE INSERT ON vehicles
  FOR EACH ROW
  EXECUTE FUNCTION enforce_max_three_vehicles();

-- 2. Enforce append-only reservation_audit (prevent UPDATE or DELETE)
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'reservation_audit is append-only; % is not permitted.', TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_no_update ON reservation_audit;
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE OR DELETE ON reservation_audit
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_mutation();

-- 3. Read-time derived reservation status (matches frontend/shared deriveReservationStatus)
CREATE OR REPLACE FUNCTION derive_reservation_status(
  p_status text,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_entered_at timestamptz,
  p_exited_at timestamptz,
  p_now timestamptz DEFAULT now(),
  p_grace_minutes integer DEFAULT 30
)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN p_status = 'cancelled' THEN 'cancelled'
    WHEN p_status = 'completed' OR p_exited_at IS NOT NULL THEN 'completed'
    WHEN p_status = 'no_show' THEN 'no_show'
    WHEN p_entered_at IS NOT NULL AND p_exited_at IS NULL THEN 'active'
    WHEN p_now >= p_end_at THEN 'no_show'
    WHEN p_now >= p_start_at THEN
      CASE
        WHEN p_now >= (p_start_at + make_interval(mins => GREATEST(1, p_grace_minutes)))
          THEN 'no_show'
        ELSE 'active'
      END
    ELSE 'upcoming'
  END;
$$;

-- 4. SQL view exposing derived_status alongside stored status
CREATE OR REPLACE VIEW reservations_with_status AS
SELECT
  r.*,
  v.entered_at,
  v.exited_at,
  derive_reservation_status(
    r.status,
    r.start_at,
    r.end_at,
    v.entered_at,
    v.exited_at,
    now(),
    COALESCE((SELECT (value)::integer FROM settings WHERE key = 'no_show_grace_minutes'), 30)
  ) AS derived_status
FROM reservations r
LEFT JOIN visits v ON v.reservation_id = r.id;

-- 5. Sweeper function: updates confirmed -> no_show / completed and logs audit rows
CREATE OR REPLACE FUNCTION sweep_reservations(p_now timestamptz DEFAULT now())
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_grace_minutes integer := 30;
  v_updated integer := 0;
  rec record;
BEGIN
  SELECT COALESCE((value)::integer, 30)
  INTO v_grace_minutes
  FROM settings
  WHERE key = 'no_show_grace_minutes';

  -- Mark confirmed bookings whose visit has exited as completed
  FOR rec IN
    SELECT r.id, r.status, r.slot_id, r.user_id
    FROM reservations r
    JOIN visits v ON v.reservation_id = r.id
    WHERE r.status = 'confirmed'
      AND v.exited_at IS NOT NULL
  LOOP
    UPDATE reservations
    SET status = 'completed', updated_at = p_now
    WHERE id = rec.id AND status = 'confirmed';

    INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values, created_at)
    VALUES (
      rec.id,
      NULL,
      'system',
      'status_completed',
      jsonb_build_object('status', rec.status),
      jsonb_build_object('status', 'completed'),
      p_now
    );
    v_updated := v_updated + 1;
  END LOOP;

  -- Mark confirmed bookings without any entry past end_at or past grace period as no_show
  FOR rec IN
    SELECT r.id, r.status, r.slot_id, r.user_id, s.label AS slot_label
    FROM reservations r
    JOIN slots s ON s.id = r.slot_id
    LEFT JOIN visits v ON v.reservation_id = r.id
    WHERE r.status = 'confirmed'
      AND v.reservation_id IS NULL
      AND (
        p_now >= r.end_at
        OR p_now >= (r.start_at + make_interval(mins => GREATEST(1, v_grace_minutes)))
      )
  LOOP
    UPDATE reservations
    SET status = 'no_show', updated_at = p_now
    WHERE id = rec.id AND status = 'confirmed';

    INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values, created_at)
    VALUES (
      rec.id,
      NULL,
      'system',
      'status_no_show',
      jsonb_build_object('status', rec.status),
      jsonb_build_object('status', 'no_show'),
      p_now
    );

    IF rec.user_id IS NOT NULL THEN
      INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key, created_at)
      VALUES (
        rec.user_id,
        'no_show',
        'Missed booking on ' || rec.slot_label,
        'Grace period expired without recorded entry; bay ' || rec.slot_label || ' was released.',
        rec.id,
        rec.slot_id,
        'noshow-' || rec.id::text,
        p_now
      )
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;

    v_updated := v_updated + 1;
  END LOOP;

  RETURN v_updated;
END;
$$;
