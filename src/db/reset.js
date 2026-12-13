// `npm run db:reset` — wipe the database and load fresh demo data.
const { resetDatabase } = require('./seed');
const { pool } = require('./pool');

resetDatabase()
  .then(() => console.log('Database reset with fresh demo data.'))
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => pool.end());
