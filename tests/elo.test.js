import test from "node:test";
import assert from "node:assert/strict";
import { K, START, marginWeight, replay } from "../site/elo.js";

const match = (scores) => ({ id: "m", playedOn: "2026-01-01", scores: Object.entries(scores) });
const ratings = (result) => Object.fromEntries(result.ranking.map((p) => [p.playerId, p.rating]));

test("an even duel with a typical gap moves half of K", () => {
  const r = ratings(replay([match({ a: 10, b: 0 })], false));
  assert.equal(r.a, START + K / 2);
  assert.equal(r.b, START - K / 2);
});

test("the lowest score wins when the game says so", () => {
  const { ranking, rounds } = replay([match({ a: 0, b: 40, c: 90 })], true);
  assert.deepEqual(ranking.map((p) => p.playerId), ["a", "b", "c"]);
  assert.deepEqual(rounds[0].results.map((r) => r.won), [true, false, false]);
});

test("a bigger gap costs more, within bounds", () => {
  const close = replay([match({ a: 0, b: 50 }), match({ a: 0, b: 5 })], true);
  const crushing = replay([match({ a: 0, b: 50 }), match({ a: 0, b: 500 })], true);
  assert.ok(ratings(crushing).b < ratings(close).b);
  assert.equal(marginWeight(10, 10), 1);
  assert.ok(marginWeight(0.001, 10) >= 0.5 && marginWeight(1e9, 10) <= 1.5);
});

test("points are never created or lost, and a sole winner always gains", () => {
  const history = [{ a: 3, b: 9, c: -4, d: 9 }, { a: 1, b: 2 }, { c: 50, b: 0, a: 49 }, { a: 5, d: 5 }];
  const { ranking, rounds } = replay(history.map(match), false);
  const total = ranking.reduce((sum, p) => sum + p.rating, 0);
  assert.ok(Math.abs(total - START * ranking.length) < 1e-9);
  assert.ok(rounds[2].results[0].delta > 0);
});

test("a full tie between equals changes nothing and counts no win", () => {
  const { ranking } = replay([match({ a: 7, b: 7 })], false);
  assert.ok(ranking.every((p) => p.rating === START && p.wins === 0 && p.played === 1));
});
