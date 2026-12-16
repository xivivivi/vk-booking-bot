const { connect, init } = require('./db');
const pool = connect();
init(pool).then(() => console.log('Таблицы и услуги готовы.'))
  .catch(error => { console.error(error.code || error.message); process.exitCode = 1; })
  .finally(() => pool.end());
