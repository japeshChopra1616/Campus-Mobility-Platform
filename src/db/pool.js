/**
 * pool.js — the connection to PostgreSQL.
 *
 * Opening a database connection is slow, so instead of opening one per request we keep
 * a "pool" of open connections and borrow one for each query. `pg` handles this for us.
 *
 * IMPORTANT: always pass user input as parameters ($1, $2, ...) — never glue it into the
 * SQL string. The driver sends values separately from the SQL, which makes
 * SQL injection impossible.
 */
const fs = require('fs');
const { Pool } = require('pg');
const config = require('../config');

// TLS for managed databases (e.g. AWS RDS). With a CA bundle the server certificate is verified.
const ssl = config.databaseSsl
  ? config.databaseCaPath
    ? { ca: fs.readFileSync(config.databaseCaPath, 'utf8'), rejectUnauthorized: true }
    : { rejectUnauthorized: false }
  : undefined;

const pool = new Pool({ connectionString: config.databaseUrl, ssl, max: config.databasePoolMax });

// If an idle connection breaks (e.g. the database restarts), log it instead of crashing.
pool.on('error', (err) => console.error('Unexpected database error:', err.message));

/** Run one SQL statement and return its rows. Example: query('SELECT * FROM users WHERE id = $1', [5]) */
async function query(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows;
}

module.exports = { pool, query };
