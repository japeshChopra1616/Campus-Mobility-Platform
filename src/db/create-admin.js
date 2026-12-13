/**
 * `npm run create-admin` — create (or reset the password of) an admin account.
 * Reads ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD from the environment, e.g.:
 *   ADMIN_EMAIL=me@campus.edu ADMIN_PASSWORD='long-secret' ADMIN_NAME='Ops' npm run create-admin
 */
const { pool, query } = require('./pool');
const { initDatabase } = require('./seed');
const { hashPassword } = require('../utils/password');
const { parseEmail, parsePassword, requireText } = require('../utils/validate');

async function main() {
  const name = requireText(process.env.ADMIN_NAME || 'Administrator', 'ADMIN_NAME', 80);
  const email = parseEmail(process.env.ADMIN_EMAIL);
  const password = parsePassword(process.env.ADMIN_PASSWORD);
  await initDatabase();
  const [user] = await query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', is_active = TRUE
     RETURNING id, email`,
    [name, email, hashPassword(password)]
  );
  console.log(`Admin ready: ${user.email} (id ${user.id})`);
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => pool.end());
