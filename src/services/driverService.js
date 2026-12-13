/**
 * driverService.js — driver profiles: nearby search, location updates,
 * profile + stats, and admin onboarding / listing.
 */
const { query } = require('../db/pool');
const { HttpError } = require('../middleware/errorHandler');
const { hashPassword } = require('../utils/password');
const { distanceKm } = require('../utils/geo');
const { parsePoint, requireText, parseEmail, parsePassword } = require('../utils/validate');

const UNIQUE_VIOLATION = '23505';
const CAMPUS_CENTER = { lat: 29.8665, lng: 77.8962 };

/** Drivers may act on their own profile; admins on anyone's. */
function assertSelfOrAdmin(user, driverId) {
  if (user.role === 'driver' && user.id !== driverId) throw new HttpError(403, 'You can only access your own driver profile');
}

/** Online drivers with no active ride, nearest first. */
async function listNearby(q) {
  const { lat, lng } = parsePoint(q.lat, q.lng);
  const limit = q.limit === undefined ? 5 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, 'limit must be 1 to 50');
  const drivers = await query(
    `SELECT d.user_id AS id, u.name, d.vehicle_no, d.lat, d.lng
       FROM drivers d JOIN users u ON u.id = d.user_id
      WHERE d.is_online AND u.is_active
        AND NOT EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = d.user_id AND r.status IN ('accepted', 'in_progress'))`
  );
  return drivers
    .map((d) => ({ ...d, distance_km: Number(distanceKm(lat, lng, d.lat, d.lng).toFixed(2)) }))
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, limit);
}

async function updateLocation(user, driverId, body) {
  assertSelfOrAdmin(user, driverId);
  const { lat, lng } = parsePoint(body.lat, body.lng);
  const [driver] = await query(
    'UPDATE drivers SET lat = $2, lng = $3, updated_at = now() WHERE user_id = $1 RETURNING *',
    [driverId, lat, lng]
  );
  if (!driver) throw new HttpError(404, 'Driver not found');
  return driver;
}

async function getDriver(user, driverId) {
  assertSelfOrAdmin(user, driverId);
  const [driver] = await query(
    `SELECT d.*, u.name, u.email, u.is_active,
            (SELECT count(*)::int FROM rides r WHERE r.driver_id = d.user_id AND r.status = 'completed') AS trips,
            (SELECT round(avg(score), 2)::float FROM ratings rt WHERE rt.driver_id = d.user_id) AS rating,
            EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = d.user_id AND r.status IN ('accepted', 'in_progress')) AS busy
       FROM drivers d JOIN users u ON u.id = d.user_id
      WHERE d.user_id = $1`,
    [driverId]
  );
  if (!driver) throw new HttpError(404, 'Driver not found');
  return driver;
}

async function listDrivers() {
  return query(
    `SELECT d.user_id AS id, u.name, u.email, u.is_active, d.vehicle_no, d.is_online, d.lat, d.lng,
            EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = d.user_id AND r.status IN ('accepted', 'in_progress')) AS busy,
            (SELECT count(*)::int FROM rides r WHERE r.driver_id = d.user_id AND r.status = 'completed') AS trips,
            (SELECT round(avg(score), 2)::float FROM ratings rt WHERE rt.driver_id = d.user_id) AS rating
       FROM drivers d JOIN users u ON u.id = d.user_id
      ORDER BY u.name`
  );
}

/**
 * Admin onboards a driver. The user row and the driver profile are created in ONE
 * statement (a data-modifying CTE), so it is atomic: either both exist or neither.
 */
async function createDriver(body) {
  const name = requireText(body.name, 'name', 80);
  const email = parseEmail(body.email);
  const password = parsePassword(body.password);
  const vehicleNo = requireText(body.vehicle_no, 'vehicle_no', 20);
  const { lat, lng } = body.lat === undefined && body.lng === undefined ? CAMPUS_CENTER : parsePoint(body.lat, body.lng);
  try {
    const [driver] = await query(
      `WITH u AS (
         INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'driver') RETURNING id, name, email
       )
       INSERT INTO drivers (user_id, vehicle_no, is_online, lat, lng)
       SELECT u.id, $4, FALSE, $5, $6 FROM u
       RETURNING user_id AS id, vehicle_no, is_online, lat, lng`,
      [name, email, hashPassword(password), vehicleNo, lat, lng]
    );
    return { ...driver, name, email };
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, 'An account with this email already exists');
    throw err;
  }
}

module.exports = { listNearby, updateLocation, getDriver, listDrivers, createDriver };
