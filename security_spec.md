# SmartPark Security Specification (Phase 0 — Payload-First TDD)

## 1. Data Invariants
1. **Identity Integrity**: Every user-owned document (`vehicles`, `favourites`, `reservations`, `notifications`) must carry `user_id == request.auth.uid` on creation and preserve `user_id` immutably on update.
2. **Privilege Escalation Prevention**: Non-admin users creating a document in `/users/{userId}` may only create their own UID with `role: "driver"` and `disabled: false`. Only verified bootstrap admins (`mohit.gla_cs26@gla.ac.in` with `email_verified: true`) or UIDs present in `/admins/{uid}` may hold or assign `attendant` privileges.
3. **Slot Existence & Blocking Gate**: A reservation in `/reservations/{reservationId}` cannot be created unless `/slots/{slot_id}` exists and `manual_occupied == false`.
4. **Atomicity Guarantee**: Every reservation creation or update must atomically write its sanitized `/slot_occupancy/{reservationId}` counterpart in the same batch (`existsAfter` / `getAfter`).
5. **Terminal State Locking**: Once a reservation reaches `cancelled`, `completed`, or `no_show`, drivers cannot modify or re-open it.
6. **PII Isolation**: Drivers may only `get` or `list` their own `/users/{uid}`, `/reservations`, `/visits`, `/vehicles`, `/favourites`, `/notifications`, and `/reservation_audit` documents. Cross-driver availability checks use `/slot_occupancy` which stores zero PII (`user_id`, `email`, `phone`, `plate_number` are absent).
7. **Append-Only Audit Trail**: `/reservation_audit` documents cannot be updated or deleted by any client.
8. **Gate Record Authority**: Only verified attendants (`isAttendant()`) can create or update `/visits` or toggle `manual_occupied` on `/slots`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Assigned Attendant Role**: Driver registers `/users/{uid}` with `role: "attendant"`. Expected: `PERMISSION_DENIED`.
2. **Role Escalation Update**: Driver updates `/users/{uid}` changing `role` from `"driver"` to `"attendant"`. Expected: `PERMISSION_DENIED`.
3. **Spoofed Reservation Owner**: Driver A creates `/reservations/RES-999` with `user_id: "driver-B-uid"`. Expected: `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Driver creates `/vehicles/veh-99` with extra ghost field `isVerified: true`. Expected: `PERMISSION_DENIED`.
5. **Orphaned Reservation Write (Missing Atomicity)**: Driver creates `/reservations/RES-998` without creating `/slot_occupancy/RES-998` in the same batch. Expected: `PERMISSION_DENIED`.
6. **Unverified Email Write**: Authenticated token with `email_verified: false` tries to create `/reservations/RES-997`. Expected: `PERMISSION_DENIED`.
7. **Email Spoofing Admin Bypass**: Token with `email: "mohit.gla_cs26@gla.ac.in"` and `email_verified: false` attempts `/ops` write on `/slots/S-A01`. Expected: `PERMISSION_DENIED`.
8. **Terminal State Re-open**: Driver updates a `cancelled` reservation back to `confirmed`. Expected: `PERMISSION_DENIED`.
9. **Driver Forging Gate Visit**: Driver attempts to create `/visits/RES-1041` to simulate check-in. Expected: `PERMISSION_DENIED`.
10. **Cross-Driver PII Read**: Driver A attempts `get` on `/users/driver-B-uid` or `list` on `/reservations` without `where('user_id', '==', uid)`. Expected: `PERMISSION_DENIED`.
11. **Oversized ID / Resource Poisoning**: Client writes to `/vehicles/${'a'.repeat(200)}` or injects a 5KB `nickname`. Expected: `PERMISSION_DENIED`.
12. **Audit Log Tampering**: User or attendant attempts `update` or `delete` on `/reservation_audit/{auditId}`. Expected: `PERMISSION_DENIED`.
