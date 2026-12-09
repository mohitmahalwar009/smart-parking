# SmartPark — Campus Parking Management System

SmartPark is a full-stack interactive 3D campus parking reservation and gate-operations system built with React, TypeScript, Three.js, Tailwind CSS, and Express.

---

## 1. Quick Start & Demo Credentials

```bash
npm install
npm run dev
```

The server listens on port `3000` (Express backend + Vite middleware in development; static `dist/` + Express API in production via `npm run build && npm start`).

### Backend Storage Modes (`DEMO_MODE` vs PostgreSQL)
- **PostgreSQL Mode (Primary):** Configure `DATABASE_URL` or `PGHOST`/`PGPORT`/`PGDATABASE`/`PGUSER`/`PGPASSWORD` with `DEMO_MODE=false`. On startup, `PostgresRepository` applies the idempotent migrations in `/db/migrations/` and seeds initial campus zones, bays, vehicles, and accounts if empty. Check active mode via `GET /api/health` (`{ ok: true, mode: "postgres" | "demo" }`).
- **Demo Fallback Mode:** When `DEMO_MODE=true` (or no PostgreSQL connection variables are configured), `DemoRepository` uses the local JSON store (`server/store.ts`) with the exact same `ParkingRepository` contract.

### Versioned SQL Migrations & Database Rules
- `/db/migrations/001_schema.sql` — Enables `btree_gist` and `pgcrypto`; creates `settings`, `zones`, `slots` (`is_blocked`, `blocked_reason`, unique `(zone_id, label)`), `profiles`, `vehicles`, `favourites` (`favourites_target_xor` + partial unique indexes), `reservations` (GIST exclusion constraint `reservations_no_overlap` on `(slot_id, tstzrange(start_at, end_at, '[)')) WHERE (status = 'confirmed')`), `visits` (`reservation_id` primary key blocking duplicate entries), `notifications` (`dedupe_key` unique), `reservation_audit`, `auth_events`, and `password_reset_tokens`.
- `/db/migrations/002_functions.sql` — Database triggers (`enforce_max_three_vehicles`, `prevent_audit_mutation`), read-time `derive_reservation_status()` + `reservations_with_status` view, and `sweep_reservations()` transitioning expired grace windows to `no_show` and completed visits with audit & notification rows.
- `/db/migrations/003_seed.sql` — Idempotent operational settings (`no_show_grace_minutes = 30`, reminder defaults).
- `/supabase/migrations/20261209000001_smartpark_rls.sql` — Companion Supabase RLS policies (`is_attendant()`, owner isolation, append-only `reservation_audit`).

### Seeded Accounts
| Role | Email | Password |
| :--- | :--- | :--- |
| Driver 1 | `driver1@smartpark.demo` | `Driver@123` |
| Driver 2 | `driver2@smartpark.demo` | `Driver@123` |
| Attendant | `attendant@smartpark.demo` | `Staff@123` |

*Note: Accounts use per-user `crypto.scryptSync` salted password hashes, `auth_events` login-attempt rate limiting (5 failures -> temporary lockout), and HMAC-SHA256 signed `HttpOnly` session cookies (`SameSite=None; Partitioned` over HTTPS, `SameSite=Lax` on local HTTP) with DB-verified `profiles.role`.*

---

## 2. How Zones & Slots Are Stored and Mapped in 3D

- **Data Model (`src/shared/parking.ts`, `server/repository.ts`, `server/pgRepository.ts`)**:
  - `zones`: 4 campus parking zones (`Zone A` North Gate General, `Zone B` Innovation & Tech EV Hub, `Zone C` Library & South Accessible, `Zone D` Main Entry & Two-Wheeler Deck) with `center_x`, `center_z`, and theme accent colors.
  - `slots`: 46 total bays distributed across `car`, `ev`, `bike`, and `accessible` slot types. Each slot stores world coordinates (`x`, `z`, `rotation`) plus `is_blocked` / `blocked_reason` (exposed as `manual_occupied`).
  - `DESTINATION_BUILDINGS`: 4 campus destination landmarks (`Main Auditorium`, `Engineering Block`, `Central Library`, `Admin Plaza`) used for distance scoring and 3D walking route traces.
- **3D Rendering (`src/three/ParkingSceneCanvas.tsx` & `src/three/proceduralAssets.ts`)**:
  - Built directly with Three.js (`OrbitControls`, `RoomEnvironment` PMREM lighting, instanced/grouped procedural vehicles, animated gate barriers, and dynamic daylight/Midnight Navy lighting).
  - Supports zoom-to-cursor, damped camera presets (`Isometric`, `Top`, `Street`, `Reset`), keyboard camera controls (`1`, `2`, `3`, `R`, arrow keys), mini-map click-to-pan, and automatic WebGL software/unavailable 2D fallback.

---

## 3. Permissions, Role Separation & Sanitization

- **Role Guards (`ProtectedRoute` + Express `requireRole`)**:
  - Unauthenticated requests to `/app/*` or `/ops/*` redirect to `/login?next=...`.
  - Drivers opening `/ops/*` land on `/403`; Attendants opening `/app/*` redirect to `/ops`.
  - Every `/api/ops/*` backend route enforces `req.user.role === 'attendant'` and returns `HTTP 403` for drivers.
