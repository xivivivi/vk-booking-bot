const { createInterface } = require('node:readline');
const { connect, repository } = require('./db');
const { dialogue } = require('./dialog');

async function demo() {
  const pool = connect();
  const answer = dialogue(repository(pool));
  const terminal = createInterface({ input: process.stdin });
  console.log('Демо с VK ID 1. Введите «Начать». Для завершения — «Выход».');
  try {
    for await (const line of terminal) {
      if (line.trim().toLowerCase() === 'выход') break;
      console.log(await answer(1, line));
    }
  } finally {
    terminal.close();
    await pool.end();
  }
}
demo().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
