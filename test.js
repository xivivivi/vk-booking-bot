const test = require('node:test');
const assert = require('node:assert/strict');
const { schedule, dialogue } = require('./dialog');
const db = {
  services: async () => [{ id: 1, name: 'Урок', duration_minutes: 60 }],
  busy: async () => [{day:'2027-01-01', clock:'11:00'}]
};
test('Прошедшие часы, смена года и занятые интервалы', async () => {
  const free = await schedule(db, '2026-12-31 16:00:00');
  assert.deepEqual(free.get('2026-12-31'), ['17:00']);
  assert.equal(free.size, 7);
  assert(!free.get('2027-01-01').includes('11:00'));
  assert(!(await schedule(db, '2026-12-31 17:00:00')).has('2026-12-31'));
});
test('Ошибки ввода и истечение времени перед подтверждением', async () => {
  let now = '2026-12-31 15:59:00';
  const ask = dialogue(db, () => now).bind(null, 10);
  await ask('Начать');
  assert.match(await ask('7'), /номер/);
  await ask('1');
  assert.match(await ask('30.12.2026'), /недоступна/);
  await ask('31.12.2026');
  assert.match(await ask('15:00'), /недоступно/);
  assert.match(await ask('16:00'), /Подтвердить/);
  now = '2026-12-31 16:01:00';
  assert.match(await ask('да'), /недоступно/);
});
test('Полностью занятая неделя', async () => {
  const now = '2027-03-01 09:00:00';
  const slots = await schedule(db, now);
  const busy = async () => [...slots].flatMap(([day, times]) => times.map(clock => ({day, clock})));
  assert.equal((await schedule({busy}, now)).size, 0);
  const ask = dialogue({ ...db, busy }, () => now).bind(null, 42);
  await ask('Начать');
  assert.match(await ask('1'), /свободного времени нет/);
});

test('Смена времени и даты, повторное подтверждение без второй заявки', async () => {
  const saved = [];
  const ask = dialogue({
    ...db, book: async (...args) => { saved.push(args); return true; }
  }, () => '2028-02-28 09:00:00').bind(null, 42);
  await ask('Начать');
  const dates = await ask('1');
  assert.match(dates, /29\.02\.2028/);
  assert.match(dates, /05\.03\.2028/);
  assert.doesNotMatch(dates, /06\.03\.2028/);
  await ask('29.02.2028');
  await ask('15:00');
  assert.match(await ask('Время'), /17:00/);
  assert.match(await ask('Даты'), /01\.03\.2028/);
  const times = await ask('01.03.2028');
  assert.match(times, /10:00.*17:00/);
  assert.doesNotMatch(times, /09:00|18:00/);
  await ask('17:00');
  await ask('пока не знаю');
  assert.deepEqual(saved, []);
  await ask('Да');
  await ask('Да');
  assert.deepEqual(saved, [[42, 1, '2028-03-01', '17:00']]);
});

test('Если заняли последний час, дата исчезает из предложения', async () => {
  let busy = [];
  const ask = dialogue({ ...db, busy: async () => busy },
    () => '2027-01-02 16:30:00').bind(null, 42);
  await ask('Начать');
  await ask('1');
  await ask('02.01.2027');
  await ask('17:00');
  busy = [{ day: '2027-01-02', clock: '17:00' }];
  const text = await ask('Да');
  assert.doesNotMatch(text, /02\.01\.2027|17:00/);
  assert.match(text, /03\.01\.2027/);
});
