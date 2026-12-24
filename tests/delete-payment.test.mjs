// Deleting and restoring payments (supabase/migrations/20261224000000_delete_payments.sql).
// Runs the real migrations in an in-memory Postgres: npm test
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { DAY, freshDb, group } from "./db.mjs";

const { walkEntries } = await import("@/lib/between");

let db;
before(async () => {
  db = await freshDb();
});

/** What a payment paid for, as the Payments page works it out: { expense id: amount } */
const paidFor = (rows, me, payment) => {
  const entries = walkEntries(rows, me);
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const p = entries.find((e) => e.rows[0].ref_id === payment);
  return Object.fromEntries((p?.paidOff ?? []).map((x) => [byKey.get(x.key).rows[0].ref_id, x.amount]));
};
const openAmounts = (rows, me) =>
  Object.fromEntries(walkEntries(rows, me).filter((e) => e.source === "expense").map((e) => [e.rows[0].ref_id, e.open]));

for (const simplify of [true, false]) {
  const mode = simplify ? "fewest payments on" : "fewest payments off";

  test(`two identical payments: deleting one leaves the other (${mode})`, async () => {
    const g = await group(db, { simplify });
    await g.expense(g.kavi, { [g.mahesh]: 1000, [g.kavi]: 500 });
    const a = await g.pay(g.mahesh, g.kavi, 400);
    const afterOne = await g.balances();
    const b = await g.pay(g.mahesh, g.kavi, 400, { again: true });
    assert.equal(b.status, "saved");
    const other = await g.payment(a.id);

    assert.equal(await g.remove(b.id, g.mahesh), "deleted");

    assert.deepEqual(await g.payment(a.id), other);
    assert.deepEqual(await g.balances(), afterOne);
    assert.deepEqual(afterOne, [{ debtor: g.mahesh, creditor: g.kavi, amount: 600 }]);
    assert.equal((await g.ledger()).filter((r) => r.source === "settlement").length, 1);
    // Soft delete: the row is still there, marked.
    const gone = await g.payment(b.id);
    assert.ok(gone.deleted_at);
    assert.equal(gone.deleted_by, g.mahesh);
  });

  test(`delete then undo gives back the exact balances and what it paid for (${mode})`, async () => {
    const g = await group(db, { simplify });
    const lunch = await g.expense(g.kavi, { [g.mahesh]: 300, [g.pramila]: 300 }, DAY(-3));
    const cake = await g.expense(g.kavi, { [g.mahesh]: 200.5 }, DAY(-2), "Cake");
    await g.expense(g.mahesh, { [g.pramila]: 120, [g.vishwa]: 80 }, DAY(-2));
    const p = await g.pay(g.mahesh, g.kavi, 400);
    // Recorded after the payment, so its place in the replay matters.
    await g.expense(g.pramila, { [g.kavi]: 90, [g.vishwa]: 45.25 });
    await g.pay(g.vishwa, g.mahesh, 30);

    const balances = await g.balances();
    const ledger = await g.ledger();
    assert.deepEqual(paidFor(ledger.filter((r) => [r.debtor, r.creditor].includes(g.mahesh) && [r.debtor, r.creditor].includes(g.kavi)), g.mahesh, p.id), { [lunch]: 300, [cake]: 100 });

    assert.equal(await g.remove(p.id, g.kavi), "deleted"); // the receiver
    const between = (await g.ledger()).filter((r) => [r.debtor, r.creditor].includes(g.mahesh) && [r.debtor, r.creditor].includes(g.kavi));
    assert.deepEqual(openAmounts(between, g.mahesh), { [lunch]: 300, [cake]: 200.5 }, "its items are unpaid again");
    assert.notDeepEqual(await g.balances(), balances);

    assert.equal(await g.restore(p.id, g.kavi), "restored");
    assert.deepEqual(await g.balances(), balances);
    assert.deepEqual(await g.ledger(), ledger);
    assert.deepEqual(await g.events(p.id), [
      { action: "deleted", actor: g.kavi },
      { action: "restored", actor: g.kavi },
    ]);
  });
}

