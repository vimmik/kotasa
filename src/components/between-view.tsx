import Link from "next/link";
import { ArrowRight, CaretDown, CheckCircle, ClockCounterClockwise, Path } from "@phosphor-icons/react/ssr";
import type { Bucket, Chain, Entry } from "@/lib/between";
import { fmtDay, fmtMonth } from "@/lib/time";
import { round2, rs } from "@/lib/types";
import { ActivityIcon, describeItem } from "@/components/activity";
import { Avatar, CategoryIcon, EmptyState, Money } from "@/components/bits";

/** History items shown; everything is still counted in the totals. */
const SHOWN = 300;

/**
 * "You and X": the amount to settle, how it adds up (what is directly between the two, what moved
 * here along chains of other people), what is still open, and every entry with a running balance.
 * Shared by the group page (g/[slug]/with/[id]) and the public bill (b/[token]/with/[id]).
 */
export function BetweenView({
  me,
  other,
  orgName,
  settle,
  direct,
  moves,
  entries,
  totals,
  through,
  myNet,
  names,
  icons,
  base,
  personHref,
  actions,
}: {
  me: string;
  other: { id: string; full_name: string; status?: string };
  orgName: string;
  /** + they owe me */
  settle: number;
  direct: number;
  moves: { moved: number; chains: Chain[]; rest: number };
  /** oldest first */
  entries: Entry[];
  totals: Bucket[];
  through: string | null;
  myNet: number;
  names: Map<string, string>;
  icons: Record<string, string>;
  /** group URL prefix; expense rows link to their page when set */
  base?: string;
  /** where "you and <person>" lives for someone in a chain */
  personHref: (id: string) => string;
  actions?: React.ReactNode;
}) {
  const first = other.full_name.split(" ")[0];
  const who = (id: string) => (id === me ? "You" : (names.get(id)?.split(" ")[0] ?? "Someone"));
  const say = (v: number) => (v > 0.004 ? `${first} owes you ${rs(v)}` : v < -0.004 ? `You owe ${first} ${rs(-v)}` : "Nothing either way");
  const open = entries.filter((e) => e.open > 0.004).reverse();
  const newest = [...entries].reverse();
  const shown = newest.slice(0, SHOWN);
  const months = new Map<string, Entry[]>();
  for (const e of shown) months.set(e.date.slice(0, 7), [...(months.get(e.date.slice(0, 7)) ?? []), e]);
  const counted = round2(entries.reduce((s, e) => s + e.value, 0));

  return (
    <div className="stagger mx-auto max-w-2xl space-y-5">
      <section className="card space-y-4 p-5">
        <div className="flex items-center gap-3">
          <Avatar name={other.full_name} size={44} />
          <div className="min-w-0">
            <p className="text-sm text-muted">You and</p>
            <h1 className="truncate text-xl font-semibold">
              {other.full_name}
              {other.status === "inactive" && <span className="ml-2 align-middle text-xs font-medium text-muted">left the group</span>}
            </h1>
          </div>
        </div>
        <div>
          <p className="text-sm font-medium">To settle now</p>
          <p className={`text-3xl font-semibold tracking-tight tabular-nums ${settle > 0.004 ? "text-brand" : settle < -0.004 ? "text-danger" : ""}`}>
            {Math.abs(settle) < 0.005 ? "All square" : rs(Math.abs(settle))}
          </p>
          <p className="text-sm text-muted">
            {settle > 0.004 ? `${first} pays you` : settle < -0.004 ? `You pay ${first}` : `Nothing to pay between you and ${first} right now.`}
          </p>
        </div>
        {actions}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">How it adds up</h2>
        <div className="space-y-3 text-sm">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
              <span className="text-muted">
                Directly between you two
                <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-brand">
                  <span className="group-open:hidden">See what makes it</span>
                  <span className="hidden group-open:inline">Hide</span>
                  <CaretDown size={12} className="transition-transform group-open:rotate-180" aria-hidden="true" />
                </span>
              </span>
              <span className="text-right font-medium tabular-nums">{say(direct)}</span>
            </summary>
            <div className="mt-2 rounded-xl bg-surface-2 px-3 py-2">
              {totals.length === 0 ? (
                <p className="text-xs text-muted">Nothing has been shared between you two yet.</p>
              ) : (
                <dl className="space-y-1.5 text-xs">
                  {totals.map((t) => (
                    <div key={`${t.kind}${t.sign}`} className="flex justify-between gap-3">
                      <dt className="text-muted">
                        {bucketLabel(t, first)} <span className="text-muted/70">· {t.count}</span>
                      </dt>
                      <dd>
                        <Money value={t.total} signed />
                      </dd>
                    </div>
                  ))}
                  <div className="flex justify-between gap-3 border-t border-line pt-1.5 font-semibold">
                    <dt>All time, between you two</dt>
                    <dd>
                      <Money value={counted} signed />
                    </dd>
                  </div>
                </dl>
              )}
              <p className="mt-2 text-xs text-muted">
                + is in your favour ({first} owes you), − is what you owe {first}. Payments count against what is owed.
                {open.length > 0 && " What is still open is listed below."}
              </p>
            </div>
          </details>

          {Math.abs(moves.moved) > 0.004 && (
            <details className="group" open>
              <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
                <span className="text-muted">
                  Moved here from other people
                  <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-brand">
                    <span className="group-open:hidden">See how</span>
                    <span className="hidden group-open:inline">Hide</span>
                    <CaretDown size={12} className="transition-transform group-open:rotate-180" aria-hidden="true" />
                  </span>
                </span>
                <span className="text-right font-medium tabular-nums">{say(moves.moved)}</span>
              </summary>
              <ul className="mt-2 space-y-2">
                {moves.chains.map((c, i) => (
                  <ChainCard key={i} chain={c} me={me} other={other.id} who={who} personHref={personHref} />
                ))}
                {Math.abs(moves.rest) > 0.004 && (
                  <li className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
                    <span className="font-semibold text-ink">{rs(Math.abs(moves.rest))}</span>{" "}
                    {through
                      ? `comes from the balances closed up to ${fmtDay(through)}, which are carried forward as they were.`
                      : "comes from other moves across the group."}
                  </li>
                )}
              </ul>
            </details>
          )}

          <div className="flex justify-between gap-3 border-t border-line pt-2 font-semibold">
            <span>To settle now</span>
            <span className="text-right tabular-nums">{say(settle)}</span>
          </div>
        </div>
        {(Math.abs(moves.moved) > 0.004 || through) && (
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
            {moves.chains.length > 0 &&
              `${orgName} settles with the fewest payments: when money would only pass through someone, it goes straight to the person it's for, so nobody pays twice. `}
            {through ? `Balances up to ${fmtDay(through)} were closed and are carried forward as they were. ` : ""}
            What you owe or get back across the whole group stays the same:{" "}
            {myNet > 0.004 ? `you're owed ${rs(myNet)}` : myNet < -0.004 ? `you owe ${rs(-myNet)}` : "you're all settled"} in total.
          </p>
        )}
      </section>

      {open.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted">
            {direct > 0.004 ? `Still open: ${first} owes you for these` : direct < -0.004 ? `Still open: you owe ${first} for these` : "Still open"}
          </h2>
          <div className="card py-1">
            <ul className="divide-y divide-line">
              {open.map((e) => (
                <EntryRow key={e.key} e={e} me={me} names={names} icons={icons} base={base} first={first} compact />
              ))}
            </ul>
          </div>
          <p className="px-1 text-xs text-muted">
            Payments pay off the oldest amounts first, so these are the newest. They add up to {rs(Math.abs(direct))}, what is directly
            between you two.
          </p>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-muted">Everything between you two</h2>
        {entries.length === 0 ? (
          <EmptyState icon={ClockCounterClockwise} title="Nothing yet" body={`You and ${first} haven't shared a cost or a payment in ${orgName}.`} />
        ) : (
          [...months].map(([m, list]) => {
            const net = round2(list.reduce((s, e) => s + e.value, 0));
            return (
              <div key={m} className="space-y-1.5">
                <div className="flex items-baseline justify-between px-1 pt-2 text-xs text-muted">
                  <span className="font-semibold uppercase tracking-wide">{fmtMonth(`${m}-01`)}</span>
                  <span>
                    {list.length} {list.length === 1 ? "item" : "items"} · <Money value={net} signed className="text-xs" />
                  </span>
                </div>
                <div className="card py-1">
                  <ul className="divide-y divide-line">
                    {list.map((e) => (
                      <EntryRow key={e.key} e={e} me={me} names={names} icons={icons} base={base} first={first} />
                    ))}
                  </ul>
                </div>
              </div>
            );
          })
        )}
        {entries.length > SHOWN && (
          <p className="text-center text-xs text-muted">Showing the latest {SHOWN}. Older ones are still counted in the totals above.</p>
        )}
      </section>
    </div>
  );
}

function bucketLabel(t: Bucket, first: string) {
  const mine = t.sign > 0;
  switch (t.kind) {
    case "expense":
      return mine ? `Costs you paid, ${first}'s share` : `Costs ${first} paid, your share`;
    case "meal":
      return mine ? `Meals you paid for ${first}` : `Meals ${first} paid for you`;
    case "sms":
      return mine ? `SMS fees ${first} owes you` : `SMS fees you owe ${first}`;
    case "settlement":
      return mine ? `You paid ${first}` : `${first} paid you`;
  }
}

function ChainCard({
  chain,
  me,
  other,
  who,
  personHref,
}: {
  chain: Chain;
  me: string;
  other: string;
  who: (id: string) => string;
  personHref: (id: string) => string;
}) {
  const nameOf = (id: string) =>
    id === me || id === other ? (
      <span className="font-semibold text-ink">{who(id)}</span>
    ) : (
      <Link href={personHref(id)} className="font-semibold text-brand underline decoration-dotted underline-offset-2">
        {who(id)}
      </Link>
    );
  const flow = (ids: string[]) => (
    <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-0.5">
      {ids.map((id, i) => (
        <span key={`${id}${i}`} className="inline-flex items-center gap-1">
          {i > 0 && <ArrowRight size={12} className="text-muted" aria-label="pays" />}
          {nameOf(id)}
        </span>
      ))}
    </span>
  );
  const owed = (ids: string[]) => ids.slice(0, -1).map((id, i) => `${who(id)} owed ${who(ids[i + 1]) === "You" ? "you" : who(ids[i + 1])}`);
  const sentence =
    chain.now.length === 0
      ? `${chain.before.flatMap(owed).join(", ")}. That goes round in a circle, so ${rs(chain.amount)} of it cancels out and nobody pays it.`
      : `${chain.before.flatMap(owed).join(", and ")}. Instead, ${chain.now
          .map((n) => `${who(n.from)} ${n.from === me ? "pay" : "pays"} ${n.to === me ? "you" : who(n.to)} ${rs(chain.amount)} straight`)
          .join(" and ")}.`;
  return (
    <li className="space-y-1.5 rounded-xl bg-surface-2 px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
          <Path size={14} className="text-brand" aria-hidden="true" /> {rs(chain.amount)}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
        <dt className="text-muted">Was</dt>
        <dd className="space-y-0.5">
          {chain.before.map((ids, i) => (
            <div key={i}>
              {flow(ids)}
            </div>
          ))}
        </dd>
        {chain.now.length > 0 && (
          <>
            <dt className="text-muted">Now</dt>
            <dd className="space-y-0.5">
              {chain.now.map((n, i) => (
                <div key={i}>
                  {flow([n.from, n.to])}
                </div>
              ))}
            </dd>
          </>
        )}
      </dl>
      <p className="text-muted">{sentence}</p>
    </li>
  );
}

function EntryRow({
  e,
  me,
  names,
  icons,
  base,
  first,
  compact = false,
}: {
  e: Entry;
  me: string;
  names: Map<string, string>;
  icons: Record<string, string>;
  base?: string;
  first: string;
  compact?: boolean;
}) {
  const name = (id: string) => names.get(id)?.split(" ")[0] ?? "Someone";
  const d = describeItem({ key: e.key, rows: e.rows, net: e.value }, me, name);
  const r = e.rows[0];
  const whole = Math.abs(e.value);
  const payment = e.source === "settlement";

  let status: React.ReactNode = null;
  if (whole >= 0.005) {
    if (e.open > 0.004 && payment) status = <span className="pill bg-info-soft text-info-ink">{rs(e.open)} paid ahead</span>;
    else if (e.open > 0.004)
      status = (
        <span className="pill bg-amber-soft text-amber-ink">{e.open < whole - 0.004 ? (compact ? `Part of ${rs(whole)}` : `${rs(e.open)} left`) : "Open"}</span>
      );
    else if (!payment && e.settledOn)
      status = (
        <span className="pill bg-brand-soft text-brand-strong">
          <CheckCircle size={12} weight="fill" aria-hidden="true" />
          {e.settledBy === "payment" ? "Paid" : "Evened out"} {fmtDay(e.settledOn)}
        </span>
      );
  }

  const body = (
    <div className="flex items-start gap-3 py-3">
      {r.source === "expense" ? <CategoryIcon icon={icons[r.ref_id]} /> : <ActivityIcon row={r} me={me} />}
      <div className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{d.title}</span>
        <span className="block truncate text-xs text-muted">
          {fmtDay(e.date)} · {d.sub}
        </span>
        {(status || !compact) && (
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {status}
            {!compact &&
              (Math.abs(e.after) < 0.005 ? (
                <span>Then all square</span>
              ) : e.after > 0 ? (
                <span>
                  Then {first} owed you <span className="font-semibold whitespace-nowrap text-ink tabular-nums">{rs(e.after)}</span>
                </span>
              ) : (
                <span>
                  Then you owed {first} <span className="font-semibold whitespace-nowrap text-ink tabular-nums">{rs(-e.after)}</span>
                </span>
              ))}
          </span>
        )}
      </div>
      <div className="shrink-0">
        {payment ? (
          <span className="text-sm font-semibold tabular-nums">{rs(whole)}</span>
        ) : compact && e.open > 0.004 ? (
          <Money value={Math.sign(e.value) * e.open} signed className="text-sm" />
        ) : (
          <Money value={e.value} signed className="text-sm" />
        )}
      </div>
    </div>
  );
  return (
    <li>
      {r.source === "expense" && base ? (
        <Link href={`${base}/expenses/${r.ref_id}`} className="-mx-2 block rounded-xl px-2 hover:bg-surface-2">
          {body}
        </Link>
      ) : (
        body
      )}
    </li>
  );
}
