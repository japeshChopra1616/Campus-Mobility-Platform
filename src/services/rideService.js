/**
 * rideService.js — the business rules ("brain") of the app.
 *
 * Routes handle HTTP (reading the request, sending the response).
 * This file handles the RULES: which actions are allowed, by whom, and in which state.
 * Keeping them apart means the rules can be read and tested without any HTTP in the way.
 *
 * ─── The ride state machine ───────────────────────────────────────────────
 *
 *     requested ──accept──▶ accepted ──start──▶ in_progress ──complete──▶ completed
 *         │                    │
 *         └──────cancel────────┴──────▶ cancelled
 *
 * ─── How duplicate bookings are prevented (the key interview topic) ──────
 *  1. Every state change is ONE atomic SQL UPDATE whose WHERE clause includes the
 *     state it expects:  "... WHERE id = 7 AND status = 'requested'".
 *     If two drivers click Accept at the same instant, Postgres runs the two UPDATEs
 *     one after the other on that row. The first succeeds. When the second runs, the
 *     status is no longer 'requested', so it matches 0 rows. We turn that into 409 Conflict.
 *     No "check first, then update" gap exists for a race to slip through.
 *  2. Partial unique indexes (see schema.sql) guarantee one active ride per passenger
 *     and per driver. Violations raise Postgres error code 23505, which we turn into 409.
 */
const { query } = require('../db/pool');
const { HttpError } = require('../middleware/errorHandler');
const { distanceKm } = require('../utils/geo');
const { parseId, parsePagination } = require('../utils/validate');

const ACTIVE_STATUSES = ['requested', 'accepted', 'in_progress'];
const UNIQUE_VIOLATION = '23505'; // Postgres error code for "unique constraint broken"

// Status changes after acceptance. `from` = states the action is allowed from.
// `timestampColumn` comes from this fixed list (never from user input), so it is safe
// to place into the SQL text below.
const ACTIONS = {
  start: { from: ['accepted'], to: 'in_progress', timestampColumn: 'started_at', roles: ['driver'] },
  complete: { from: ['in_progress'], to: 'completed', timestampColumn: 'completed_at', roles: ['driver'] },
  cancel: { from: ['requested', 'accepted'], to: 'cancelled', timestampColumn: 'cancelled_at', roles: ['passenger', 'driver', 'admin'] },
};

// One reusable SELECT that joins in names, vehicle and rating for display.
const RIDE_DETAILS = `
  SELECT r.*, p.name AS passenger_name, d.name AS driver_name,
         dr.vehicle_no, dr.lat AS driver_lat, dr.lng AS driver_lng, rt.score AS rating
  FROM rides r
  JOIN users p        ON p.id = r.passenger_id
  LEFT JOIN users d   ON d.id = r.driver_id
  LEFT JOIN drivers dr ON dr.user_id = r.driver_id
  LEFT JOIN ratings rt ON rt.ride_id = r.id`;

// ─── Input validation ────────────────────────────────────────────────────

function parsePlace(place, name) {
  if (!place || typeof place !== 'object') throw new HttpError(400, `${name} is required`);
  const lat = Number(place.lat);
  const lng = Number(place.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new HttpError(400, `${name} must have a valid lat and lng`);
  }
  const label = String(place.label || '').trim().slice(0, 80) || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  return { label, lat, lng };
}

// parseId now lives in utils/validate.js (shared by all services).

/** When an UPDATE matched 0 rows, work out WHY, so the user gets a useful error. */
async function explainRideFailure(rideId, user, verb) {
  const [ride] = await query('SELECT * FROM rides WHERE id = $1', [rideId]);
  if (!ride) return new HttpError(404, 'Ride not found');
  const owns =
    user.role === 'admin' ||
    (user.role === 'passenger' && ride.passenger_id === user.id) ||
    (user.role === 'driver' && ride.driver_id === user.id);
  // For "accept", anyone may try, so a failure always means someone got there first (409).
  if (verb !== 'accept' && !owns) return new HttpError(403, 'This is not your ride');
  return new HttpError(409, `Cannot ${verb} a ride that is ${ride.status.replace('_', ' ')}`);
}

// ─── Actions ─────────────────────────────────────────────────────────────