test("nets equal the raw ledger after a delete", async () => {
  const g = await group(db);
  await g.expense(g.kavi, { [g.mahesh]: 700, [g.pramila]: 50 });
  await g.expense(g.mahesh, { [g.pramila]: 640 });
  const p = await g.pay(g.pramila, g.kavi, 300);
  await g.pay(g.pramila, g.mahesh, 100);
  await g.remove(p.id, g.kavi);
  const net = (rows) => {
    const m = {};
    for (const r of rows) {
      m[r.debtor] = Math.round(((m[r.debtor] ?? 0) - Number(r.amount)) * 100) / 100;
      m[r.creditor] = Math.round(((m[r.creditor] ?? 0) + Number(r.amount)) * 100) / 100;
    }
    return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== 0).sort());
  };
  assert.deepEqual(net(await g.balances()), net(await g.ledger()));
});

test("who can delete: recorder, receiver and people who may record any payment; nobody else", async () => {
  const g = await group(db);
  const other = await group(db);
  const p = await g.pay(g.mahesh, g.pramila, 250, { by: g.kavi });
  const before = await g.payment(p.id);

  assert.equal(await g.remove(p.id, g.vishwa), "forbidden"); // not involved
  assert.equal(await g.remove(p.id, g.mahesh), "forbidden"); // the payer, who didn't record it
  assert.equal(await g.remove(p.id, other.kavi), "forbidden"); // an owner, of another group
  assert.equal(await g.remove(p.id, other.kavi, other.org), "not_found");
  assert.equal(await g.remove(p.id, null), "forbidden");
  await db.query("update members set status = 'inactive' where id = $1", [g.pramila]);
  assert.equal(await g.remove(p.id, g.pramila), "forbidden"); // the receiver, after leaving
  await db.query("update members set status = 'active' where id = $1", [g.pramila]);
  assert.deepEqual(await g.payment(p.id), before);
  assert.deepEqual(await g.events(p.id), []);

  assert.equal(await g.remove(p.id, g.pramila), "deleted"); // the receiver
  assert.equal(await g.restore(p.id, g.vishwa), "forbidden");
  assert.equal(await g.restore(p.id, g.kavi), "restored"); // the owner
  assert.equal(await g.remove(p.id, g.kavi), "deleted");

  const q = await g.pay(g.mahesh, g.vishwa, 90);
  assert.equal(await g.remove(q.id, g.mahesh), "deleted"); // whoever recorded it
});

test("browser keys can't read or change payments, the log, or call the functions", async () => {
  const g = await group(db);
  const p = await g.pay(g.mahesh, g.kavi, 50);
  await g.remove(p.id, g.kavi);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    try {
      assert.equal((await db.query("select * from settlements")).rows.length, 0);
      assert.equal((await db.query("update settlements set deleted_at = null returning id")).rows.length, 0);
      await assert.rejects(db.query("select * from settlement_events"), /permission denied/);
      await assert.rejects(g.restore(p.id, g.kavi), /permission denied/);
      await assert.rejects(g.remove(p.id, g.kavi), /permission denied/);
      await assert.rejects(db.query("select * from ledger"), /permission denied/);
    } finally {
      await db.exec("reset role");
    }
  }
});

test("a payment in closed books can't be deleted or restored", async () => {
  const g = await group(db);
  await g.expense(g.kavi, { [g.mahesh]: 500 }, DAY(-5));
  const p = await g.pay(g.mahesh, g.kavi, 200, { date: DAY(-4) });
  const q = await g.pay(g.mahesh, g.kavi, 70, { date: DAY(-4) });
  await g.remove(q.id, g.kavi);
  await g.close(DAY(-1));
  const balances = await g.balances();

  assert.equal(await g.remove(p.id, g.kavi), "closed");
  assert.equal(await g.restore(q.id, g.kavi), "closed");
  assert.equal((await g.payment(p.id)).deleted_at, null);
  assert.deepEqual(await g.balances(), balances);
  // The table itself refuses too, whoever asks.
  await assert.rejects(db.query("update settlements set deleted_at = now() where id = $1", [p.id]), /books are closed/);

  // After the close, on an open date, it works as usual.
  const r = await g.pay(g.mahesh, g.kavi, 100);
  assert.equal(await g.remove(r.id, g.kavi), "deleted");
  assert.deepEqual(await g.balances(), balances);
});

