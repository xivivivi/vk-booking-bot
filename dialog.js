const zone = process.env.TIME_ZONE || 'Asia/Novosibirsk';
const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone, dateStyle: 'short', timeStyle: 'medium'
});
const display = d => d.split('-').reverse().join('.');
const hours = Array.from({length: 8}, (_, i) => (10 + i) + ':00');
const help = '\n\n«Начать» — новая запись\n«Мои записи» — просмотр и отмена';

async function schedule(db, now) {
  const start = Date.parse(now.slice(0, 10) + 'T00:00:00Z');
  const days = Array.from({length: 7}, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10));
  const taken = new Set((await db.busy(days[0], days.at(-1)))
    .map(row => row.day + ' ' + row.clock));
  const free = new Map();
  for (const day of days) {
    const times = hours.filter(t => day + ' ' + t > now && !taken.has(day + ' ' + t));
    if (times.length) free.set(day, times);
  }
  return free;
}

function dialogue(db, currentTime = () => formatter.format(new Date())) {
  const sessions = new Map();
  setInterval(() => {
    for (const [user, state] of sessions) {
      if (state.until <= Date.now()) sessions.delete(user);
    }
  }, 60000).unref();

  return async function answer(user, text = '') {
    const input = text.trim().toLowerCase();
    const now = currentTime();
    const state = sessions.get(user);
    const show = (next, message) => {
      sessions.set(user, { ...next, until: Date.now() + 1800000 });
      return message;
    };
    const finish = message => {
      sessions.delete(user);
      return message + help;
    };

    const cancel = input.match(/^отменить\s+№?(\d{1,10})$/);
    if (cancel || ['моя запись','мои записи','отменить запись','отменить'].includes(input)) {
      const list = await db.mine(user, now);
      if (!list.length) return finish('У вас нет предстоящих записей.');
      const line = b => `№${b.id} · ${b.name} · ${display(b.day)} в ${b.clock}`;
      if (cancel) {
        const b = list.find(b => b.id === Number(cancel[1]));
        if (!b) return finish('Такой записи у вас нет.');
        return show({ cancelId: b.id }, line(b) + '\nОтменить запись? Ответьте «Да» или «Нет».');
      }
      return finish('Ваши записи (' + zone + ')\n' + list.map(line).join('\n') +
        `\nДля отмены укажите номер, например «Отменить ${list[0].id}».`);
    }

    if (['начать','меню','записаться','/start','старт'].includes(input) ||
        !state || state.until <= Date.now()) {
      const services = await db.services();
      if (!services.length) return finish('Пока нет доступных услуг.');
      return show({ services }, 'Отправьте номер услуги.\n\n' +
        services.map(s => `${s.id}. ${s.name} · ${s.duration_minutes} мин\n${s.description}`)
          .join('\n\n') + '\n\n«Мои записи» — просмотр и отмена.');
    }
    if (['нет','отмена'].includes(input)) return finish('Изменений нет.');
    if (state.cancelId) {
      if (input !== 'да') return 'Отменить запись? Ответьте «Да» или «Нет».';
      return finish(await db.cancel(user, state.cancelId, now)
        ? 'Запись отменена.' : 'Запись уже недоступна.');
    }

    const service = state.service || state.services.find(s =>
      String(s.id) === input || s.name.toLowerCase() === input);
    if (!service) return 'Введите номер услуги из списка или отправьте «Начать».';
    let free = await schedule(db, now);
    if (!free.size) return finish('На ближайшие семь дней свободного времени нет.');
    const dates = (prefix = '') => show({ service }, prefix +
      `${service.name}\nОтправьте дату из списка (ДД.ММ.ГГГГ).\n` +
      [...free.keys()].map(display).join('\n') + '\n«Начать» — сменить услугу.');
    if (!state.service || input === 'даты') return dates();
    const day = state.day || [...free.keys()].find(d => display(d) === input);
    if (!free.has(day)) return dates('Эта дата недоступна.\n');
    const times = (prefix = '') => show({ service, day }, prefix +
      `${display(day)} · ${zone}\nОтправьте время из списка.\n${free.get(day).join('   ')}\n«Даты» — сменить дату.`);
    if (!state.day || input === 'время') return times();
    const clock = state.clock || input;
    if (!free.get(day).includes(clock)) return times('Это время недоступно.\n');
    const details = `${service.name} · ${service.duration_minutes} мин\n${display(day)} в ${clock} (${zone})`;
    if (!state.clock || !['да','подтвердить'].includes(input)) {
      return show({ service, day, clock }, details +
        '\nПодтвердить запись? Ответьте «Да» или «Нет».\n«Время» — выбрать другой час.');
    }
    if (day + ' ' + clock <= currentTime() || !await db.book(user, service.id, day, clock)) {
      free = await schedule(db, currentTime());
      if (!free.size) return finish('Свободного времени больше нет.');
      return free.has(day) ? times('Время уже недоступно.\n') : dates('Дата уже недоступна.\n');
    }
    return finish('Вы записаны!\n' + details);
  };
}
module.exports = { dialogue, schedule };
