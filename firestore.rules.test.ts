import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Phase 0 Security Specification Verification Harness
 * Validates that all Dirty Dozen security gates and Eight Pillars primitives
 * are present in firestore.rules and synchronized with firebase-blueprint.json.
 */
export function verifyRulesAgainstSpec() {
  const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const blueprint = JSON.parse(readFileSync(resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8'));

  const assertions: Array<{ name: string; pass: boolean }> = [
    { name: 'Global deny catch-all present', pass: rules.includes('allow read, write: if false;') },
    { name: 'isValidId regex guard present', pass: rules.includes("matches('^[a-zA-Z0-9_\\\\-]+$')") },
    { name: 'Email verification mandatory', pass: rules.includes('request.auth.token.email_verified == true') },
    { name: 'Self-assigned attendant role blocked for non-admin', pass: rules.includes("(incoming().role == 'driver' || isAdmin())") },
    { name: 'Atomic reservation <-> slot_occupancy create enforced', pass: rules.includes('existsAfter(/databases/$(database)/documents/slot_occupancy/$(reservationId))') },
    { name: 'Terminal state lock on reservations enforced', pass: rules.includes("existing().status == 'confirmed'") },
    { name: 'Visits strictly restricted to attendants', pass: rules.includes('allow create: if isAttendant()') },
    { name: 'Audit log append-only', pass: rules.includes('allow update, delete: if false;') },
    { name: 'All blueprint collections matched in rules', pass: Object.keys(blueprint.firestore).every((path) => {
      const col = path.split('/')[1];
      return rules.includes(`match /${col}/`);
    }) },
  ];

  const failures = assertions.filter((a) => !a.pass);
  if (failures.length > 0) {
    throw new Error(`Security rules failed assertions: ${failures.map((f) => f.name).join(', ')}`);
  }
  return assertions;
}
