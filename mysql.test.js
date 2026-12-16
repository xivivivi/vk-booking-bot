const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, repository, init } = require('./db');
const { dialogue } = require('./dialog');

// Node запускает файл тестов в отдельном процессе. Рабочий .env не меняется.
if (process.env.DB_TEST_NAME) process.env.DB_NAME = process.env.DB_TEST_NAME;

async function setup(t) {
  assert.match(process.env.DB_NAME, /_test$/, 'Используйте отдельную БД с суффиксом _test');
  const pool = connect();
  t.after(() => pool.end());
  await init(pool);
  return { pool, db: repository(pool) };
}

test('Каталог MySQL и повторное заполнение без дублей', async t => {
  const { db, pool } = await setup(t);
  const services = await db.services();
  assert.equal(services.length, 4);
  for (const s of services) {
    assert(s.id > 0 && s.name.trim() && s.description.trim());
    assert.equal(s.duration_minutes, 60);
  }
  await init(pool);
  assert.deepEqual(await db.services(), services);
  const menu = await dialogue(db)(123, 'Начать');
  for (const s of services) {
    assert(menu.includes(s.id + '. ' + s.name));
    assert(menu.includes(s.description));
  }
});

test('Сохранение полей, просмотр после перезапуска, выборочная отмена', async t => {
  const { pool, db } = await setup(t);
  const now = () => '2030-01-01 09:00:00';
  const user = 123456789;
  const ask = dialogue(db, now).bind(null, user);
  const day = '2030-01-03';
  const prepare = async (id, clock) => {
    await ask('Начать');
    assert.match(await ask(id), /03\.01\.2030/);
    assert((await ask('03.01.2030')).includes(clock));
    assert.match(await ask(clock), /Подтвердить/);
  };
  await prepare('2', '16:00');
  await ask('Нет');
  assert.deepEqual(await db.busy(day, day), []);
  await prepare('2', '16:00');
  assert.deepEqual(await db.busy(day, day), []);
  assert.match(await ask('Подтвердить'), /Вы записаны!\nАнглийский язык · 60 мин\n03\.01\.2030 в 16:00/);
  const [rows] = await pool.execute(
    'SELECT * FROM bookings WHERE vk_id=? AND cancelled_at IS NULL', [user]);
  assert.equal(rows.length, 1);
  const first = rows[0];
  assert.equal(first.vk_id, user);
  assert.equal(first.service_id, 2);
  assert.equal(first.appointment_date, day);
  assert.equal(first.appointment_time, '16:00:00');
  assert.match(first.created_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  await prepare('Математика', '12:00');
  await ask('Да');
  await init(pool);
  const otherPool = connect();
  t.after(() => otherPool.end());
  const resume = dialogue(repository(otherPool), now);
  assert.match(await resume(user, 'Мои записи'), /Математика.*12:00\n.*Английский язык.*16:00/);
  assert.match(await resume(111, 'Мои записи'), /нет предстоящих/);
  assert.match(await resume(111, 'Отменить ' + first.id), /нет предстоящих/);
  await resume(user, 'Отменить ' + first.id);
  await resume(user, 'Нет');
  assert.equal((await db.mine(user, now())).length, 2);
  await resume(user, 'Отменить №' + first.id);
  assert.match(await resume(user, 'Да'), /отменена/);
  const [second] = await db.mine(user, now());
  assert.equal(second.clock, '12:00');
  assert.doesNotMatch(await resume(user, 'Моя запись'), /16:00/);
  assert.equal(await db.cancel(user, first.id, now()), false);
  assert.deepEqual(await db.mine(user, day + ' 12:00:00'), []);
  assert.equal(await db.cancel(user, second.id, day + ' 12:00:00'), false);
  assert.equal(await db.cancel(user, second.id, now()), true);
});

test('Два клиента, один час, отмена только владельцем и повторная запись', async t => {
  const { db } = await setup(t);
  const now = '2030-01-01 09:00:00';
  const ask = dialogue(db, () => now);
  const users = [101, 102];
  const day = '2030-01-02';
  assert.deepEqual(await db.busy(day, day), [], 'Для теста нужна свободная дата');
  for (const id of users) {
    await ask(id, 'Начать');
    await ask(id, String(id - 100));
    await ask(id, '02.01.2030');
    assert.match(await ask(id, '10:00'), /Подтвердить/);
  }
  assert.deepEqual(await db.busy(day, day), []);
  const replies = await Promise.all(users.map(id => ask(id, 'да')));
  assert.equal(replies.filter(r => r.includes('Вы записаны')).length, 1);
  const winner = users[replies.findIndex(r => r.includes('Вы записаны'))];
  const other = users.find(id => id !== winner);
  assert.match(await ask(winner, 'Моя запись'), /10:00/);
  const retry = replies[users.indexOf(other)];
  assert.match(retry, /недоступно/);
  assert.doesNotMatch(retry, /10:00/);
  await ask(other, 'Начать');
  await ask(other, '3');
  const available = await ask(other, '02.01.2030');
  assert.match(available, /11:00/);
  assert.doesNotMatch(available, /10:00/);
  const [entry] = await db.mine(winner, now);
  assert.equal(await db.cancel(other, entry.id, now), false);
  await ask(winner, 'Отменить ' + entry.id);
  assert.match(await ask(winner, 'да'), /отменена/);
  assert.deepEqual(await db.mine(winner, now), []);
  assert.match(await ask(other, 'Время'), /10:00/);
  await ask(other, '10:00');
  assert.match(await ask(other, 'Да'), /Вы записаны/);
  const [second] = await db.mine(other, now);
  assert.equal(await db.cancel(other, second.id, now), true);
});

test('Уникальный индекс MySQL при 12 параллельных INSERT', async t => {
  const { db } = await setup(t);
  const users = Array.from({ length: 12 }, (_, i) => 700 + i);
  const attempts = await Promise.all(users.map(id =>
    db.book(id, id % 4 + 1, '2030-01-05', '17:00')));
  assert.equal(attempts.filter(Boolean).length, 1);
  const user = users[attempts.indexOf(true)];
  const now = '2030-01-01 09:00:00';
  const [booking] = await db.mine(user, now);
  assert.equal(await db.cancel(user, booking.id, now), true);
});
