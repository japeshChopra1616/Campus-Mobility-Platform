/**
 * token.js — creates and checks login tokens (JWTs, "JSON Web Tokens").
 *
 * After a successful login the server hands the browser a token like:
 *     xxxxx.yyyyy.zzzzz
 *     header.payload.signature
 *
 * - payload   = who you are: { sub: userId, role: 'driver', exp: expiryTime }
 * - signature = HMAC-SHA256(header.payload, SECRET)
 *
 * The browser sends this token with every request. Because only the server knows SECRET,
 * nobody can edit the payload (say, change role to "admin") without the signature breaking.
 * That is why our RBAC trusts the role inside the token, and never a role sent by the client.
 *
 * (Production apps usually use the `jsonwebtoken` npm package; this is the same algorithm,
 * written out in ~30 lines so you can see exactly how it works.)
 */
const crypto = require('crypto');
const config = require('../config');

const b64url = (input) => Buffer.from(input).toString('base64url');

function sign(data) {
  return crypto.createHmac('sha256', config.tokenSecret).update(data).digest('base64url');
}

/** Create a token for a user. */
function createToken(user) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(
    JSON.stringify({ sub: user.id, name: user.name, role: user.role, iat: now, exp: now + config.tokenTtlSeconds })
  );
  return `${header}.${payload}.${sign(`${header}.${payload}`)}`;
}

/** Check a token. Returns the payload if valid, or null if forged, malformed or expired. */
function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;

  const expected = Buffer.from(sign(`${header}.${payload}`));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (data.exp < Math.floor(Date.now() / 1000)) return null; // expired
    return data;
  } catch {
    return null;
  }
}

module.exports = { createToken, verifyToken };