- **Map Data Sanitization (`/api/map`)**:
  - Public (`/explore`) and Driver (`/app`) map responses strip other drivers' license plates, names, vehicle IDs, and reservation IDs (`reservation_summary: null` for slots not owned by the requesting driver).
  - Only authenticated attendants receive full plate/driver/reservation metadata for operational handling.

---

## 4. Conflict Prevention Logic

SmartPark checks slot availability using **half-open intervals `[start_at, end_at)`** enforced both in PostgreSQL (`EXCLUDE USING gist (slot_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&) WHERE (status = 'confirmed')`) and in `intervalsOverlap()` (`src/shared/parking.ts`):

```ts
startA < endB && endA > startB
```

- Only stored `'confirmed'` reservations (derived `'upcoming'` or `'active'`) participate in conflict checks; `'cancelled'`, `'completed'`, and `'no_show'` bookings never block future reservations.
- Back-to-back windows such as `10:00–12:00` and `12:00–14:00` do **not** overlap (`10:00 < 14:00 && 12:00 > 12:00` is `false`) and are permitted cleanly.
- **Extend / Modify Self-Exclusion**: Updating or extending an existing reservation excludes `excludeReservationId` in demo mode and updates the row in-place in PostgreSQL so a booking never conflicts with itself.
- **Vehicle Compatibility**: Motorbikes require `bike` bays; EVs prioritize `ev` bays (and can use `car` bays if needed); standard 4-wheelers cannot book `bike` bays; `accessible` bays are flagged clearly.

---

## 5. Reservation Lifecycle

PostgreSQL stores `reservations.status` as `'confirmed' | 'cancelled' | 'completed' | 'no_show'`, while `derive_reservation_status()` / `reservations_with_status` and `deriveReservationStatus()` expose the live read-time status:

| Derived Status | Stored Status | Meaning |
| :--- | :--- | :--- |
| `upcoming` | `confirmed` | Confirmed reservation before start / attendant entry. |
| `active` | `confirmed` | Within scheduled window or has an open visit (`visits.entered_at` set, `exited_at` null). |
| `completed` | `completed` | Attendant recorded manual exit (`visits.exited_at` set). |
| `cancelled` | `cancelled` | Cancelled by driver before entry; releases slot immediately. |
| `no_show` | `no_show` | Grace period (`settings.no_show_grace_minutes`, default 30 min) elapsed without entry; swept by `sweep_reservations()`. |

`overstay` is computed as a flag (`now > end_at` while `active` and still inside, or `exited_at > end_at`) rather than overwriting lifecycle status.

---

## 6. Smart Suggestions Scoring Weights

Defined transparently in `SUGGESTION_WEIGHTS` (`src/shared/parking.ts`) and shown in the UI (`computeSmartSuggestions()`):

- **Proximity to Destination Building**: up to **+45 pts**
- **Exact Vehicle / Slot Type Compatibility**: **+25 pts** (plus **+12 pts** EV-to-EV bonus)
- **Saved Favourite Bay or Zone**: **+18 pts** (bay) / **+10 pts** (zone)
- **Zone Balance Bonus**: up to **+10 pts** toward less congested zones
- **Fallback Penalty**: **-12 pts** when an EV uses a non-EV standard car bay

---

## 7. In-App Reminders Scope

- Reminders (`starts_soon`, `ends_soon`, `entry`, `exit`, `overstay`) are computed and stored **strictly in-app** in `notifications` and displayed in the Notification Bell & `/app/notifications`.
- Lead times default to 30 min / 15 min before start and 15 min before end (configurable in Driver Settings).
- **No SMS, email, or external push notifications are sent.**

---

## 8. History & Shift Summary Derivation

- **Driver History**: Derived from the driver's own `reservations` joined with `visits`, `slots`, `zones`, and `audit` logs.
- **Attendant Visit History & Shift Summary**: Computed directly from `reservations`, `visits`, and attendant `audit` records (planned duration vs actual duration, overstay flags, entries recorded, exits recorded, and CSV export).

---

## 9. AI Assistant Mode (Real vs Mock)

- Handled server-side via `POST /api/assistant` (API keys never touch the browser).
- When `GEMINI_API_KEY` is configured in the server environment, SmartPark calls `@google/genai` (`gemini-2.5-flash` / configured model) with live sanitized lot counts and explicitly identifies itself as **Gemini API Mode**.
- When `GEMINI_API_KEY` is absent, `/api/assistant` responds deterministically using live database stats and explicitly labels every response as **Mock Mode (Demo Fallback)**.

---

## 10. No-Sensors & No-Tracking Statement

SmartPark does **not** connect to ground sensors, CCTV cameras, ANPR license plate readers, GPS beacons, or automated boom barriers.
- All parking occupancy changes come strictly from confirmed reservations, seeded demo data, or manual attendant entry/exit actions.
- **Find My Car** uses the driver's active reservation and attendant entry record to locate their bay on the 3D map—not GPS tracking.
- Native browser mouse pointers are never hidden (`WaterRippleCursor` preserves the system cursor, disables itself on touch / `prefers-reduced-motion`, and is off by default in the Attendant Console).
