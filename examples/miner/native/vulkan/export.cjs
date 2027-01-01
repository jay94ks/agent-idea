const Minefield = require('../../game.js');
const fs = require('node:fs');
const assert = require('node:assert/strict');

function snapshot(game) {
  const tokens = game.cells.map(c => {
    if (c.mine && (c.open || game.status === 'lost')) return '*';
    if (c.open) return String(c.count);
    return c.flag ? 'F' : '#';
  });
  const lines = [`STAR1 ${game.cols} ${game.rows}`];
  for (let i = 0; i < tokens.length; i += game.cols)
    lines.push(tokens.slice(i, i + game.cols).join(''));
  return lines.join('\n') + '\n';
}
module.exports = snapshot;

if (require.main === module) {
  const game = new Minefield(4, 5, 3, () => 0);
  game.reveal(6);
  game.flag(14);
  assert.equal(game.status, 'playing');
  const before = snapshot(game);
  assert(!before.includes('*'));
  game.reveal(8);
  game.reveal(0);
  assert.equal(game.status, 'lost');
  fs.writeFileSync('before.board', before);
  fs.writeFileSync('after.board', snapshot(game));
}