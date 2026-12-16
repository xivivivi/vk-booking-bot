const { connect, repository } = require('./db');
const { dialogue } = require('./dialog');
const { createBot } = require('./vk');

async function main() {
  const pool = connect();
  const db = repository(pool);
  await db.services();
  await pool.query('SELECT id FROM bookings LIMIT 0');
  createBot(dialogue(db)).start();
}

main().catch(error => {
  console.error('Ошибка запуска', error.code || error.message);
  console.error('Проверьте .env, подключение к MySQL и выполнение npm run db:init.');
  process.exit(1);
});
