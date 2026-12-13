/**
 * bench/latency.js — measures "dispatch synchronization" latency.
 *
 * Question it answers:
 *   "When a driver taps Accept, how long until EVERY open screen knows about it?"
 *
 * Setup: N browser-like clients hold open SSE connections (default 50).
 * Each round: a passenger requests a ride, then a driver accepts it. We start the clock
 * just before the accept request is sent and record, for each client:
 *   (a) notified  = the ride.accepted SSE event arrived
 *   (b) synced    = the client then re-fetched GET /state and has the new data
 *                   (this is what the user actually sees update on screen)
 * The time includes the HTTP request, RBAC checks, the database UPDATE, the broadcast
 * fan-out to all clients, and the follow-up fetch.
 *
 * Run:   npm run bench:latency            (defaults: 50 clients, 30 rounds)
 *        CLIENTS=100 ROUNDS=50 npm run bench:latency
 * Uses the TEST database and wipes it first.
 */
const { startServer, call, login, openEventStream, resetDatabase, pool, PLACES } = require('../test/helpers');

const CLIENTS = Number(process.env.CLIENTS) || 50;
const ROUNDS = Number(process.env.ROUNDS) || 30;

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const fmt = (ms) => `${ms.toFixed(1)} ms`;

async function main() {
  await resetDatabase();
  const server = await startServer();
  const url = server.baseUrl;

  const users = ['aarav', 'diya', 'kabir', 'ramesh', 'suresh', 'admin'];
  const tokens = Object.fromEntries(await Promise.all(users.map(async (u) => [u, await login(url, `${u}@campus.edu`)])));

  // Open N SSE connections. Each one, on ride.accepted, re-fetches its state (like the real frontend).
  let round = null; // { rideId, start, notified: [], synced: [] }
  const streams = [];
  for (let i = 0; i < CLIENTS; i++) {
    const token = tokens[users[i % users.length]];
    streams.push(await openEventStream(url, token, (event) => {
      if (!round || event.type !== 'ride.accepted' || event.rideId !== round.rideId) return;
      const r = round;
      r.notified.push(performance.now() - r.start);
      call(url, 'GET', '/state', token).then(() => r.synced.push(performance.now() - r.start));
    }));
  }

  console.log(`\nDispatch sync benchmark: ${CLIENTS} live SSE clients, ${ROUNDS} rounds\n`);
  const allNotified = [];
  const allSynced = [];
  const lastClientSynced = [];

  for (let i = 0; i < ROUNDS + 3; i++) {
    const { body } = await call(url, 'POST', '/rides', tokens.aarav, { pickup: PLACES.library, drop: PLACES.hostel });
    await new Promise((r) => setTimeout(r, 100)); // let the "requested" refreshes settle

    round = { rideId: body.ride.id, start: performance.now(), notified: [], synced: [] };
    await call(url, 'POST', `/rides/${body.ride.id}/accept`, tokens.ramesh);
    // Wait until every client has synced (or 5s).
    const deadline = Date.now() + 5000;
    while (round.synced.length < CLIENTS && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));

    if (i >= 3) { // first 3 rounds are warm-up and not counted
      allNotified.push(...round.notified);
      allSynced.push(...round.synced);
      lastClientSynced.push(Math.max(...round.synced));
    }
    round = null;
    await call(url, 'POST', `/rides/${body.ride.id}/status`, tokens.ramesh, { action: 'cancel' });
    await new Promise((r) => setTimeout(r, 100));
  }

  const row = (label, v) =>
    console.log(`${label.padEnd(42)} p50 ${fmt(percentile(v, 50)).padStart(9)}   p95 ${fmt(percentile(v, 95)).padStart(9)}   max ${fmt(Math.max(...v)).padStart(9)}`);
  row('(a) SSE event received, per client', allNotified);
  row('(b) screen data refreshed, per client', allSynced);
  row('(c) ALL clients refreshed, per accept', lastClientSynced);
  console.log(`\nSamples: ${allSynced.length} client-syncs over ${ROUNDS} accepts.`);
  console.log('Note: server, database and clients all run on this machine, so there is no real network delay.\n');

  streams.forEach((s) => s.close());
  await server.close();
  await pool.end();
}

main().catch((err) => { console.error(err); process.exit(1); });
