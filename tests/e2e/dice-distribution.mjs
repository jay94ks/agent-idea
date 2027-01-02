// Local observation only. Run after the backend build. No flaky statistical pass threshold.
import { randomInt } from 'node:crypto';
import { diceIndex } from '../../apps/backend/dist/dice.js';

const draws = 600_000;
const sides = 6;
for (const [method, pick] of [['dice.roll', diceIndex], ['randomInt', randomInt]]) {
  const counts = Array(sides).fill(0);
  for (let i = 0; i < draws; i++) counts[pick(sides)]++;
  if (counts.reduce((a, b) => a + b, 0) !== draws) throw new Error('Out-of-range die face');
  const expected = draws / sides;
  const chiSquare = counts.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
  console.log(JSON.stringify({ method, draws, counts, chiSquare }));
}
