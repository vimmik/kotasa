import Link from "next/link";
import type { Metadata } from "next";
import { ArrowDownLeft, ArrowUpRight, CaretDown, Clock, HandCoins, X } from "@phosphor-icons/react/ssr";
import { requireMember } from "@/lib/auth";
import { listMembers } from "@/lib/ledger";
import { expenseIconMap } from "@/lib/org-config";
import { getMyPayments, type MyPayment } from "@/lib/payments";
import { fmtDay, fmtMonth } from "@/lib/time";
import { round2, rs } from "@/lib/types";
import { ActivityIcon, describeItem } from "@/components/activity";
import { CategoryIcon, EmptyState, PageHeader } from "@/components/bits";
import { Segmented } from "@/components/insight-bits";

export const metadata: Metadata = { title: "Payments" };

/** Payments shown; the totals count all of them. */
const SHOWN = 200;

/**
 * Every payment you made or got in this group, all time, and what each one paid for
 * (Home › Payments). ?show=paid|got, ?with=<member id> for one person.
 */
export default async function PaymentsPage(props: PageProps<"/g/[slug]/payments">) {
  const { slug } = await props.params;
  const sp = await props.searchParams;
  const { org, member: me, base } = await requireMember(slug);
  const [people, { payments: all, waiting }] = await Promise.all([
    listMembers(org.id, { includeInactive: true }),
    getMyPayments(org.id, me.id),
  ]);
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const first = (id: string) => names.get(id)?.split(" ")[0] ?? "Someone";

  const show = sp.show === "paid" || sp.show === "got" ? sp.show : "all";
  const withId = typeof sp.with === "string" && names.has(sp.with) && sp.with !== me.id ? sp.with : null;
  const forPerson = withId ? all.filter((p) => p.with === withId) : all;
  const list = forPerson.filter((p) => show === "all" || (show === "paid") === p.paid);
  const shown = list.slice(0, SHOWN);

  const paid = forPerson.filter((p) => p.paid);
  const got = forPerson.filter((p) => !p.paid);
  const sum = (l: MyPayment[]) => round2(l.reduce((s, p) => s + p.amount, 0));

  const months = new Map<string, MyPayment[]>();
  for (const p of shown) months.set(p.date.slice(0, 7), [...(months.get(p.date.slice(0, 7)) ?? []), p]);

  const expenseIds = [...new Set(shown.flatMap((p) => p.covered.map((c) => c.entry.rows[0])).filter((r) => r.source === "expense").map((r) => r.ref_id))];
  const icons = await expenseIconMap(org.id, expenseIds);

  const href = (q: { show?: string; with?: string | null }) => {
    const s = new URLSearchParams();
    const sh = q.show ?? show;
    const w = q.with === undefined ? withId : q.with;
    if (sh !== "all") s.set("show", sh);
    if (w) s.set("with", w);
    const qs = s.toString();
    return `${base}/payments${qs ? `?${qs}` : ""}`;
  };
  const myWaiting = waiting.filter((c) => !withId || c.from_person === withId || c.to_person === withId);

  return (
    <div className="stagger mx-auto max-w-2xl space-y-5">
      <PageHeader title="Payments" sub={`Money you paid and got in ${org.name}, and what each payment was for`} />

      <section className="grid grid-cols-2 gap-3">
        <Link href={href({ show: show === "paid" ? "all" : "paid" })} className="card-link space-y-0.5 p-4" aria-current={show === "paid" ? "true" : undefined}>
          <span className="flex items-center gap-1.5 text-sm text-muted">
            <ArrowUpRight size={14} aria-hidden="true" /> You paid
          </span>
          <span className="block text-xl font-semibold tabular-nums">{rs(sum(paid))}</span>
          <span className="block text-xs text-muted">
            {paid.length} {paid.length === 1 ? "payment" : "payments"}
          </span>
        </Link>
        <Link href={href({ show: show === "got" ? "all" : "got" })} className="card-link space-y-0.5 p-4" aria-current={show === "got" ? "true" : undefined}>
          <span className="flex items-center gap-1.5 text-sm text-muted">
            <ArrowDownLeft size={14} aria-hidden="true" /> You got
          </span>
          <span className="block text-xl font-semibold tabular-nums">{rs(sum(got))}</span>
          <span className="block text-xs text-muted">
            {got.length} {got.length === 1 ? "payment" : "payments"}
          </span>
        </Link>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Which payments"
          options={[
            { href: href({ show: "all" }), label: "All", on: show === "all" },
            { href: href({ show: "paid" }), label: "You paid", on: show === "paid" },
            { href: href({ show: "got" }), label: "You got", on: show === "got" },
          ]}
        />
        {withId && (
          <Link href={href({ with: null })} className="pill inline-flex items-center gap-1" aria-label={`Show everyone, not just ${names.get(withId)}`}>
            With {first(withId)} <X size={12} aria-hidden="true" />
          </Link>
        )}
      </div>

      {myWaiting.length > 0 && (
        <section className="card space-y-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Clock size={16} className="text-amber-ink" aria-hidden="true" /> Waiting to be confirmed
          </h2>
          <ul className="divide-y divide-line text-sm">
            {myWaiting.map((c) => {
              const iPaid = c.from_person === me.id;
              const other = iPaid ? c.to_person : c.from_person;
              return (
                <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{iPaid ? `You paid ${first(other)}` : `${first(other)} paid you`}</div>
                    <div className="truncate text-xs text-muted">
                      Paid {fmtDay(c.paid_on)} · {iPaid ? `${first(other)} hasn't confirmed it yet` : "confirm it on Home"}
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums">{rs(c.amount)}</span>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted">These don&apos;t change any balance until the person who got the money says they got it.</p>
        </section>
      )}

      {list.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title={withId ? `No payments with ${first(withId)} yet` : "No payments yet"}
          body="When you pay someone back, or someone pays you, record it on Settle. It shows up here with what it paid for."
          action={<Link href={`${base}/settle`} className="btn-primary">Record a payment</Link>}
        />
      ) : (
        [...months].map(([m, ps]) => (
          <section key={m} className="space-y-1.5">
            <div className="flex items-baseline justify-between px-1 pt-1 text-xs text-muted">
              <h2 className="font-semibold uppercase tracking-wide">{fmtMonth(`${m}-01`)}</h2>
              <span className="tabular-nums">
                {ps.some((p) => p.paid) && <>paid {rs(sum(ps.filter((p) => p.paid)))}</>}
                {ps.some((p) => p.paid) && ps.some((p) => !p.paid) && " · "}
                {ps.some((p) => !p.paid) && <>got {rs(sum(ps.filter((p) => !p.paid)))}</>}
              </span>
            </div>
            <ul className="space-y-2">
              {ps.map((p) => (
                <PaymentCard key={p.id} p={p} me={me.id} names={names} icons={icons} base={base} withHref={href({ with: p.with })} />
              ))}
            </ul>
          </section>
        ))
      )}
      {list.length > SHOWN && <p className="text-center text-xs text-muted">Showing the latest {SHOWN}. The totals above count them all.</p>}

      <p className="text-center text-sm text-muted">
        Want every expense and payment together?{" "}
        <Link href={`${base}/activity`} className="font-semibold text-brand">
          See your activity
        </Link>
      </p>
    </div>
  );
}

function PaymentCard({
  p,
  me,
  names,
  icons,
  base,
  withHref,
}: {
  p: MyPayment;
  me: string;
  names: Map<string, string>;
  icons: Record<string, string>;
  base: string;
  withHref: string;
}) {
  const name = (id: string) => names.get(id)?.split(" ")[0] ?? "Someone";
  const other = name(p.with);
  const coveredTotal = round2(p.covered.reduce((s, c) => s + c.amount, 0));
  // Evened out by a payment back the other way (a refund), not by anything bought.
  const returned = round2(p.amount - coveredTotal - p.unused);
  const earlier = p.covered.filter((c) => !c.later);
  const later = p.covered.filter((c) => c.later);
  const recordedBy = !p.recordedBy ? null : p.recordedBy === me ? "you" : name(p.recordedBy);
  const Arrow = p.paid ? ArrowUpRight : ArrowDownLeft;

  return (
    <li className="card p-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-strong">
            <Arrow size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{p.paid ? `You paid ${other}` : `${other} paid you`}</div>
            <div className="truncate text-xs text-muted">
              {fmtDay(p.date)}
              {p.note && <> · {p.note}</>}
            </div>
            <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-brand">
              <span className="group-open:hidden">
                {p.covered.length ? `What it paid for · ${p.covered.length} ${p.covered.length === 1 ? "item" : "items"}` : "Details"}
              </span>
              <span className="hidden group-open:inline">Hide</span>
              <CaretDown size={12} className="transition-transform group-open:rotate-180" aria-hidden="true" />
            </span>
          </div>
          <span className="shrink-0 font-semibold tabular-nums">{rs(p.amount)}</span>
        </summary>

        <div className="space-y-3 border-t border-line px-4 pt-3 pb-4 text-sm">
          {earlier.length > 0 && (
            <CoveredList title={p.paid ? `Paid off what you owed ${other}` : `Paid off what ${other} owed you`} items={earlier} me={me} name={name} icons={icons} base={base} />
          )}
          {later.length > 0 && (
            <CoveredList
              title={earlier.length ? "Then, paid in advance for" : "Paid in advance for"}
              items={later}
              me={me}
              name={name}
              icons={icons}
              base={base}
            />
          )}
          {returned > 0.004 && (
            <p className="text-xs text-muted">
              {rs(returned)} of it was evened out by a payment back {p.paid ? `from ${other}` : `to ${other}`}.
            </p>
          )}
          {p.unused > 0.004 && (
            <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
              {p.covered.length ? `The other ${rs(p.unused)}` : `This ${rs(p.unused)}`} isn&apos;t for anything directly between{" "}
              {p.paid ? `you and ${other}` : `${other} and you`}. With &quot;fewest payments&quot; it may have settled a debt that was passed
              along through other people, or it counts toward the next costs between you two.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>{recordedBy && `Recorded by ${recordedBy}`}</span>
            <span className="flex gap-3">
              <Link href={withHref} className="font-semibold text-brand">
                Payments with {other}
              </Link>
              <Link href={`${base}/with/${p.with}`} className="font-semibold text-brand">
                You and {other}
              </Link>
            </span>
          </div>
        </div>
      </details>
    </li>
  );
}

function CoveredList({
  title,
  items,
  me,
  name,
  icons,
  base,
}: {
  title: string;
  items: MyPayment["covered"];
  me: string;
  name: (id: string) => string;
  icons: Record<string, string>;
  base: string;
}) {
  return (
    <div className="space-y-1">
      <h3 className="text-xs font-semibold text-muted">{title}</h3>
      <ul className="divide-y divide-line">
        {items.map(({ entry: e, amount }) => {
          const r = e.rows[0];
          const d = describeItem({ key: e.key, rows: e.rows, net: e.value }, me, name);
          const whole = Math.abs(e.value);
          const part = amount < whole - 0.004;
          const body = (
            <div className="flex items-center gap-3 py-2">
              {r.source === "expense" ? <CategoryIcon icon={icons[r.ref_id]} /> : <ActivityIcon row={r} me={me} />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{d.title}</div>
                <div className="truncate text-xs text-muted">
                  {fmtDay(e.date)} · {d.sub}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-semibold tabular-nums">{rs(amount)}</div>
                {part && <div className="text-xs text-muted tabular-nums">of {rs(whole)}</div>}
              </div>
            </div>
          );
          return (
            <li key={e.key}>
              {r.source === "expense" ? (
                <Link href={`${base}/expenses/${r.ref_id}`} className="-mx-2 block rounded-xl px-2 hover:bg-surface-2">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
