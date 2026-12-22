import test from "node:test";
import assert from "node:assert/strict";
import { startLocalRelay } from "../dev/local.js";

const { handle, db } = await startLocalRelay();
let token = "";

async function call(method, path, body, auth = token, ip = "192.0.2.1") {
  const request = new Request(`http://relay.test${path}`, {
    method,
    headers: { Authorization: `Bearer ${auth}` },
    body: body && JSON.stringify(body),
  });
  request.bunny = { clientIp: ip };
  const response = await handle(request);
  return { status: response.status, data: await response.json() };
}

test("an empty database is created with the three starter games", async () => {
  const { status, data } = await call("GET", "/state");
  assert.equal(status, 200);
  assert.deepEqual(data.games.map((g) => [g.name, g.lowestWins]), [
    ["UNO", true], ["Mah-jong", false], ["Carcassonne", false],
  ]);
  assert.deepEqual([data.players, data.matches], [[], []]);
});

test("writing requires a valid, unexpired session", async () => {
  const forged = `${Date.now() + 1e6}.${"0".repeat(64)}`;
  for (const bad of ["", "x.y", forged]) {
    assert.equal((await call("POST", "/players", { nickname: "X" }, bad)).status, 401);
  }
  const wrong = await call("POST", "/login", { username: "admin", password: "nope" });
  assert.deepEqual([wrong.status, wrong.data.error], [401, "bad_credentials"]);
  token = (await call("POST", "/login", { username: "admin", password: "admin" })).data.token;
  const [, signature] = token.split(".");
  assert.equal((await call("POST", "/players", { nickname: "X" }, `1.${signature}`)).status, 401);
});

test("login attempts are limited per client", async () => {
  const attempt = (password, ip) => call("POST", "/login", { username: "admin", password }, "", ip);
  for (let i = 0; i < 10; i++) assert.equal((await attempt("no", "192.0.2.9")).status, 401);
  assert.equal((await attempt("admin", "192.0.2.9")).status, 429);
  assert.equal((await attempt("admin", "192.0.2.10")).status, 200);
});

test("players, games and matches can be managed", async () => {
  await call("POST", "/players", { nickname: "  Zoé  " });
  assert.equal((await call("POST", "/players", { nickname: "zoé" })).data.error, "duplicate");
  let { data } = await call("POST", "/players", { nickname: "Max" });
  assert.deepEqual(data.players.map((p) => p.nickname), ["Max", "Zoé"]);
  const [max, zoe] = data.players.map((p) => p.id);

  const save = (scores, extra) =>
    call("POST", "/matches", { gameId: "uno", playedOn: "2026-01-02", scores, ...extra });
  data = (await save([[max, 0], [zoe, 12.5]])).data;
  assert.deepEqual(new Map(data.matches[0].scores), new Map([[max, 0], [zoe, 12.5]]));
  const id = data.matches[0].id;

  assert.equal((await save([[max, 0]])).status, 400);
  assert.equal((await save([[max, 0], [max, 1]])).status, 400);
  assert.equal((await save([[max, 0], ["ghost", 1]])).status, 400);
  assert.equal((await save([[max, 0], [zoe, 1]], { playedOn: "2026-02-31" })).status, 400);
  assert.equal((await save([[max, 0], [zoe, 1]], { gameId: "ghost" })).status, 404);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM scores").get().n, 2);

  data = (await call("PATCH", `/matches/${id}`, { playedOn: "2026-01-03", scores: [[max, 8], [zoe, 0]] })).data;
  assert.equal(data.matches[0].playedOn, "2026-01-03");
  assert.deepEqual(new Map(data.matches[0].scores), new Map([[max, 8], [zoe, 0]]));

  assert.equal((await call("DELETE", `/players/${max}`)).data.error, "in_use");
  assert.equal((await call("DELETE", "/games/uno")).data.error, "in_use");
  data = (await call("PATCH", `/players/${max}`, { hidden: true })).data;
  assert.equal(data.players[0].hidden, true);
  assert.equal(data.players[0].nickname, "Max");

  assert.equal((await call("DELETE", `/matches/${id}`)).data.matches.length, 0);
  assert.equal((await call("DELETE", `/players/${max}`)).data.players.length, 1);
  data = (await call("POST", "/games", { name: "Échecs", theme: "pawn", lowestWins: false })).data;
  assert.equal(data.games.at(-1).name, "Échecs");
  assert.equal((await call("POST", "/games", { name: "X", theme: "nope", lowestWins: false })).status, 400);
});

test("a deleted starter game does not come back", async () => {
  await call("DELETE", "/games/carcassonne");
  db.exec("DROP TABLE login_attempts");
  await call("POST", "/login", { username: "admin", password: "admin" });
  const { data } = await call("GET", "/state");
  assert.ok(!data.games.some((g) => g.id === "carcassonne"));
});

test("unknown routes and malformed bodies are rejected", async () => {
  assert.equal((await call("GET", "/nope")).status, 404);
  assert.equal((await call("PATCH", "/players", { hidden: true })).status, 404);
  assert.equal((await call("PATCH", "/players/x", {})).status, 400);
});
