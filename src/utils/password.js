/**
 * password.js — safe password storage.
 *
 * We never store the password itself. We store a "hash": a one-way scramble that can't be
 * reversed. At login we hash what the user typed and compare the two hashes.
 *
 * scrypt is a deliberately SLOW hash function, so an attacker who steals the database
 * can't try billions of guesses per second. The random "salt" makes two users with the
 * same password end up with different hashes.
 */
const crypto = require('crypto');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  // timingSafeEqual takes the same time whether the first or last byte differs,
  // so attackers can't learn anything from how long the comparison took.
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}

module.exports = { hashPassword, verifyPassword };
