/**
 * lifecycle.test.js — automated tests for the ride lifecycle.
 * Run with:  npm test
 *
 * Each test starts from a freshly seeded database, so tests never affect each other.
 * Demo users: aarav/diya (passengers), ramesh/suresh (online drivers),
 *             mohan (offline driver), admin.
 */
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, call, login, openEventStream, resetDatabase, pool, PLACES } = require('./helpers');

let server;
let url;
const tokens = {};

before(async () => { server = await startServer(); url = server.baseUrl; });
after(async () => { await server.close(); await pool.end(); });
beforeEach(async () => {
  await resetDatabase();
  for (const name of ['aarav', 'diya', 'ramesh', 'suresh', 'mohan', 'admin']) {
    tokens[name] = await login(url, `${name}@campus.edu`);
  }
});

const requestRide = (who = 'aarav', from = PLACES.library, to = PLACES.hostel) =>
  call(url, 'POST', '/rides', tokens[who], { pickup: from, drop: to });
const setStatus = (who, id, action) => call(url, 'POST', `/rides/${id}/status`, tokens[who], { action });

describe('Authentication & RBAC', () => {
  test('1. login returns a token and the user role', async () => {
    const res = await call(url, 'POST', '/auth/login', null, { email: 'ramesh@campus.edu', password: 'password123' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.role, 'driver');
    assert.equal(res.body.token.split('.').length, 3); // header.payload.signature
  });

  test('2. wrong password is rejected with 401', async () => {
    const res = await call(url, 'POST', '/auth/login', null, { email: 'ramesh@campus.edu', password: 'nope' });
    assert.equal(res.status, 401);
  });

  test('3. requests without a valid token get 401, a tampered token too', async () => {
    assert.equal((await call(url, 'GET', '/state')).status, 401);
    // Change the payload to claim "admin", keep the old signature: must be rejected.
    const [h, , s] = tokens.aarav.split('.');
    const fakePayload = Buffer.from(JSON.stringify({ sub: 2, role: 'admin', exp: 9999999999 })).toString('base64url');
    assert.equal((await call(url, 'GET', '/admin/analytics', `${h}.${fakePayload}.${s}`)).status, 401);
  });

  test('4. a passenger cannot accept rides or open admin analytics (403)', async () => {
    const { body } = await requestRide();
    assert.equal((await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.diya)).status, 403);
    assert.equal((await call(url, 'GET', '/admin/analytics', tokens.aarav)).status, 403);
  });

  test('5. a driver cannot request a ride (403)', async () => {
    assert.equal((await requestRide('ramesh')).status, 403);
  });
});

describe('Ride lifecycle', () => {
  test('6. full happy path: requested -> accepted -> in_progress -> completed', async () => {
    const created = await requestRide();
    assert.equal(created.status, 201);
    const id = created.body.ride.id;
    assert.equal(created.body.ride.status, 'requested');

    const accepted = await call(url, 'POST', `/rides/${id}/accept`, tokens.ramesh);
    assert.equal(accepted.body.ride.status, 'accepted');
    assert.equal((await setStatus('ramesh', id, 'start')).body.ride.status, 'in_progress');
    const done = await setStatus('ramesh', id, 'complete');
    assert.equal(done.body.ride.status, 'completed');
    assert.ok(done.body.ride.completed_at);
  });

  test('7. invalid transition: cannot complete a ride that has not started (409)', async () => {
    const { body } = await requestRide();
    await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.ramesh);
    assert.equal((await setStatus('ramesh', body.ride.id, 'complete')).status, 409);
  });

  test('8. only the assigned driver can start the ride (403 for another driver)', async () => {
    const { body } = await requestRide();
    await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.ramesh);
    assert.equal((await setStatus('suresh', body.ride.id, 'start')).status, 403);
  });

  test('9. passenger can cancel a requested ride, but not a completed one', async () => {
    const first = await requestRide();
    assert.equal((await setStatus('aarav', first.body.ride.id, 'cancel')).body.ride.status, 'cancelled');

    const second = await requestRide(); // allowed again because the first is no longer active
    const id = second.body.ride.id;
    await call(url, 'POST', `/rides/${id}/accept`, tokens.ramesh);
    await setStatus('ramesh', id, 'start');
    await setStatus('ramesh', id, 'complete');
    assert.equal((await setStatus('aarav', id, 'cancel')).status, 409);
  });

  test('10. invalid input is rejected with 400', async () => {
    const bad = await call(url, 'POST', '/rides', tokens.aarav, { pickup: { lat: 'abc', lng: 1 }, drop: PLACES.hostel });
    assert.equal(bad.status, 400);
    const same = await requestRide('aarav', PLACES.library, PLACES.library);
    assert.equal(same.status, 400);
    assert.equal((await setStatus('ramesh', 'abc', 'start')).status, 400);
  });
});

