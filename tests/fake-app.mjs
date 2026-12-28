// Runs the app's own server code (src/lib/*.ts) against the throwaway Postgres in db.mjs: Supabase's
// client is replaced by a small one over PGlite, and SMS and notifications are only written down.
import { registerHooks } from "node:module";

const js = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS = {
  "server-only": "",
  "@/lib/supabase/server": "export const createAdminClient = () => globalThis.fake.client;",
  "web-push": "export default { sendNotification: (s, body) => globalThis.fake.push(s, JSON.parse(body)) };",
};
registerHooks({
  resolve: (spec, ctx, next) => (spec in STUBS ? { url: js(STUBS[spec]), shortCircuit: true } : next(spec, ctx)),
});

const lit = (v) =>
  v === null || v === undefined ? "null" : typeof v === "number" || typeof v === "boolean" ? String(v) : `'${String(v).replaceAll("'", "''")}'`;

/** Just enough of supabase-js for the code under test. */
class Query {
  constructor(db, table) {
    Object.assign(this, { db, table, op: "select", cols: "*", where: [], tail: "", one: null, opts: {} });
  }
  select(cols = "*", opts = {}) {
    // Embeds and aliases: "sms_campaigns!inner(name)" is a join on campaign_id, "name:full_name" an alias.
    if (/!inner/.test(cols)) this.join = " join sms_campaigns on sms_campaigns.id = campaign_id";
    this.cols = cols
      .replace(/,?\s*\w+!inner\(\w+\)/g, "")
      .split(/,(?![^(]*\))/)
      .map((c) => c.trim())
      .map((c) => /^expense_shares\(/.test(c) ? "(select json_agg(s) from expense_shares s where s.expense_id = expenses.id) as expense_shares" : c)
      .map((c) => (this.join ? `${this.table}.${c}` : c.replace(/^(\w+):(\w+)$/, "$2 as $1")))
      .join(", ");
    this.opts = opts;
    this.returning = true;
    return this;
  }
  set(op, rows, opts = {}) {
    return Object.assign(this, { op, rows, conflict: opts });
  }
  insert(rows) { return this.set("insert", [rows].flat()); }
  upsert(rows, o) { return this.set("upsert", [rows].flat(), o); }
  update(v) { return this.set("update", v); }
  delete() { return this.set("delete"); }
  col(c) { return this.join && !c.includes(".") ? `${this.table}.${c}` : c; }
  cmp(c, o, v) { this.where.push(`${this.col(c)} ${o} ${v}`); return this; }
  eq(c, v) { return this.cmp(c, "=", lit(v)); }
  neq(c, v) { return this.cmp(c, "<>", lit(v)); }
  gte(c, v) { return this.cmp(c, ">=", lit(v)); }
  lte(c, v) { return this.cmp(c, "<=", lit(v)); }
  not(c, _is, v) { return this.cmp(c, "is not", lit(v)); }
  in(c, vs) { return this.cmp(c, "in", `(${vs.length ? vs.map(lit).join(",") : "null"})`); }
  order(c, o = {}) { this.tail += `${this.tail.includes("order by") ? "," : " order by"} ${this.col(c)}${o.ascending === false ? " desc" : ""}`; return this; }
  limit(n) { this.tail += ` limit ${n}`; return this; }
  range(a, b) { this.tail += ` limit ${b - a + 1} offset ${a}`; return this; }
  single() { this.one = "single"; return this; }
  maybeSingle() { this.one = "maybe"; return this; }
  sql() {
    const where = this.where.length ? ` where ${this.where.join(" and ")}` : "";
    const ret = this.returning ? ` returning ${this.cols}` : "";
    if (this.op === "select") return `select ${this.opts.head ? "count(*)::int as n" : this.cols} from ${this.table}${this.join ?? ""}${where}${this.tail}`;
    if (this.op === "delete") return `delete from ${this.table}${where}${ret}`;
    if (this.op === "update") return `update ${this.table} set ${Object.entries(this.rows).map(([k, v]) => `${k} = ${lit(v)}`).join(", ")}${where}${ret}`;
    const keys = Object.keys(this.rows[0]);
    const on = this.op === "insert" ? "" : ` on conflict (${this.conflict.onConflict}) do ${this.conflict.ignoreDuplicates ? "nothing" : `update set ${keys.map((k) => `${k} = excluded.${k}`).join(", ")}`}`;
    return `insert into ${this.table} (${keys.join(", ")}) values ${this.rows.map((r) => `(${keys.map((k) => lit(r[k])).join(", ")})`).join(", ")}${on}${ret}`;
  }
  async run() {
    if (Array.isArray(this.rows) && !this.rows.length) return { data: [], error: null };
    try {
      const { rows } = await this.db.query(this.sql());
      if (this.opts.head) return { data: null, count: rows[0].n, error: null };
      const data = JSON.parse(JSON.stringify(rows));
      if (this.one) return { data: data[0] ?? null, error: this.one === "single" && !data.length ? { message: "no rows" } : null };
      return { data, error: null };
    } catch (e) {
      return { data: null, count: null, error: { code: e.code, message: e.message } };
    }
  }
  then(a, b) { return this.run().then(a, b); }
}

/** Point the app at `db`. Returns what it sent: `sms` [{ to, message }] and `pushes` [{ endpoint, ... }]. */
export function fakeApp(db) {
  const out = { sms: [], pushes: [], pushStatus: 201, smsOk: true };
  globalThis.fake = {
    client: {
      from: (t) => new Query(db, t),
      rpc: async (fn, args) => {
        const { rows } = await db.query(`select * from ${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(", ")})`);
        return { data: JSON.parse(JSON.stringify(rows)), error: null };
      },
    },
    push: async (s, body) => {
      if (out.pushStatus !== 201) throw Object.assign(new Error("push"), { statusCode: out.pushStatus });
      out.pushes.push({ endpoint: s.endpoint, ...body });
    },
  };
  process.env.VAPID_PUBLIC_KEY = "public";
  process.env.VAPID_PRIVATE_KEY = "private";
  process.env.TEXTLK_API_KEY = "test";
  process.env.NEXT_PUBLIC_APP_URL = "https://kotasa.example";
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://app.text.lk/")) throw new Error(`unexpected request: ${url}`);
    const b = JSON.parse(init.body);
    if (out.smsOk) out.sms.push({ to: b.recipient, message: b.message });
    return new Response(JSON.stringify({ status: out.smsOk ? "success" : "error" }));
  };
  return out;
}
