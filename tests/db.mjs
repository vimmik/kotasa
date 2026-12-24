// A throwaway Postgres (PGlite, in memory) with every file in supabase/migrations applied, for tests.
// Nothing here can reach a real database.
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const root = new URL("../", import.meta.url);

// "@/lib/x" -> src/lib/x.ts, so tests can import the app's pure functions.
registerHooks({
  resolve: (spec, ctx, next) => next(spec.startsWith("@/") ? new URL(`src/${spec.slice(2)}.ts`, root).href : spec, ctx),
});

/** What Supabase provides and the migrations expect: its roles, auth.users, and pg_cron. */
const SUPABASE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users (id uuid primary key);
  create schema extensions; create schema cron;
  create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
`;

export async function freshDb() {
  const db = await PGlite.create();
  await db.exec(SUPABASE);
  const dir = new URL("supabase/migrations/", root);
  for (const f of readdirSync(fileURLToPath(dir)).sort()) {
    const sql = readFileSync(new URL(f, dir), "utf8").replace(/^create extension.*(pg_cron|pg_net).*$/gm, "");
    await db.exec(sql).catch((e) => {
      throw new Error(`${f}: ${e.message}`);
    });
  }
  return db;
}

export const DAY = (n) => new Date(Date.now() + 5.5 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

/** A new group with an owner and three members, and short helpers around the same calls the app makes. */
export async function group(db, { simplify = true } = {}) {
  const one = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0];
  const slug = `t-${Math.random().toString(36).slice(2, 10)}`;
  const profile = await one("insert into profiles (full_name) values ('Kavi') returning id");
  const org = await one("select create_org('Test', 'friends', $1, $2, 'Kavi')", [slug, profile]);
  await db.query("update org_settings set simplify_debts = $2 where org_id = $1", [org, simplify]);
  const kavi = await one("select id from members where org_id = $1", [org]);
  const add = (name) => one("insert into members (org_id, full_name, role_key) values ($1, $2, 'member') returning id", [org, name]);
  const [mahesh, pramila, vishwa] = [await add("Mahesh"), await add("Pramila"), await add("Vishwa")];

  return {
    org, kavi, mahesh, pramila, vishwa, one,
    /** `by` pays; `shares` = { memberId: amount } */
    async expense(by, shares, date = DAY(0), title = "Lunch") {
      const total = Object.values(shares).reduce((s, x) => s + x, 0);
      const id = await one(
        "insert into expenses (org_id, title, category, amount, paid_by, expense_date, created_by) values ($1, $2, 'food', $3, $4, $5, $4) returning id",
        [org, title, total, by, date],
      );
      for (const [m, a] of Object.entries(shares))
        await db.query("insert into expense_shares (org_id, expense_id, person_id, amount) values ($1, $2, $3, $4)", [org, id, m, a]);
      return id;
    },
    /** record_settlement, as saveSettlement() calls it */
    async pay(from, to, amount, { by = from, key = crypto.randomUUID(), date = DAY(0), note = null, again = false } = {}) {
      const r = await db.query("select * from record_settlement($1, $2, $3, $4, $5, $6, $7, $8, $9)", [org, from, to, amount, date, note, by, key, again]);
      return r.rows[0];
    },
    remove: (id, by, inOrg = org) => one("select delete_settlement($1, $2, $3)", [inOrg, id, by]),
    restore: (id, by) => one("select restore_settlement($1, $2, $3)", [org, id, by]),
    close: (through, by = kavi) => db.query("select close_books($1, $2, $3, null)", [org, through, by]),
    async balances() {
      const r = await db.query("select debtor, creditor, amount::float8 as amount from group_balances($1) order by 1, 2", [org]);
      return r.rows;
    },
    async ledger() {
      return (await db.query("select debtor, creditor, amount::float8 as amount, source, ref_id, label, l.entry_date::text as entry_date from ledger l where org_id = $1 order by l.entry_date desc, ref_id, debtor", [org])).rows;
    },
    async payment(id) {
      return (await db.query("select * from settlements where id = $1", [id])).rows[0];
    },
    async events(id) {
      return (await db.query("select action, actor from settlement_events where settlement_id = $1 order by created_at", [id])).rows;
    },
  };
}
