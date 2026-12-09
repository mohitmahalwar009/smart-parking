-- Supabase-ready Row Level Security (RLS) companion policies
-- Apply after 001_schema.sql and 002_functions.sql when targeting Supabase Auth (auth.users).

CREATE OR REPLACE FUNCTION public.is_attendant()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'attendant'
      AND is_disabled = false
  );
$$;

ALTER TABLE zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservation_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;

-- Public read-only access to lot geometry (no PII)
CREATE POLICY zones_read_all ON zones FOR SELECT USING (true);
CREATE POLICY slots_read_all ON slots FOR SELECT USING (true);
CREATE POLICY slots_attendant_update ON slots FOR UPDATE USING (public.is_attendant());

-- Profiles: own profile read/update (role cannot be escalated by client); attendants read driver metadata
CREATE POLICY profiles_read_own_or_staff ON profiles
  FOR SELECT USING (id = auth.uid() OR public.is_attendant());
CREATE POLICY profiles_update_own ON profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND role = (SELECT role FROM profiles WHERE id = auth.uid()));

-- Vehicles: owner CRUD only
CREATE POLICY vehicles_own_all ON vehicles
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Favourites: owner CRUD only
CREATE POLICY favourites_own_all ON favourites
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Reservations: drivers access own rows; attendants can read all rows
CREATE POLICY reservations_select ON reservations
  FOR SELECT USING (user_id = auth.uid() OR public.is_attendant());
CREATE POLICY reservations_insert_own ON reservations
  FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY reservations_update_own ON reservations
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Visits: attendants read/write; drivers read visits for their own reservations only
CREATE POLICY visits_select ON visits
  FOR SELECT USING (
    public.is_attendant()
    OR EXISTS (SELECT 1 FROM reservations r WHERE r.id = visits.reservation_id AND r.user_id = auth.uid())
  );
CREATE POLICY visits_attendant_write ON visits
  FOR ALL USING (public.is_attendant()) WITH CHECK (public.is_attendant());

-- Notifications: owner read/mark read
CREATE POLICY notifications_own_select ON notifications FOR SELECT USING (user_id = auth.uid());
CREATE POLICY notifications_own_update ON notifications FOR UPDATE USING (user_id = auth.uid());

-- Audit: append-only read for own reservations or attendants; no direct client update/delete
CREATE POLICY audit_read ON reservation_audit
  FOR SELECT USING (
    public.is_attendant()
    OR EXISTS (SELECT 1 FROM reservations r WHERE r.id = reservation_audit.reservation_id AND r.user_id = auth.uid())
  );
