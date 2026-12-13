/**
 * validate.js — small input-checking helpers shared by the services.
 * Every helper throws HttpError(400, ...) on bad input, so routes stay clean.
 */
const { HttpError } = require('../middleware/errorHandler');

/** A positive whole-number id from a URL, e.g. "/rides/7". */
function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid id');
  return id;
}

/** A latitude/longitude pair with range checks. */
function parsePoint(lat, lng, name = 'location') {
  const la = Number(lat);
  const ln = Number(lng);
  if (lat === undefined || lat === null || lat === '' || lng === undefined || lng === null || lng === '' ||
      !Number.isFinite(la) || la < -90 || la > 90 || !Number.isFinite(ln) || ln < -180 || ln > 180) {
    throw new HttpError(400, `${name} must have a valid lat and lng`);
  }
  return { lat: la, lng: ln };
}

/** ?limit=&offset= for list endpoints. limit 1–100 (default 20), offset ≥ 0. */
function parsePagination(q = {}) {
  const limit = q.limit === undefined ? 20 : Number(q.limit);
  const offset = q.offset === undefined ? 0 : Number(q.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, 'limit must be 1 to 100');
  if (!Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'offset must be 0 or more');
  return { limit, offset };
}

/** A required, trimmed text field with a length limit. */
function requireText(value, name, max = 100) {
  const text = String(value ?? '').trim();
  if (!text) throw new HttpError(400, `${name} is required`);
  if (text.length > max) throw new HttpError(400, `${name} must be at most ${max} characters`);
  return text;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function parseEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'A valid email is required');
  return email;
}

function parsePassword(value) {
  const password = String(value ?? '');
  if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  return password;
}

module.exports = { parseId, parsePoint, parsePagination, requireText, parseEmail, parsePassword };
