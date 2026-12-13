/**
 * seed.js — creates the tables and fills them with demo data.
 *
 * initDatabase()  — runs on every server start: creates tables if missing, seeds if empty.
 * resetDatabase() — deletes everything and starts fresh (used by tests and `npm run db:reset`).
 */
const fs = require('fs');
const path = require('path');
const { pool, query } = require('./pool');
const { hashPassword } = require('../utils/password');
const config = require('../config');

// Every demo account uses this password.
const DEMO_PASSWORD = 'password123';

// Approximate points around the IIT Roorkee campus (lat, lng). Users can also click
// anywhere on the map, these are just quick-pick shortcuts.
const CAMPUS_PLACES = [
  { label: 'Main Building', lat: 29.8649, lng: 77.8966 },
  { label: 'Central Library', lat: 29.8662, lng: 77.8955 },
  { label: 'Rajendra Bhawan', lat: 29.8694, lng: 77.8999 },
  { label: 'Ganga Bhawan', lat: 29.8711, lng: 77.8941 },
  { label: 'Institute Hospital', lat: 29.8626, lng: 77.8993 },
  { label: 'Sports Complex', lat: 29.8679, lng: 77.8925 },
  { label: 'Main Gate', lat: 29.8618, lng: 77.8946 },
];

async function createTables() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

async function seedDemoData() {
  for (const place of CAMPUS_PLACES) {
    await query('INSERT INTO places (label, lat, lng) VALUES ($1, $2, $3) RETURNING id', [place.label, place.lat, place.lng]);
  }
  const hash = hashPassword(DEMO_PASSWORD);
  const people = [
    ['Admin Office', 'admin@campus.edu', 'admin'],
    ['Aarav Sharma', 'aarav@campus.edu', 'passenger'],
    ['Diya Verma', 'diya@campus.edu', 'passenger'],
    ['Kabir Singh', 'kabir@campus.edu', 'passenger'],
    ['Ramesh Kumar', 'ramesh@campus.edu', 'driver'],
    ['Suresh Yadav', 'suresh@campus.edu', 'driver'],
    ['Mohan Lal', 'mohan@campus.edu', 'driver'],
  ];
  const ids = {};
  for (const [name, email, role] of people) {
    const [u] = await query(
      'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, email, hash, role]
    );
    ids[email] = u.id;
  }

  // Driver profiles: two start online, one offline.
  const drivers = [
    ['ramesh@campus.edu', 'UK08-ER-1101', true, CAMPUS_PLACES[0]],
    ['suresh@campus.edu', 'UK08-ER-1102', true, CAMPUS_PLACES[3]],
    ['mohan@campus.edu', 'UK08-ER-1103', false, CAMPUS_PLACES[6]],
  ];
  for (const [email, vehicle, online, place] of drivers) {
    await query(
      'INSERT INTO drivers (user_id, vehicle_no, is_online, lat, lng) VALUES ($1, $2, $3, $4, $5) RETURNING user_id',
      [ids[email], vehicle, online, place.lat, place.lng]
    );
  }

  // A few finished rides from earlier in the day, so the admin dashboard has data.
  const history = [
    ['aarav@campus.edu', 'ramesh@campus.edu', 1, 0, 'completed', 5, 180],
    ['diya@campus.edu', 'suresh@campus.edu', 3, 4, 'completed', 4, 150],
    ['kabir@campus.edu', 'ramesh@campus.edu', 6, 2, 'completed', 5, 120],
    ['aarav@campus.edu', 'suresh@campus.edu', 5, 1, 'completed', 3, 90],
    ['diya@campus.edu', null, 2, 6, 'cancelled', null, 60],
  ];
  for (const [p, d, from, to, status, score, minutesAgo] of history) {
    const a = CAMPUS_PLACES[from];
    const b = CAMPUS_PLACES[to];
    const [ride] = await query(
      `INSERT INTO rides (passenger_id, driver_id, pickup_label, pickup_lat, pickup_lng,
                          drop_label, drop_lat, drop_lng, status,
                          requested_at, accepted_at, started_at, completed_at, cancelled_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
               now() - ($10 || ' minutes')::interval,
               CASE WHEN $9 = 'completed' THEN now() - ($10 || ' minutes')::interval + interval '2 minutes' END,
               CASE WHEN $9 = 'completed' THEN now() - ($10 || ' minutes')::interval + interval '5 minutes' END,
               CASE WHEN $9 = 'completed' THEN now() - ($10 || ' minutes')::interval + interval '14 minutes' END,
               CASE WHEN $9 = 'cancelled' THEN now() - ($10 || ' minutes')::interval + interval '3 minutes' END)
       RETURNING id, passenger_id, driver_id`,
      [ids[p], d ? ids[d] : null, a.label, a.lat, a.lng, b.label, b.lat, b.lng, status, String(minutesAgo)]
    );
    if (score) {
      await query(
        'INSERT INTO ratings (ride_id, passenger_id, driver_id, score) VALUES ($1, $2, $3, $4) RETURNING id',
        [ride.id, ride.passenger_id, ride.driver_id, score]
      );
    }
  }
}

/** Called on server start. Safe to run many times. */
async function initDatabase() {
  await createTables();
  const [{ count }] = await query('SELECT count(*)::int AS count FROM users');
  // Databases created before the places table existed get the places added once.
  const [{ places }] = await query('SELECT count(*)::int AS places FROM places');
  if (count > 0 && places === 0) {
    for (const place of CAMPUS_PLACES) {
      await query('INSERT INTO places (label, lat, lng) VALUES ($1, $2, $3) RETURNING id', [place.label, place.lat, place.lng]);
    }
  }
  if (count === 0 && !config.seedDemo) {
    for (const place of CAMPUS_PLACES) {
      await query('INSERT INTO places (label, lat, lng) VALUES ($1, $2, $3) ON CONFLICT (label) DO NOTHING RETURNING id', [place.label, place.lat, place.lng]);
    }
    console.log('Empty database: created places only (SEED_DEMO is off). Create an admin account manually.');
  }
  if (count === 0 && config.seedDemo) {
    await seedDemoData();
    console.log(`Seeded demo data. Every demo account's password is "${DEMO_PASSWORD}".`);
  }
}

/** Wipes all data and re-seeds. */
async function resetDatabase() {
  await pool.query('DROP TABLE IF EXISTS ratings, rides, drivers, places, users CASCADE');
  await createTables();
  await seedDemoData();
}

module.exports = { initDatabase, resetDatabase, CAMPUS_PLACES, DEMO_PASSWORD };
