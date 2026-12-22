// ELO ratings for games with two or more players.
// Ratings are never stored: they are replayed from the full match history,
// so correcting an old match corrects everything that followed.

export const START = 1000;
export const K = 32;

// Turns the gap between two scores into a weight between 0.5 and 1.5.
// A gap that is typical for this game weighs exactly 1.
export const marginWeight = (gap, typicalGap) => 0.5 + gap / (gap + typicalGap);

const expected = (rating, opponent) => 1 / (1 + 10 ** ((opponent - rating) / 400));

export function replay(matches, lowestWins) {
  const players = new Map();
  const rounds = [];
  let gapTotal = 0;
  let gapCount = 0;

  for (const match of matches) {
    const entries = match.scores.map(([playerId, points]) => {
      if (!players.has(playerId)) {
        players.set(playerId, { playerId, rating: START, played: 0, wins: 0, history: [] });
      }
      const player = players.get(playerId);
      return { player, points, value: lowestWins ? -points : points, before: player.rating, delta: 0 };
    });

    const pairs = entries.flatMap((a, i) => entries.slice(i + 1).map((b) => [a, b]));
    for (const [a, b] of pairs) {
      if (a.value === b.value) continue;
      gapTotal += Math.abs(a.value - b.value);
      gapCount += 1;
    }

    for (const [a, b] of pairs) {
      const gap = Math.abs(a.value - b.value);
      const result = gap === 0 ? 0.5 : a.value > b.value ? 1 : 0;
      const weight = gap === 0 ? 1 : marginWeight(gap, gapTotal / gapCount);
      // Dividing by the number of opponents keeps big tables from swinging ratings more.
      const change = (K / (entries.length - 1)) * weight * (result - expected(a.before, b.before));
      a.delta += change;
      b.delta -= change;
    }

    const best = Math.max(...entries.map((e) => e.value));
    const everyoneTied = entries.every((e) => e.value === best);
    for (const { player, value, delta } of entries) {
      player.rating += delta;
      player.played += 1;
      if (value === best && !everyoneTied) player.wins += 1;
      player.history.push({ match, rating: player.rating, delta });
    }

    rounds.push({
      match,
      results: entries
        .sort((a, b) => b.value - a.value)
        .map((e) => ({
          playerId: e.player.playerId,
          points: e.points,
          delta: e.delta,
          won: e.value === best && !everyoneTied,
        })),
    });
  }

  const ranking = [...players.values()].sort((a, b) => b.rating - a.rating || b.wins - a.wins);
  return { ranking, rounds };
}
