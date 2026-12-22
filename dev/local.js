// Runs the real Edge Script against an in-memory SQLite database that speaks
// the same HTTP protocol as Bunny Database. Used by the tests and `node dev/server.js`.
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith("@bunny.net/edgescript-sdk")) return next(specifier, context);
    const source = "export const net = { http: { serve: (h) => { globalThis.edgeHandler = h; } } };";
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
  },
});

const encode = (v) =>
  v === null ? { type: "null" }
  : typeof v === "string" ? { type: "text", value: v }
  : Number.isInteger(v) ? { type: "integer", value: String(v) }
  : { type: "float", value: v };
const decode = (a) => (a.type === "text" ? a.value : a.type === "null" ? null : Number(a.value));

function runBatch(db, steps) {
  const results = [];
  const errors = [];
  const holds = (c) =>
    !c || (c.type === "not" ? !holds(c.cond) : c.type === "ok" ? Boolean(results[c.step]) : Boolean(errors[c.step]));
  steps.forEach(({ stmt, condition }, i) => {
    results[i] = errors[i] = null;
    if (!holds(condition)) return;
    try {
      const statement = db.prepare(stmt.sql);
      const args = (stmt.args ?? []).map(decode);
      const columns = statement.columns();
      const rows = columns.length ? statement.all(...args) : [];
      const changed = columns.length ? 0 : Number(statement.run(...args).changes);
      results[i] = {
        cols: columns.map(({ name }) => ({ name })),
        rows: rows.map((row) => columns.map(({ name }) => encode(row[name]))),
        affected_row_count: changed,
      };
    } catch (error) {
      errors[i] = { message: `SQLite error: ${error.message}` };
    }
  });
  return { step_results: results, step_errors: errors };
}

export async function startLocalRelay() {
  const db = new DatabaseSync(":memory:");
  Object.assign(process.env, {
    BUNNY_DATABASE_URL: "libsql://database.test",
    BUNNY_DATABASE_AUTH_TOKEN: "local-token",
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "admin",
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).includes("database.test")) return realFetch(url, options);
    const { requests } = JSON.parse(options.body);
    return Response.json({
      results: requests.map((r) => ({
        type: "ok",
        response: r.type === "batch"
          ? { type: "batch", result: runBatch(db, r.batch.steps) }
          : { type: "close" },
      })),
    });
  };
  await import("../edge/script.js");
  return { db, handle: globalThis.edgeHandler };
}
