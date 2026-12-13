/**
 * placeService.js — the campus quick-pick places (Main Building, Library, ...),
 * stored in the database so admins can add new ones without a code change.
 */
const { query } = require('../db/pool');
const { HttpError } = require('../middleware/errorHandler');
const { parsePoint, requireText } = require('../utils/validate');

async function listPlaces() {
  return query('SELECT id, label, lat, lng FROM places ORDER BY label');
}

async function createPlace(body) {
  const label = requireText(body.label, 'label', 80);
  const { lat, lng } = parsePoint(body.lat, body.lng);
  try {
    const [place] = await query(
      'INSERT INTO places (label, lat, lng) VALUES ($1, $2, $3) RETURNING id, label, lat, lng',
      [label, lat, lng]
    );
    return place;
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'A place with this name already exists');
    throw err;
  }
}

module.exports = { listPlaces, createPlace };
