/**
 * endpoints.test.js — tests for the v2 endpoints, plus the 100-driver race test.
 * Run with:  npm test
 */
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, call, login, resetDatabase, pool, PLACES } = require('./helpers');
const { createToken } = require('../src/utils/token');

let server;
let url;
const tokens = {};

before(async () => { server = await startServer(); url = server.baseUrl; });
after(async () => { await server.close(); await pool.end(); });
beforeEach(async () => {
  await resetDatabase();
  for (const name of ['aarav', 'diya', 'ramesh', 'suresh', 'admin']) tokens[name] = await login(url, `${name}@campus.edu`);
});

const requestRide = (who = 'aarav') => call(url, 'POST', '/rides', tokens[who], { pickup: PLACES.library, drop: PLACES.hostel });

describe('Health and errors', () => {
  test('health is up, unknown routes are 404, broken JSON is 400', async () => {
    assert.equal((await call(url, 'GET', '/health')).status, 200);
    assert.equal((await call(url, 'GET', '/nope')).status, 404);
    const res = await fetch(`${url}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    assert.equal(res.status, 400);
  });
});

describe('Accounts', () => {
  test('register creates a passenger who can log in and request a ride', async () => {
    const res = await call(url, 'POST', '/auth/register', null, { name: 'Neha Gupta', email: 'Neha@Campus.edu', password: 'secret123' });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'passenger');
    const token = await login(url, 'neha@campus.edu', 'secret123');
    assert.equal((await call(url, 'POST', '/rides', token, { pickup: PLACES.library, drop: PLACES.gate })).status, 201);
  });

  test('register rejects duplicates and bad input', async () => {
    assert.equal((await call(url, 'POST', '/auth/register', null, { name: 'X', email: 'aarav@campus.edu', password: 'secret123' })).status, 409);
    assert.equal((await call(url, 'POST', '/auth/register', null, { name: 'X', email: 'not-an-email', password: 'secret123' })).status, 400);
    assert.equal((await call(url, 'POST', '/auth/register', null, { name: 'X', email: 'x@campus.edu', password: 'short' })).status, 400);
    assert.equal((await call(url, 'POST', '/auth/register', null, { email: 'x@campus.edu', password: 'secret123' })).status, 400);
  });

  test('me returns the account without the password hash', async () => {
    const res = await call(url, 'GET', '/auth/me', tokens.diya);
    assert.equal(res.body.user.email, 'diya@campus.edu');
    assert.equal(res.body.user.password_hash, undefined);
  });

  test('admin can deactivate a user, who then cannot log in, and reactivate them', async () => {
    const off = await call(url, 'PATCH', '/admin/users/3', tokens.admin, { is_active: false });
    assert.equal(off.body.user.is_active, false);
    const blocked = await call(url, 'POST', '/auth/login', null, { email: 'diya@campus.edu', password: 'password123' });
    assert.equal(blocked.status, 403);
    await call(url, 'PATCH', '/admin/users/3', tokens.admin, { is_active: true, name: 'Diya V.' });
    assert.equal((await call(url, 'GET', '/auth/me', await login(url, 'diya@campus.edu'))).body.user.name, 'Diya V.');
  });

  test('deactivation rules: not yourself, not mid-ride, only admins, valid input', async () => {
    assert.equal((await call(url, 'PATCH', '/admin/users/1', tokens.admin, { is_active: false })).status, 400);
    await requestRide('aarav');
    assert.equal((await call(url, 'PATCH', '/admin/users/2', tokens.admin, { is_active: false })).status, 409);
    assert.equal((await call(url, 'PATCH', '/admin/users/3', tokens.aarav, { is_active: false })).status, 403);
    assert.equal((await call(url, 'PATCH', '/admin/users/999', tokens.admin, { name: 'Ghost' })).status, 404);
    assert.equal((await call(url, 'PATCH', '/admin/users/3', tokens.admin, {})).status, 400);
    assert.equal((await call(url, 'PATCH', '/admin/users/3', tokens.admin, { is_active: 'no' })).status, 400);
  });
});

describe('Places', () => {
  test('anyone logged in can list places; only admins can add; names are unique', async () => {
    assert.equal((await call(url, 'GET', '/places', tokens.aarav)).body.places.length, 7);
    const added = await call(url, 'POST', '/admin/places', tokens.admin, { label: 'Hobbies Club', lat: 29.866, lng: 77.897 });
    assert.equal(added.status, 201);
    assert.equal((await call(url, 'POST', '/admin/places', tokens.admin, { label: 'Hobbies Club', lat: 29.866, lng: 77.897 })).status, 409);
    assert.equal((await call(url, 'POST', '/admin/places', tokens.admin, { label: 'Bad', lat: 200, lng: 77 })).status, 400);
    assert.equal((await call(url, 'POST', '/admin/places', tokens.aarav, { label: 'X', lat: 29, lng: 77 })).status, 403);
  });
});

describe('Ride lookups', () => {
  test('ride history is per user, filterable, paginated; admins use the admin list', async () => {
    const mine = await call(url, 'GET', '/rides', tokens.aarav);
    assert.equal(mine.body.rides.length, 2); // seeded: Aarav has 2 completed rides
    assert.ok(mine.body.rides.every((r) => r.passenger_id === 2));
    assert.equal((await call(url, 'GET', '/rides?status=cancelled', tokens.aarav)).body.rides.length, 0);
    assert.equal((await call(url, 'GET', '/rides?limit=1', tokens.aarav)).body.rides.length, 1);
    assert.equal((await call(url, 'GET', '/rides', tokens.ramesh)).body.rides.length, 2); // Ramesh drove 2
    assert.equal((await call(url, 'GET', '/rides?limit=500', tokens.aarav)).status, 400);
    assert.equal((await call(url, 'GET', '/rides?offset=-1', tokens.aarav)).status, 400);
    assert.equal((await call(url, 'GET', '/rides?status=flying', tokens.aarav)).status, 400);
    assert.equal((await call(url, 'GET', '/rides', tokens.admin)).status, 403);
  });

  test('a single ride is visible only to the right people', async () => {
    const { body } = await requestRide('aarav');
    const id = body.ride.id;
    assert.equal((await call(url, 'GET', `/rides/${id}`, tokens.aarav)).status, 200);
    assert.equal((await call(url, 'GET', `/rides/${id}`, tokens.diya)).status, 403);
    assert.equal((await call(url, 'GET', `/rides/${id}`, tokens.suresh)).status, 200); // open request: drivers may look
    await call(url, 'POST', `/rides/${id}/accept`, tokens.ramesh);
    assert.equal((await call(url, 'GET', `/rides/${id}`, tokens.suresh)).status, 403); // now Ramesh's ride
    assert.equal((await call(url, 'GET', `/rides/${id}`, tokens.ramesh)).body.ride.driver_name, 'Ramesh Kumar');
    assert.equal((await call(url, 'GET', `/rides/${id}`, tokens.admin)).status, 200);
    assert.equal((await call(url, 'GET', '/rides/9999', tokens.admin)).status, 404);
  });

  test('admin ride list supports status filter and returns a total', async () => {
    await requestRide('aarav');
    const all = await call(url, 'GET', '/admin/rides', tokens.admin);
    assert.equal(all.body.total, 6);
    const open = await call(url, 'GET', '/admin/rides?status=requested', tokens.admin);
    assert.equal(open.body.total, 1);
    assert.equal(open.body.rides[0].status, 'requested');
    assert.equal((await call(url, 'GET', '/admin/rides', tokens.aarav)).status, 403);
  });
});

describe('Drivers', () => {
  test('nearby lists free online drivers, nearest first', async () => {
    // Main Gate is nearer to Ramesh (Main Building) than to Suresh (Ganga Bhawan); Mohan is offline.
    const res = await call(url, 'GET', `/drivers/nearby?lat=${PLACES.gate.lat}&lng=${PLACES.gate.lng}`, tokens.aarav);
    assert.deepEqual(res.body.drivers.map((d) => d.name), ['Ramesh Kumar', 'Suresh Yadav']);
    // A driver on a trip is no longer free.
    const { body } = await requestRide('aarav');
    await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.ramesh);
    const after = await call(url, 'GET', `/drivers/nearby?lat=${PLACES.gate.lat}&lng=${PLACES.gate.lng}&limit=5`, tokens.aarav);
    assert.deepEqual(after.body.drivers.map((d) => d.name), ['Suresh Yadav']);
    assert.equal((await call(url, 'GET', '/drivers/nearby', tokens.aarav)).status, 400);
    assert.equal((await call(url, 'GET', '/drivers/nearby?lat=29&lng=77&limit=0', tokens.aarav)).status, 400);
    assert.equal((await call(url, 'GET', '/drivers/nearby?lat=29&lng=77', tokens.ramesh)).status, 403);
  });

  test('drivers update only their own location', async () => {
    const ok = await call(url, 'PATCH', '/drivers/5/location', tokens.ramesh, { lat: 29.87, lng: 77.9 });
    assert.equal(ok.body.driver.lat, 29.87);
    assert.equal((await call(url, 'PATCH', '/drivers/6/location', tokens.ramesh, { lat: 29.87, lng: 77.9 })).status, 403);
    assert.equal((await call(url, 'PATCH', '/drivers/5/location', tokens.ramesh, { lat: 'x', lng: 77.9 })).status, 400);
    assert.equal((await call(url, 'PATCH', '/drivers/999/location', tokens.admin, { lat: 29, lng: 77 })).status, 404);
  });

  test('driver profile with stats: self or admin only', async () => {
    const me = await call(url, 'GET', '/drivers/5', tokens.ramesh);
    assert.equal(me.body.driver.trips, 2);
    assert.equal(me.body.driver.rating, 5);
    assert.equal((await call(url, 'GET', '/drivers/5', tokens.suresh)).status, 403);
    assert.equal((await call(url, 'GET', '/drivers/5', tokens.admin)).status, 200);
    assert.equal((await call(url, 'GET', '/drivers/999', tokens.admin)).status, 404);
  });

  test('admin lists drivers and onboards a new one, who can log in', async () => {
    assert.equal((await call(url, 'GET', '/admin/drivers', tokens.admin)).body.drivers.length, 3);
    const created = await call(url, 'POST', '/admin/drivers', tokens.admin, {
      name: 'Vikram Rao', email: 'vikram@campus.edu', password: 'secret123', vehicle_no: 'UK08-ER-1104',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.driver.is_online, false);
    const token = await login(url, 'vikram@campus.edu', 'secret123');
    assert.equal((await call(url, 'GET', `/drivers/${created.body.driver.id}`, token)).body.driver.vehicle_no, 'UK08-ER-1104');
    const dup = await call(url, 'POST', '/admin/drivers', tokens.admin, { name: 'V', email: 'vikram@campus.edu', password: 'secret123', vehicle_no: 'X' });
    assert.equal(dup.status, 409);
    const missing = await call(url, 'POST', '/admin/drivers', tokens.admin, { name: 'V', email: 'v2@campus.edu', password: 'secret123' });
    assert.equal(missing.status, 400);
  });

  test('a deactivated driver goes offline and cannot accept rides', async () => {
    await call(url, 'PATCH', '/admin/users/5', tokens.admin, { is_active: false });
    const { body } = await requestRide('aarav');
    assert.equal((await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.ramesh)).status, 409);
  });
});

describe('Concurrency at scale', () => {
  test('RACE: 100 drivers accept the same ride simultaneously, exactly 1 succeeds', async () => {
    // Create 100 online drivers directly in the database (faster than 100 sign-ups).
    const { rows } = await pool.query(
      `WITH u AS (
         INSERT INTO users (name, email, password_hash, role)
         SELECT 'Load Driver ' || g, 'load' || g || '@campus.edu', 'x:y', 'driver' FROM generate_series(1, 100) g
         RETURNING id, name, role)
       INSERT INTO drivers (user_id, vehicle_no, is_online, lat, lng)
       SELECT id, 'LOAD-' || id, TRUE, 29.8649, 77.8966 FROM u
       RETURNING user_id`
    );
    const driverTokens = rows.map((r) => createToken({ id: r.user_id, name: 'Load Driver', role: 'driver' }));
    const { body } = await requestRide('aarav');

    const results = await Promise.all(driverTokens.map((t) => call(url, 'POST', `/rides/${body.ride.id}/accept`, t)));

    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 99);
    const check = await pool.query("SELECT count(*)::int AS n FROM rides WHERE id = $1 AND status = 'accepted' AND driver_id IS NOT NULL", [body.ride.id]);
    assert.equal(check.rows[0].n, 1);
  });
});