describe('Duplicate-booking protection', () => {
  test('11. a passenger cannot have two active rides (409)', async () => {
    assert.equal((await requestRide()).status, 201);
    const second = await requestRide('aarav', PLACES.gate, PLACES.hostel);
    assert.equal(second.status, 409);
  });

  test('12. RACE: two drivers accept the same ride at the same moment, exactly one wins', async () => {
    const { body } = await requestRide();
    const id = body.ride.id;
    // Fire both requests at the same time, without waiting for the first.
    const results = await Promise.all([
      call(url, 'POST', `/rides/${id}/accept`, tokens.ramesh),
      call(url, 'POST', `/rides/${id}/accept`, tokens.suresh),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409]);
    const [{ count }] = (await pool.query("SELECT count(*)::int AS count FROM rides WHERE id = $1 AND status = 'accepted'", [id])).rows;
    assert.equal(count, 1);
  });

  test('13. RACE: 10 simultaneous requests from one passenger create exactly one ride', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => requestRide()));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 9);
  });

  test('14. a driver with an active ride cannot accept another one (409)', async () => {
    const a = await requestRide('aarav');
    const b = await requestRide('diya', PLACES.gate, PLACES.hostel);
    await call(url, 'POST', `/rides/${a.body.ride.id}/accept`, tokens.ramesh);
    assert.equal((await call(url, 'POST', `/rides/${b.body.ride.id}/accept`, tokens.ramesh)).status, 409);
  });

  test('15. offline drivers cannot accept, and busy drivers cannot go offline', async () => {
    const { body } = await requestRide();
    assert.equal((await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.mohan)).status, 409);

    await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.ramesh);
    const off = await call(url, 'POST', '/drivers/5/availability', tokens.ramesh, { online: false });
    assert.equal(off.status, 409);
    // and a driver can't change someone else's availability
    assert.equal((await call(url, 'POST', '/drivers/6/availability', tokens.ramesh, { online: false })).status, 403);
  });
});

describe('Ratings', () => {
  test('16. rating only after completion, only once', async () => {
    const { body } = await requestRide();
    const id = body.ride.id;
    await call(url, 'POST', `/rides/${id}/accept`, tokens.ramesh);
    assert.equal((await call(url, 'POST', `/rides/${id}/rating`, tokens.aarav, { score: 5 })).status, 409);

    await setStatus('ramesh', id, 'start');
    await setStatus('ramesh', id, 'complete');
    assert.equal((await call(url, 'POST', `/rides/${id}/rating`, tokens.aarav, { score: 9 })).status, 400);
    assert.equal((await call(url, 'POST', `/rides/${id}/rating`, tokens.diya, { score: 5 })).status, 403);
    assert.equal((await call(url, 'POST', `/rides/${id}/rating`, tokens.aarav, { score: 5 })).status, 201);
    assert.equal((await call(url, 'POST', `/rides/${id}/rating`, tokens.aarav, { score: 4 })).status, 409);
  });
});

describe('Real-time updates & analytics', () => {
  test('17. SSE: a driver connected to /events is notified when a ride is requested', async () => {
    const stream = await openEventStream(url, tokens.ramesh);
    try {
      const { body } = await requestRide();
      const event = await stream.waitFor((e) => e.type === 'ride.requested');
      assert.equal(event.rideId, body.ride.id);
      // The event carries no personal data, just "something changed".
      assert.equal(event.passenger_name, undefined);
    } finally {
      stream.close();
    }
  });

  test('18. /state is filtered by role and admin analytics count correctly', async () => {
    await requestRide();
    const driverView = await call(url, 'GET', '/state', tokens.ramesh);
    assert.equal(driverView.body.openRequests.length, 1);
    assert.equal(driverView.body.rides, undefined); // drivers don't get the full ride table

    const stats = await call(url, 'GET', '/admin/analytics', tokens.admin);
    assert.equal(stats.status, 200);
    assert.equal(stats.body.totalRides, 6); // 5 seeded + 1 new
    assert.equal(stats.body.ridesByStatus.requested, 1);
    assert.equal(stats.body.completionRate, 80); // 4 completed of 5 finished
  });
});
