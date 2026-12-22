// Relay between the static page and Bunny Database.
// Every address, token and password comes from the script's environment.
import * as BunnySDK from "@bunny.net/edgescript-sdk@0.13.0";
import process from "node:process";

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const THEMES = ["cards", "tiles", "castle", "dice", "pawn", "star"];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL UNIQUE COLLATE NOCASE,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    theme TEXT NOT NULL,
    lowest_wins INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES games(id),
    played_on TEXT NOT NULL,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS scores (
    match_id TEXT NOT NULL REFERENCES matches(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    points REAL NOT NULL,
    PRIMARY KEY (match_id, player_id))`,
  `CREATE INDEX IF NOT EXISTS scores_by_player ON scores(player_id)`,
  `CREATE TABLE IF NOT EXISTS login_attempts (client TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // The starter games are added once only, so removing one is permanent.
  `INSERT INTO games (id, name, theme, lowest_wins, created_at)
    SELECT * FROM (
      SELECT 'uno', 'UNO', 'cards', 1, 1 UNION ALL
      SELECT 'mahjong', 'Mah-jong', 'tiles', 0, 2 UNION ALL
      SELECT 'carcassonne', 'Carcassonne', 'castle', 0, 3)
    WHERE NOT EXISTS (SELECT 1 FROM meta WHERE key = 'seeded')`,
  `INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')`,
];

// Matches are read before games and players, so that everything a match refers to is included.
const STATE = [
  `SELECT m.id, m.game_id, m.played_on,
    (SELECT json_group_array(json_array(s.player_id, s.points)) FROM scores s WHERE s.match_id = m.id) AS scores
    FROM matches m ORDER BY m.played_on, m.created_at, m.id`,
  `SELECT id, name, theme, lowest_wins, hidden FROM games ORDER BY created_at, id`,
  `SELECT id, nickname, hidden FROM players ORDER BY nickname COLLATE NOCASE`,
];

class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/* ---------- Database (libSQL over HTTP) ---------- */

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

function encode(value) {
  if (value === null) return { type: "null" };
  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { type: "integer", value: String(value) }
      : { type: "float", value };
  }
  return { type: "text", value: String(value) };
}

function decode(cell) {
  if (cell.type === "null") return null;
  return cell.type === "text" ? cell.value : Number(cell.value);
}

