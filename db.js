const mysql = require('mysql2/promise');
const { readFileSync } = require('node:fs');

function connect() {
  const env = process.env;
  if (!env.DB_USER || !env.DB_NAME) throw Error('Заполните DB_USER и DB_NAME');
  const host = !env.DB_HOST || env.DB_HOST === 'localhost' ? '127.0.0.1' : env.DB_HOST;
  const local = ['127.0.0.1', '::1'].includes(host);
  // MySQL 8 запрашивает ключ при первом входе с паролем и после перезапуска.
  // Автоматическое получение разрешаем только на локальном интерфейсе.
  const auth = local && !env.DB_SSL_CA
    ? { allowPublicKeyRetrieval: true }
    : { ssl: {
        ca: env.DB_SSL_CA ? readFileSync(env.DB_SSL_CA) : undefined,
        rejectUnauthorized: true, verifyIdentity: true
      } };
  return mysql.createPool({
    host, port: Number(env.DB_PORT || 3306), ...auth,
    user: env.DB_USER, password: env.DB_PASSWORD || '', database: env.DB_NAME,
    dateStrings: true, charset: 'utf8mb4', connectionLimit: 8
  });
}

async function init(pool) {
  const sql = readFileSync(__dirname + '/schema.sql', 'utf8');
  for (const statement of sql.split(/;\s*(?:\r?\n|$)/)) {
    if (statement.trim()) await pool.query(statement);
  }
}

function repository(pool) {
  const rows = async (sql, args = []) => (await pool.execute(sql, args))[0];
  const fields = "appointment_date AS day, LEFT(appointment_time,5) AS clock";
  return {
    services: () => rows('SELECT * FROM services ORDER BY id'),
    busy: (first, last) => rows(
      `SELECT ${fields} FROM bookings WHERE cancelled_at IS NULL
       AND appointment_date BETWEEN ? AND ?`, [first, last]),
    mine: (user, now) => rows(
      `SELECT b.id, s.name, s.duration_minutes, ${fields}
       FROM bookings b JOIN services s ON b.service_id=s.id
       WHERE vk_id=? AND cancelled_at IS NULL
       AND TIMESTAMP(appointment_date,appointment_time)>?
       ORDER BY appointment_date, appointment_time`, [user, now]),
    async book(user, service, day, clock) {
      try {
        await rows(`INSERT INTO bookings
          (vk_id,service_id,appointment_date,appointment_time) VALUES (?,?,?,?)`,
          [user, service, day, clock]);
        return true;
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return false;
        throw error;
      }
    },
    async cancel(user, id, now) {
      const result = await rows(`UPDATE bookings SET cancelled_at=CURRENT_TIMESTAMP
        WHERE id=? AND vk_id=? AND cancelled_at IS NULL
        AND TIMESTAMP(appointment_date,appointment_time)>?`, [id, user, now]);
      return result.affectedRows === 1;
    }
  };
}

module.exports = { connect, init, repository };