/** Passenger asks for a ride. */
async function requestRide(passengerId, body) {
  const pickup = parsePlace(body.pickup, 'pickup');
  const drop = parsePlace(body.drop, 'drop');
  if (pickup.lat === drop.lat && pickup.lng === drop.lng) {
    throw new HttpError(400, 'Pickup and drop-off cannot be the same place');
  }
  try {
    const [ride] = await query(
      `INSERT INTO rides (passenger_id, pickup_label, pickup_lat, pickup_lng, drop_label, drop_lat, drop_lng)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [passengerId, pickup.label, pickup.lat, pickup.lng, drop.label, drop.lat, drop.lng]
    );
    return ride;
  } catch (err) {
    // The partial unique index refused a second active ride for this passenger.
    if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, 'You already have an active ride');
    throw err;
  }
}

/** Driver accepts a ride. The atomic UPDATE is the race-condition guard. */
async function acceptRide(driver, rideId) {
  const [profile] = await query('SELECT is_online FROM drivers WHERE user_id = $1', [driver.id]);
  if (!profile) throw new HttpError(404, 'Driver profile not found');
  if (!profile.is_online) throw new HttpError(409, 'Go online before accepting rides');

  let rows;
  try {
    rows = await query(
      `UPDATE rides
          SET driver_id = $1, status = 'accepted', accepted_at = now()
        WHERE id = $2 AND status = 'requested'
        RETURNING *`,
      [driver.id, rideId]
    );
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, 'Finish your current ride before accepting another');
    throw err;
  }
  if (rows.length === 0) throw await explainRideFailure(rideId, driver, 'accept');
  return rows[0];
}

/** start / complete / cancel. */
async function changeRideStatus(user, rideId, action) {
  const rule = ACTIONS[action];
  if (!rule) throw new HttpError(400, `Unknown action "${action}". Use one of: ${Object.keys(ACTIONS).join(', ')}`);
  if (!rule.roles.includes(user.role)) throw new HttpError(403, `A ${user.role} cannot ${action} a ride`);

  // Who owns the ride? Drivers may only touch rides assigned to them, passengers only
  // their own. Admins may act on any ride.
  const params = [rule.to, rideId, rule.from];
  let ownership = '';
  if (user.role === 'driver') { ownership = 'AND driver_id = $4'; params.push(user.id); }
  if (user.role === 'passenger') { ownership = 'AND passenger_id = $4'; params.push(user.id); }

  const rows = await query(
    `UPDATE rides
        SET status = $1, ${rule.timestampColumn} = now()
      WHERE id = $2 AND status = ANY($3::text[]) ${ownership}
      RETURNING *`,
    params
  );
  if (rows.length === 0) throw await explainRideFailure(rideId, user, action);
  const ride = rows[0];

  // After drop-off, the driver is now standing at the drop-off point.
  if (action === 'complete') {
    await query('UPDATE drivers SET lat = $2, lng = $3, updated_at = now() WHERE user_id = $1 RETURNING user_id', [
      ride.driver_id, ride.drop_lat, ride.drop_lng,
    ]);
  }
  return ride;
}

/** Passenger rates the driver after a completed ride (once). */
async function rateRide(passenger, rideId, body) {
  const score = Number(body.score);
  if (!Number.isInteger(score) || score < 1 || score > 5) throw new HttpError(400, 'Score must be a whole number from 1 to 5');
  const comment = body.comment ? String(body.comment).slice(0, 300) : null;

  let rows;
  try {
    // INSERT ... SELECT: only creates the rating if the ride exists, belongs to this
    // passenger AND is completed. All checks happen in one atomic statement.
    rows = await query(
      `INSERT INTO ratings (ride_id, passenger_id, driver_id, score, comment)
       SELECT id, passenger_id, driver_id, $3, $4
         FROM rides
        WHERE id = $1 AND passenger_id = $2 AND status = 'completed'
       RETURNING *`,
      [rideId, passenger.id, score, comment]
    );
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, 'You already rated this ride');
    throw err;
  }
  if (rows.length === 0) throw await explainRideFailure(rideId, passenger, 'rate');
  return rows[0];
}

/** Driver goes online/offline (and optionally reports position). */
async function setAvailability(user, driverId, body) {
  if (user.role === 'driver' && user.id !== driverId) throw new HttpError(403, 'You can only change your own availability');
  if (typeof body.online !== 'boolean') throw new HttpError(400, '"online" must be true or false');
  const lat = body.lat === undefined ? null : Number(body.lat);
  const lng = body.lng === undefined ? null : Number(body.lng);

  // Going offline is refused while the driver has an active ride, again in a single statement.
  const rows = await query(
    `UPDATE drivers
        SET is_online = $2, lat = coalesce($3, lat), lng = coalesce($4, lng), updated_at = now()
      WHERE user_id = $1
        AND ($2 OR NOT EXISTS (
              SELECT 1 FROM rides WHERE driver_id = $1 AND status IN ('accepted', 'in_progress')))
      RETURNING *`,
    [driverId, body.online, lat, lng]
  );
  if (rows.length === 0) {
    const [exists] = await query('SELECT user_id FROM drivers WHERE user_id = $1', [driverId]);
    if (!exists) throw new HttpError(404, 'Driver not found');
    throw new HttpError(409, 'Finish your active ride before going offline');
  }
  return rows[0];
}

// ─── Reading data ────────────────────────────────────────────────────────

/** Operations analytics for the admin dashboard. All maths happens in SQL. */
async function getAnalytics() {
  const [byStatus, fleet, timing, ratings, leaderboard, byHour, hotspots] = await Promise.all([
    query('SELECT status, count(*)::int AS count FROM rides GROUP BY status'),
    query(`SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE is_online)::int AS online,
                  (SELECT count(DISTINCT driver_id)::int FROM rides
                    WHERE status IN ('accepted', 'in_progress')) AS busy
             FROM drivers`),
    query(`SELECT round(avg(extract(epoch FROM accepted_at - requested_at)))::int AS avg_wait_seconds,
                  round(avg(extract(epoch FROM completed_at - started_at))
                        FILTER (WHERE status = 'completed'))::int AS avg_trip_seconds
             FROM rides WHERE accepted_at IS NOT NULL`),
    query('SELECT round(avg(score), 2)::float AS average, count(*)::int AS count FROM ratings'),
    query(`SELECT u.id, u.name, d.is_online,
                  count(r.id) FILTER (WHERE r.status = 'completed')::int AS trips,
                  round(avg(rt.score), 2)::float AS rating
             FROM drivers d
             JOIN users u ON u.id = d.user_id
             LEFT JOIN rides r ON r.driver_id = u.id
             LEFT JOIN ratings rt ON rt.ride_id = r.id
            GROUP BY u.id, u.name, d.is_online
            ORDER BY trips DESC, u.name`),
    query(`SELECT extract(hour FROM requested_at AT TIME ZONE 'Asia/Kolkata')::int AS hour, count(*)::int AS rides
             FROM rides GROUP BY 1 ORDER BY 1`),
    query(`SELECT pickup_label AS place, count(*)::int AS rides
             FROM rides GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`),
  ]);

  const counts = Object.fromEntries(byStatus.map((r) => [r.status, r.count]));
  const finished = (counts.completed || 0) + (counts.cancelled || 0);
  return {
    ridesByStatus: counts,
    totalRides: byStatus.reduce((sum, r) => sum + r.count, 0),
    completionRate: finished ? Math.round(((counts.completed || 0) / finished) * 100) : null,
    fleet: fleet[0],
    avgWaitSeconds: timing[0].avg_wait_seconds,
    avgTripSeconds: timing[0].avg_trip_seconds,
    ratings: ratings[0],
    driverLeaderboard: leaderboard,
    ridesByHour: byHour,
    topPickups: hotspots,
  };
}

/**
 * Everything one user's screen needs, filtered by role (RBAC applied to data, not just actions).
 * The frontend calls this on load and after every SSE notification.
 */
async function getStateFor(user) {
  const me = { id: user.id, name: user.name, role: user.role };

  if (user.role === 'passenger') {
    const [active, history, drivers] = await Promise.all([
      query(`${RIDE_DETAILS} WHERE r.passenger_id = $1 AND r.status = ANY($2::text[])`, [user.id, ACTIVE_STATUSES]),
      query(`${RIDE_DETAILS} WHERE r.passenger_id = $1 AND r.status IN ('completed', 'cancelled')
             ORDER BY r.requested_at DESC LIMIT 10`, [user.id]),
      query('SELECT user_id AS id, lat, lng FROM drivers WHERE is_online'),
    ]);
    return { me, activeRide: active[0] || null, history, onlineDrivers: drivers };
  }

  if (user.role === 'driver') {
    const [[profile], active, open, [stats]] = await Promise.all([
      query('SELECT d.*, u.name FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.user_id = $1', [user.id]),
      query(`${RIDE_DETAILS} WHERE r.driver_id = $1 AND r.status IN ('accepted', 'in_progress')`, [user.id]),
      query(`${RIDE_DETAILS} WHERE r.status = 'requested' ORDER BY r.requested_at`),
      query(`SELECT count(*) FILTER (WHERE r.status = 'completed')::int AS trips,
                    round(avg(rt.score), 2)::float AS rating
               FROM rides r LEFT JOIN ratings rt ON rt.ride_id = r.id WHERE r.driver_id = $1`, [user.id]),
    ]);
    // Dispatch: show the nearest requests first.
    const openRequests = open
      .map((ride) => ({
        ...ride,
        distance_km: Number(distanceKm(profile.lat, profile.lng, ride.pickup_lat, ride.pickup_lng).toFixed(2)),
      }))
      .sort((a, b) => a.distance_km - b.distance_km);
    return { me, profile, activeRide: active[0] || null, openRequests, stats };
  }

  // admin
  const [rides, drivers, analytics] = await Promise.all([
    query(`${RIDE_DETAILS} ORDER BY r.requested_at DESC LIMIT 50`),
    query(`SELECT d.*, u.name,
                  EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = d.user_id
                           AND r.status IN ('accepted', 'in_progress')) AS busy
             FROM drivers d JOIN users u ON u.id = d.user_id ORDER BY u.name`),
    getAnalytics(),
  ]);
  return { me, rides, drivers, analytics };
}

// ─── Ride lookups and history ────────────────────────────────────────────

const ALL_STATUSES = ['requested', 'accepted', 'in_progress', 'completed', 'cancelled'];

function parseStatus(value) {
  if (value === undefined || value === '') return null;
  if (!ALL_STATUSES.includes(value)) throw new HttpError(400, `status must be one of: ${ALL_STATUSES.join(', ')}`);
  return value;
}

/**
 * One ride. Visible to: an admin, the ride's passenger, its assigned driver,
 * and any driver while it is still an open request (so they can decide to accept).
 */
async function getRide(user, rideId) {
  const [ride] = await query(`${RIDE_DETAILS} WHERE r.id = $1`, [rideId]);
  if (!ride) throw new HttpError(404, 'Ride not found');
  const allowed =
    user.role === 'admin' ||
    ride.passenger_id === user.id ||
    ride.driver_id === user.id ||
    (user.role === 'driver' && ride.status === 'requested');
  if (!allowed) throw new HttpError(403, 'This is not your ride');
  return ride;
}

/** My ride history: a passenger's own rides, or the rides a driver drove. Newest first, paginated. */
async function listMyRides(user, q) {
  if (user.role === 'admin') throw new HttpError(403, 'Admins use /api/v1/admin/rides');
  const { limit, offset } = parsePagination(q);
  const status = parseStatus(q.status);
  // The column comes from this fixed choice, never from user input.
  const column = user.role === 'driver' ? 'driver_id' : 'passenger_id';
  return query(
    `${RIDE_DETAILS} WHERE r.${column} = $1 AND ($2::text IS NULL OR r.status = $2)
      ORDER BY r.requested_at DESC LIMIT $3 OFFSET $4`,
    [user.id, status, limit, offset]
  );
}

/** Admin: every ride, optionally filtered by status, with a total for paging. */
async function listAllRides(q) {
  const { limit, offset } = parsePagination(q);
  const status = parseStatus(q.status);
  const [rides, [{ total }]] = await Promise.all([
    query(`${RIDE_DETAILS} WHERE ($1::text IS NULL OR r.status = $1) ORDER BY r.requested_at DESC LIMIT $2 OFFSET $3`,
      [status, limit, offset]),
    query('SELECT count(*)::int AS total FROM rides WHERE ($1::text IS NULL OR status = $1)', [status]),
  ]);
  return { rides, total, limit, offset };
}

module.exports = {
  requestRide, acceptRide, changeRideStatus, rateRide, setAvailability,
  getAnalytics, getStateFor, getRide, listMyRides, listAllRides, parseId, ACTIONS,
};
