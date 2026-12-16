const VkBot = require('node-vk-bot-api');
const { randomInt } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

function createBot(answer, settings = process.env) {
  const { VK_TOKEN: token, VK_GROUP_ID, VK_VERSION = '5.199' } = settings;
  if (!token || !/^[1-9]\d*$/.test(VK_GROUP_ID)) {
    throw Error('Заполните VK_TOKEN и VK_GROUP_ID в .env');
  }
  const bot = new VkBot({ token, group_id: Number(VK_GROUP_ID), execute_timeout: 50 });
  const api = bot.api;
  bot.api = (method, params) => api(method, { ...params, v: VK_VERSION });
  const queues = new Map();
  let stopped = true;
  let reconnectTimer;

  async function send(user, message) {
    const params = {
      access_token: token, peer_id: user, message, random_id: randomInt(1, 2147483647)
    };
    for (let attempt = 0; ; attempt++) {
      if (stopped) return;
      try {
        return await bot.api('messages.send', params);
      } catch (error) {
        const temporary = [6, 10].includes(error.response?.error_code) ||
          error.response?.status >= 500 || (error.isAxiosError && !error.response);
        if (!temporary || attempt >= 2) throw error;
        // Один random_id на все попытки отправки одного и того же ответа.
        await delay(1000 * (attempt + 1));
      }
    }
  }

  bot.on(({ message }) => {
    if (stopped) return;
    const user = message.from_id;
    if (!(user > 0) || user !== message.peer_id || message.out) return;
    const previous = queues.get(user) || Promise.resolve();
    const task = previous.then(async () => {
      if (stopped) return;
      let reply;
      try {
        reply = await answer(user, message.text);
      } catch (error) {
        console.error('Ошибка обработки', error.code || error.name);
        reply = 'Не удалось обработать запрос. Проверьте «Мои записи» через минуту.';
      }
      await send(user, reply);
    }).catch(report).finally(() => {
      if (queues.get(user) === task) queues.delete(user);
    });
    queues.set(user, task);
    return task;
  });

  function report(error) {
    console.error('Ошибка VK', error.response?.error_code || error.code || error.name);
  }

  // В node-vk-bot-api 3.5.0 после обновления ключа startPolling вызывается
  // без ts. Устанавливаем начальный ts и при запуске, и при переподключении.
  const poll = bot.startPolling;
  bot.startPolling = async (onStatus, ts) => {
    if (bot.isStopped) return;
    if (!bot.longPollParams) {
      try {
        bot.longPollParams = await bot.getLongPollParams();
      } catch (error) {
        return onStatus(error);
      }
    }
    return poll(onStatus, ts ?? bot.longPollParams.ts);
  };

  function start() {
    stopped = false;
    clearTimeout(reconnectTimer);
    bot.start();
    bot.startPolling(error => {
      if (stopped) return;
      if (!error) return console.log('Бот подключён к VK.');
      bot.stop();
      report(error);
      reconnectTimer = setTimeout(start, 5000);
    });
  }

  function stop() {
    stopped = true;
    clearTimeout(reconnectTimer);
    bot.stop();
  }

  return { start, stop };
}

module.exports = { createBot };