// A statement is either an SQL string or [sql, ...args].
async function send(statements, transaction) {
  const steps = statements.map((statement) => {
    const [sql, ...args] = [].concat(statement);
    return { stmt: { sql, args: args.map(encode) } };
  });
  if (transaction) {
    steps.unshift({ stmt: { sql: "BEGIN IMMEDIATE" } });
    steps.push({ stmt: { sql: "COMMIT" } });
    for (let i = 1; i < steps.length; i++) steps[i].condition = { type: "ok", step: i - 1 };
    steps.push({
      stmt: { sql: "ROLLBACK" },
      condition: { type: "not", cond: { type: "ok", step: steps.length - 1 } },
    });
  }

  const base = env("BUNNY_DATABASE_URL").replace(/^libsql:/, "https:").replace(/\/+$/, "");
  const response = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env("BUNNY_DATABASE_AUTH_TOKEN")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ requests: [{ type: "batch", batch: { steps } }, { type: "close" }] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Database answered with status ${response.status}`);

  const [batch] = (await response.json()).results;
  if (batch.type !== "ok") throw new Error(batch.error?.message ?? "Database error");
  const { step_results: results, step_errors: errors } = batch.response.result;
  const offset = transaction ? 1 : 0;
  const checked = transaction ? steps.length - 1 : steps.length;
  for (let i = 0; i < checked; i++) {
    if (errors[i]) throw new Error(errors[i].message);
    if (!results[i]) throw new Error("Database step was skipped");
  }
  return statements.map((_, i) => {
    const result = results[i + offset];
    return {
      changed: result.affected_row_count,
      rows: result.rows.map((row) =>
        Object.fromEntries(row.map((cell, c) => [result.cols[c].name, decode(cell)]))
      ),
    };
  });
}

async function query(statements, { transaction = false } = {}) {
  try {
    return await send(statements, transaction);
  } catch (error) {
    if (/no such table/i.test(error.message)) {
      await send(SCHEMA, true);
      return send(statements, transaction);
    }
    if (/unique constraint/i.test(error.message)) throw new ApiError(409, "duplicate");
    throw error;
  }
}

function toState([matches, games, players]) {
  return {
    games: games.rows.map((g) => ({
      id: g.id,
      name: g.name,
      theme: g.theme,
      lowestWins: g.lowest_wins === 1,
      hidden: g.hidden === 1,
    })),
    players: players.rows.map((p) => ({ id: p.id, nickname: p.nickname, hidden: p.hidden === 1 })),
    matches: matches.rows.map((m) => ({
      id: m.id,
      gameId: m.game_id,
      playedOn: m.played_on,
      scores: JSON.parse(m.scores),
    })),
  };
}

// Writes, then reads the new state in the same transaction, so admins never see a stale replica.
// The first statement must change a row; otherwise `missing` is thrown.
async function write(statements, missing = new ApiError(404, "not_found")) {
  const results = await query([...statements, ...STATE], { transaction: true });
  if (results[0].changed === 0) throw missing;
  return toState(results.slice(statements.length));
}

/* ---------- Admin session ---------- */

async function hmac(text) {
  // Changing the password or the database token signs every admin out.
  const secret = ["BUNNY_DATABASE_AUTH_TOKEN", "ADMIN_USERNAME", "ADMIN_PASSWORD"].map(env).join("\0");
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes.encode(text)));
  return Array.from(signature, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Comparing keyed digests keeps the timing independent of the secret.
async function same(a, b) {
  const [x, y] = await Promise.all([hmac(`compare:${a}`), hmac(`compare:${b}`)]);
  return x === y;
}

async function login(request, body) {
  const client = await hmac(`client:${request.bunny?.clientIp ?? "unknown"}`);
  const now = Date.now();
  const results = await query([
    ["DELETE FROM login_attempts WHERE at < ?", now - LOGIN_WINDOW_MS],
    ["INSERT INTO login_attempts (client, at) VALUES (?, ?)", client, now],
    ["SELECT COUNT(*) AS attempts FROM login_attempts WHERE client = ?", client],
  ], { transaction: true });
  if (results[2].rows[0].attempts > MAX_LOGIN_ATTEMPTS) throw new ApiError(429, "rate_limited");

  const usernameOk = await same(String(body.username ?? ""), env("ADMIN_USERNAME"));
  const passwordOk = await same(String(body.password ?? ""), env("ADMIN_PASSWORD"));
  if (!usernameOk || !passwordOk) throw new ApiError(401, "bad_credentials");

  await query([["DELETE FROM login_attempts WHERE client = ?", client]]);
  const expires = String(now + SESSION_MS);
  return { token: `${expires}.${await hmac(`session:${expires}`)}` };
}

async function requireAdmin(request) {
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const [expires, signature] = token.split(".");
  const valid = /^\d+$/.test(expires) && Number(expires) > Date.now() &&
    await same(signature ?? "", await hmac(`session:${expires}`));
  if (!valid) throw new ApiError(401, "unauthorized");
}

/* ---------- Input checks ---------- */

const invalid = () => new ApiError(400, "invalid");
const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);

function text(value, max) {
  if (typeof value !== "string") throw invalid();
  const clean = value.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > max) throw invalid();
  return clean;
}

function flag(value) {
  if (typeof value !== "boolean") throw invalid();
  return value ? 1 : 0;
}

function theme(value) {
  if (!THEMES.includes(value)) throw invalid();
  return value;
}

function day(value) {
  const date = new Date(`${value}T00:00:00Z`);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(date) &&
    date.toISOString().startsWith(value);
  // One day of margin, because the admin may be ahead of UTC.
  if (!real || date.getTime() > Date.now() + 24 * 60 * 60 * 1000) throw invalid();
  return value;
}

async function scoreList(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 20) throw invalid();
  const scores = value.map((entry) => {
    const [playerId, points] = Array.isArray(entry) ? entry : [];
    if (typeof playerId !== "string" || !Number.isFinite(points) || Math.abs(points) > 1e6) {
      throw invalid();
    }
    return [playerId, Math.round(points * 100) / 100];
  });
  const ids = scores.map(([id]) => id);
  if (new Set(ids).size !== ids.length) throw invalid();
  const [found] = await query([
    [`SELECT COUNT(*) AS total FROM players WHERE id IN (${ids.map(() => "?").join()})`, ...ids],
  ]);
  if (found.rows[0].total !== ids.length) throw invalid();
  return scores;
}

const insertScores = (matchId, scores) =>
  scores.map(([playerId, points]) => [
    `INSERT INTO scores (match_id, player_id, points)
      SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM matches WHERE id = ?)`,
    matchId, playerId, points, matchId,
  ]);

// Builds an UPDATE from the fields that were actually sent.
function update(table, id, body, fields) {
  const changes = Object.entries(fields).filter(([name]) => body[name] !== undefined);
  if (!changes.length) throw invalid();
  const values = changes.map(([name, [, check]]) => check(body[name]));
  const columns = changes.map(([, [column]]) => `${column} = ?`).join(", ");
  return [`UPDATE ${table} SET ${columns} WHERE id = ?`, ...values, id];
}

/* ---------- Routes ---------- */

const inUse = () => new ApiError(409, "in_use");

const adminRoutes = {
  "POST players": (_, body) =>
    write([[
      "INSERT INTO players (id, nickname, created_at) VALUES (?, ?, ?)",
      newId(), text(body.nickname, 24), Date.now(),
    ]]),
  "PATCH players": (id, body) =>
    write([update("players", id, body, {
      nickname: ["nickname", (v) => text(v, 24)],
      hidden: ["hidden", flag],
    })]),
  "DELETE players": (id) =>
    write([[
      "DELETE FROM players WHERE id = ? AND NOT EXISTS (SELECT 1 FROM scores WHERE player_id = ?)",
      id, id,
    ]], inUse()),

  "POST games": (_, body) =>
    write([[
      "INSERT INTO games (id, name, theme, lowest_wins, created_at) VALUES (?, ?, ?, ?, ?)",
      newId(), text(body.name, 30), theme(body.theme), flag(body.lowestWins), Date.now(),
    ]]),
  "PATCH games": (id, body) =>
    write([update("games", id, body, {
      name: ["name", (v) => text(v, 30)],
      theme: ["theme", theme],
      lowestWins: ["lowest_wins", flag],
      hidden: ["hidden", flag],
    })]),
  "DELETE games": (id) =>
    write([[
      "DELETE FROM games WHERE id = ? AND NOT EXISTS (SELECT 1 FROM matches WHERE game_id = ?)",
      id, id,
    ]], inUse()),

  "POST matches": async (_, body) => {
    const id = newId();
    const scores = await scoreList(body.scores);
    return write([
      [
        `INSERT INTO matches (id, game_id, played_on, created_at)
          SELECT ?, id, ?, ? FROM games WHERE id = ?`,
        id, day(body.playedOn), Date.now(), String(body.gameId),
      ],
      ...insertScores(id, scores),
    ]);
  },
  "PATCH matches": async (id, body) => {
    const scores = await scoreList(body.scores);
    return write([
      ["UPDATE matches SET played_on = ? WHERE id = ?", day(body.playedOn), id],
      ["DELETE FROM scores WHERE match_id = ?", id],
      ...insertScores(id, scores),
    ]);
  },
  "DELETE matches": (id) =>
    write([
      ["DELETE FROM scores WHERE match_id = ?", id],
      ["DELETE FROM matches WHERE id = ?", id],
    ]),
};

async function readBody(request) {
  const raw = await request.text();
  if (raw.length > 20_000) throw invalid();
  try {
    const body = JSON.parse(raw || "{}");
    if (body && typeof body === "object") return body;
  } catch { /* handled below */ }
  throw invalid();
}

async function route(request) {
  const [resource = "", id = ""] = new URL(request.url).pathname.split("/").filter(Boolean);
  if (request.method === "GET" && resource === "") return { ok: true };
  if (request.method === "GET" && resource === "state") return toState(await query(STATE));
  if (request.method === "POST" && resource === "login") {
    return login(request, await readBody(request));
  }

  const action = adminRoutes[`${request.method} ${resource}`];
  if (!action || (request.method === "POST") === Boolean(id)) throw new ApiError(404, "not_found");
  await requireAdmin(request);
  return action(id, await readBody(request));
}

// Any origin may call the relay: the ranking is public, and admin calls need a
// token that browsers never attach by themselves.
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

BunnySDK.net.http.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  try {
    return Response.json(await route(request), { headers: HEADERS });
  } catch (error) {
    if (!(error instanceof ApiError)) console.error(error.message);
    return Response.json(
      { error: error.code && error.status ? error.code : "server" },
      { status: error.status ?? 500, headers: HEADERS },
    );
  }
});