test("undo is blocked once the same person paid the same receiver again", async () => {
  const g = await group(db);
  await g.expense(g.kavi, { [g.mahesh]: 500, [g.pramila]: 80 });
  const wrong = await g.pay(g.mahesh, g.kavi, 500);
  await g.remove(wrong.id, g.mahesh);
  await g.pay(g.pramila, g.kavi, 80); // someone else paying doesn't matter
  const right = await g.pay(g.mahesh, g.kavi, 450);
  assert.equal(right.status, "saved");
  const balances = await g.balances();

  assert.equal(await g.restore(wrong.id, g.mahesh), "paid_again");
  assert.deepEqual(await g.balances(), balances);
  assert.equal((await g.events(wrong.id)).length, 1);

  await g.remove(right.id, g.mahesh);
  assert.equal(await g.restore(wrong.id, g.mahesh), "restored");
});

test("deleting or restoring twice changes nothing the second time", async () => {
  const g = await group(db);
  const p = await g.pay(g.mahesh, g.kavi, 60);
  assert.equal(await g.restore(p.id, g.kavi), "already");
  assert.equal(await g.remove(p.id, g.kavi), "deleted");
  const row = await g.payment(p.id);
  assert.equal(await g.remove(p.id, g.mahesh), "already");
  assert.deepEqual(await g.payment(p.id), row);
  assert.equal((await g.events(p.id)).length, 1);
});

test("a double submit saves one payment", async () => {
  const g = await group(db);
  const key = crypto.randomUUID();
  const [a, b] = await Promise.all([g.pay(g.mahesh, g.kavi, 100, { key }), g.pay(g.mahesh, g.kavi, 100, { key })]);
  assert.deepEqual([a.status, b.status].sort(), ["exists", "saved"]);
  assert.equal(a.id, b.id);
  assert.equal(await g.one("select count(*)::int from settlements where org_id = $1", [g.org]), 1);

  // The same form again after the payment was deleted doesn't bring it back or claim it was saved.
  await g.remove(a.id, g.kavi);
  assert.equal((await g.pay(g.mahesh, g.kavi, 100, { key })).status, "deleted");
  assert.deepEqual(await g.balances(), []);
});

test("a similar payment in the last 24 hours asks first, and can be added anyway", async () => {
  const g = await group(db);
  const first = await g.pay(g.mahesh, g.kavi, 100);
  assert.equal((await g.pay(g.mahesh, g.kavi, 100)).status, "duplicate");
  assert.equal((await g.pay(g.mahesh, g.kavi, 101)).status, "saved");
  assert.equal((await g.pay(g.kavi, g.mahesh, 100)).status, "saved"); // the other way round
  await db.query("update settlements set created_at = now() - interval '23 hours' where id = $1", [first.id]);
  assert.equal((await g.pay(g.mahesh, g.kavi, 100)).status, "duplicate");
  assert.equal((await g.pay(g.mahesh, g.kavi, 100, { again: true })).status, "saved");

  const h = await group(db);
  const old = await h.pay(h.mahesh, h.kavi, 100);
  await db.query("update settlements set created_at = now() - interval '25 hours' where id = $1", [old.id]);
  const next = await h.pay(h.mahesh, h.kavi, 100);
  assert.equal(next.status, "saved");
  await h.remove(next.id, h.kavi);
  assert.equal((await h.pay(h.mahesh, h.kavi, 100)).status, "saved"); // a deleted one doesn't count
});

test("merging two member rows keeps the delete log", async () => {
  const g = await group(db);
  const p = await g.pay(g.pramila, g.kavi, 40, { by: g.vishwa });
  await g.remove(p.id, g.vishwa);
  await db.query("select merge_members($1, $2, $3)", [g.org, g.vishwa, g.mahesh]);
  assert.equal((await g.payment(p.id)).deleted_by, g.mahesh);
  assert.deepEqual(await g.events(p.id), [{ action: "deleted", actor: g.mahesh }]);
});

test("/ops counts leave deleted payments out", async () => {
  const g = await group(db);
  await g.pay(g.mahesh, g.kavi, 10);
  const p = await g.pay(g.mahesh, g.kavi, 20);
  await g.remove(p.id, g.kavi);
  assert.equal(await g.one("select payments_30d from ops_group_usage(now()) where org_id = $1", [g.org]), 1);
});
