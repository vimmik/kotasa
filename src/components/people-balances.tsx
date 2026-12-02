import Link from "next/link";
import { CaretRight, CheckCircle } from "@phosphor-icons/react/ssr";
import { fmtDay } from "@/lib/time";
import { Avatar, Money } from "@/components/bits";

export type PersonLine = {
  id: string;
  name: string;
  inactive: boolean;
  /** + they owe me (to settle now) */
  settle: number;
  /** last day something was shared with them, null = never */
  last: string | null;
};

/**
 * Everyone I have something with in one group: who to settle with now, then the people I'm all
 * square with (so their history stays one tap away). Each row opens "you and them".
 */
export function PeopleBalances({
  people,
  href,
  only,
}: {
  people: PersonLine[];
  href: (id: string) => string;
  /** "square": only the people you're all square with (the rest are shown elsewhere) */
  only?: "square";
}) {
  const open = only === "square" ? [] : people.filter((p) => Math.abs(p.settle) > 0.004).sort((a, b) => Math.abs(b.settle) - Math.abs(a.settle));
  const square = people
    .filter((p) => Math.abs(p.settle) <= 0.004 && p.last)
    .sort((a, b) => (b.last ?? "").localeCompare(a.last ?? ""));

  const row = (p: PersonLine) => (
    <li key={p.id}>
      <Link href={href(p.id)} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-surface-2">
        <Avatar name={p.name} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {p.name}
            {p.inactive && <span className="ml-1.5 text-xs font-medium text-muted">left</span>}
          </span>
          <span className="block truncate text-xs text-muted">
            {Math.abs(p.settle) > 0.004 ? (p.settle > 0 ? "Owes you" : "You owe") : "All square"}
            {p.last && ` · last shared ${fmtDay(p.last)}`}
          </span>
        </span>
        {Math.abs(p.settle) > 0.004 ? (
          <Money value={p.settle} signed className="text-sm" />
        ) : (
          <CheckCircle size={18} weight="fill" className="text-brand" aria-label="All square" />
        )}
        <CaretRight size={14} className="text-muted" aria-hidden="true" />
      </Link>
    </li>
  );

  return (
    <div className="space-y-5">
      {open.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted">To settle now</h2>
          <ul className="card divide-y divide-line py-1">{open.map(row)}</ul>
        </section>
      )}
      {square.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted">All square: history is still here</h2>
          <ul className="card divide-y divide-line py-1">{square.map(row)}</ul>
        </section>
      )}
      {!only && open.length === 0 && square.length === 0 && <p className="card text-sm text-muted">Nothing shared with anyone yet.</p>}
    </div>
  );
}

/** Rows for PeopleBalances from a group's balances and who I've shared with. */
export function personLines(
  me: string,
  people: { id: string; full_name: string; status: string }[],
  owes: { personId: string; amount: number }[],
  owed: { personId: string; amount: number }[],
  shared: Map<string, { last: string }>,
): PersonLine[] {
  return people
    .filter((p) => p.id !== me)
    .map((p) => ({
      id: p.id,
      name: p.full_name,
      inactive: p.status === "inactive",
      settle: (owed.find((o) => o.personId === p.id)?.amount ?? 0) - (owes.find((o) => o.personId === p.id)?.amount ?? 0),
      last: shared.get(p.id)?.last ?? null,
    }));
}
