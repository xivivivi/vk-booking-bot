const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { createBot } = require('./vk');
const { dialogue } = require('./dialog');

for (const scenario of ['ошибка до остановки', 'ошибка после остановки', 'сообщение после остановки', 'сбой без остановки']) {
  test('VK Long Poll — ' + scenario, async t => {
    const axios = createRequire(require.resolve('node-vk-bot-api'))('axios');
    const original = axios.defaults.adapter;
    const interval = global.setInterval;
    t.mock.method(global, 'setInterval', (...args) => interval(...args).unref());
    const turn = () => new Promise(resolve => setImmediate(resolve));
    const poll = Promise.withResolvers();
    let connections = 0;
    let handled = 0;
    axios.defaults.adapter = async config => {
      if (config.method === 'get') return poll.promise;
      if (config.url.endsWith('/messages.send')) return { data: { response: 1 } };
      if (++connections > 1) return new Promise(() => {});
      return { data: { response: { server: 'https://poll.invalid/', ts: '1', key: 'stub' } } };
    };
    const bot = createBot(async () => { handled++; return 'OK'; },
      { VK_TOKEN: 'test', VK_GROUP_ID: '123' });
    t.after(() => { bot.stop(); axios.defaults.adapter = original; });
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'log', () => {});
    t.mock.timers.enable({ apis: ['setTimeout'] });
    bot.start();
    await turn();
    if (scenario.endsWith('после остановки')) bot.stop();
    if (scenario === 'сообщение после остановки') {
      poll.resolve({ data: { ts: '2', updates: [{ type: 'message_new',
        object: { message: { from_id: 555, peer_id: 555, text: 'Да' } } }] } });
    } else {
      poll.reject(Error('offline'));
    }
    await turn();
    if (scenario === 'ошибка до остановки') bot.stop();
    t.mock.timers.tick(6000);
    await turn();
    assert.equal(connections, scenario === 'сбой без остановки' ? 2 : 1);
    assert.equal(handled, 0);
  });
}

test('VK требует токен и числовой ID сообщества', () => {
  for (const settings of [{}, { VK_TOKEN: 'test', VK_GROUP_ID: '-1' }]) {
    assert.throws(() => createBot(() => {}, settings), /VK_TOKEN/);
  }
});

test('VK без сети — обновление ключа, порядок команд, повтор отправки итога', async t => {
  const axios = createRequire(require.resolve('node-vk-bot-api'))('axios');
  // Библиотека запускает служебный интервал даже после bot.stop().
  const interval = global.setInterval;
  t.mock.method(global, 'setInterval', (...args) => interval(...args).unref());
  const calls = [];
  const polls = [];
  const sent = [];
  let server = 0;
  const done = Promise.withResolvers();
  const timeout = setTimeout(() => done.reject(Error('Бот не закончил диалог')), 6000);
  const original = axios.defaults.adapter;
  t.after(() => { clearTimeout(timeout); axios.defaults.adapter = original; });

  function event(text, fields = {}) {
    return { type: 'message_new', object: { message: {
      from_id: 555, peer_id: 555, text, ...fields
    } } };
  }
  // Меняем только транспорт. Код node-vk-bot-api обрабатывает события как обычно.
  axios.defaults.adapter = async config => {
    const form = Object.fromEntries(new URLSearchParams(config.data));
    if (config.url.endsWith('/groups.getLongPollServer')) {
      server++;
      return { data: { response: {
        server: 'https://poll.invalid/', ts: String(server * 10), key: 'key' + server
      } } };
    }
    if (config.url === 'https://poll.invalid/') {
      polls.push(config.params.ts);
      if (polls.length === 1) return { data: { failed: 2 } };
      if (polls.length === 2) return { data: { failed: 1, ts: '21' } };
      if (polls.length === 3) return { data: { ts: '22', updates: [
        event('Начать', { peer_id: 2000000001 }), event('Начать', { out: 1 }),
        ...['Начать', '1', '02.01.2030', '11:00', 'Да'].map(s => event(s))
      ] } };
      return new Promise(() => {});
    }
    if (!config.url.endsWith('/messages.send')) throw Error('Неожиданный метод VK');
    sent.push(form);
    if (sent.length === 5) return { data: { error: { error_code: 6 } } };
    if (sent.length === 6) done.resolve();
    return { data: { response: sent.length } };
  };
  const db = {
    services: async () => [{ id: 1, name: 'Урок', description: 'Пример', duration_minutes: 60 }],
    busy: async () => [],
    book: async (...args) => { calls.push(args); return true; }
  };
  const bot = createBot(dialogue(db, () => '2030-01-01 09:00:00'),
    { VK_TOKEN: 'test', VK_GROUP_ID: '123' });
  t.after(bot.stop);
  bot.start();
  await done.promise;
  assert.deepEqual(polls, ['10', '20', '21', '22']);
  assert.deepEqual(calls, [[555, 1, '2030-01-02', '11:00']]);
  assert(sent.every(m => m.peer_id === '555' && m.v === '5.199' && Number(m.random_id) > 0));
  assert.match(sent[0].message, /1\. Урок/);
  assert.match(sent[1].message, /02\.01\.2030/);
  assert.match(sent[2].message, /11:00/);
  assert.match(sent[3].message, /Подтвердить/);
  assert.match(sent[4].message, /Вы записаны!\nУрок · 60 мин\n02\.01\.2030 в 11:00/);
  assert.deepEqual(sent[5], sent[4]);
});
