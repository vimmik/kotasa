/**
 * Does a payment wait until the person who got the money confirms it (Kavi, 2026-12-24)? Pure, so
 * the settle form and recordSettlement use the same rule.
 * - The receiver recorded it themselves ("They paid"): no, it counts at once.
 * - The receiver has the app: yes, whatever the date and whoever recorded it.
 * - The receiver has no app (a guest) or has left: someone with settle.record_any confirms for
 *   them. When such a person records it, dated today, that is the confirmation, or a group with one
 *   admin could never pay a guest. An earlier date still waits for another admin (2026-11-12).
 */
export function needsConfirming(p: {
  to: string;
  by: string;
  paidOn: string;
  today: string;
  /** the receiver can log in and is still in the group */
  toHasApp: boolean;
  /** the person recording it has settle.record_any */
  byRecordsAny: boolean;
}) {
  if (p.by === p.to) return false;
  if (p.toHasApp) return true;
  return !p.byRecordsAny || p.paidOn < p.today;
}
