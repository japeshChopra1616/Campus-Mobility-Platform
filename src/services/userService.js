/**
 * userService.js — accounts: self sign-up for passengers, "who am I",
 * and admin edits (rename, deactivate).
 */
const { query } = require('../db/pool');
const { HttpError } = require('../middleware/errorHandler');
const { hashPassword } = require('../utils/password');
const { requireText, parseEmail, parsePassword } = require('../utils/validate');

const UNIQUE_VIOLATION = '23505';
const PUBLIC_FIELDS = 'id, name, email, role, is_active, created_at';

/** Anyone can sign up, but only as a passenger. Drivers are onboarded by an admin. */
async function registerPassenger(body) {
  const name = requireText(body.name, 'name', 80);
  const email = parseEmail(body.email);
  const password = parsePassword(body.password);
  try {
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'passenger') RETURNING ${PUBLIC_FIELDS}`,
      [name, email, hashPassword(password)]
    );
    return user;
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, 'An account with this email already exists');
    throw err;
  }
}

async function getUser(id) {
  const [user] = await query(`SELECT ${PUBLIC_FIELDS} FROM users WHERE id = $1`, [id]);
  if (!user) throw new HttpError(404, 'User not found');
  return user;
}

/**
 * Admin edits a user: { name?, is_active? }.
 * Deactivating is refused while the user has an active ride, checked in the same
 * UPDATE statement, so there is no race between "check" and "deactivate".
 */
async function updateUser(admin, id, body) {
  const name = body.name === undefined ? null : requireText(body.name, 'name', 80);
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    throw new HttpError(400, '"is_active" must be true or false');
  }
  const isActive = body.is_active === undefined ? null : body.is_active;
  if (name === null && isActive === null) throw new HttpError(400, 'Nothing to update');
  if (id === admin.id && isActive === false) throw new HttpError(400, 'You cannot deactivate your own account');

  const rows = await query(
    `UPDATE users
        SET name = coalesce($2, name), is_active = coalesce($3::boolean, is_active)
      WHERE id = $1
        AND ($3::boolean IS DISTINCT FROM FALSE OR NOT EXISTS (
              SELECT 1 FROM rides
               WHERE (passenger_id = $1 OR driver_id = $1)
                 AND status IN ('requested', 'accepted', 'in_progress')))
      RETURNING ${PUBLIC_FIELDS}`,
    [id, name, isActive]
  );
  if (rows.length === 0) {
    await getUser(id); // throws 404 if missing
    throw new HttpError(409, 'Cannot deactivate a user with an active ride');
  }
  // A deactivated driver also goes offline.
  if (isActive === false) await query('UPDATE drivers SET is_online = FALSE WHERE user_id = $1 RETURNING user_id', [id]);
  return rows[0];
}

module.exports = { registerPassenger, getUser, updateUser };
