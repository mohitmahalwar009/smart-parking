-- 003_seed.sql — Default operational settings (idempotent)
-- Full rich demo dataset (4 zones, 46 bays, demo users, vehicles, active/upcoming/history)
-- is seeded cleanly by server/pgSeed.ts via scrypt hashes with consistent relative timestamps.

INSERT INTO settings (key, value)
VALUES
  ('no_show_grace_minutes', '30'::jsonb),
  ('entry_early_window_minutes', '30'::jsonb),
  ('entry_late_window_minutes', '60'::jsonb),
  ('login_max_failures', '5'::jsonb),
  ('login_cooldown_seconds', '30'::jsonb)
ON CONFLICT (key) DO NOTHING;
