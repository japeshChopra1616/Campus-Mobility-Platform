/**
 * bench/polling-vs-sse.js — how much request traffic does SSE save compared with polling?
 *
 * Two groups of clients watch the SAME stream of ride events at the same time:
 *   • POLLING group: every client calls GET /state every 2 seconds, whether or not anything changed.
 *   • SSE group:     every client opens ONE event stream and calls GET /state only when notified.
 *
 * Meanwhile a simulated passenger + driver produce ride events (request -> accept -> start ->
 * complete -> repeat) at a fixed interval. We count the HTTP requests each group sends, and
 * also measure how STALE each group's screen is (time between a change and the client seeing it).
 *
 * The saving depends on how busy the system is: polling costs the same either way, while
 * SSE costs one request per event. So we run several event rates and print a table.
 *
 * Run:   npm run bench:polling
 *        DURATION=60 CLIENTS=20 npm run bench:polling
 * Uses the TEST database and wipes it first.
 */
const { startServer, call, login, openEventStream, resetDatabase, pool, PLACES } = require('../test/helpers');

const CLIENTS = Number(process.env.CLIENTS) || 20;       // per group
const DURATION_S = Number(process.env.DURATION) || 60;   // per scenario
const POLL_INTERVAL_S = 2;
const EVENT_INTERVALS_S = (process.env.EVENT_INTERVALS || '3,5,8,15').split(',').map(Number);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runScenario(url, tokens, eventIntervalS) {
  const users = ['aarav', 'diya', 'kabir', 'ramesh', 'suresh', 'admin'];
  let pollingRequests = 0;
  let sseRequests = 0;
  const pollTimes = Array.from({ length: CLIENTS }, () => []); // when each polling client fetched
  const eventTimes = [];
  let running = true;

  // ── SSE group ──
  const streams = [];
  for (let i = 0; i < CLIENTS; i++) {
    const token = tokens[users[i % users.length]];
    sseRequests += 2; // opening the stream + the initial page-load fetch
    await call(url, 'GET', '/state', token);
    streams.push(await openEventStream(url, token, (event) => {
      if (event.type === 'connected' || !running) return;
      sseRequests += 1; // notified -> fetch the new state once
      call(url, 'GET', '/state', token);
    }));
  }
  // One extra listener records exactly when each event happened (not counted as traffic).
  const watcher = await openEventStream(url, tokens.admin, (e) => {
    if (e.type !== 'connected' && running) eventTimes.push(performance.now());
  });

  // ── Polling group ──
  const pollers = Array.from({ length: CLIENTS }, async (_, i) => {
    const token = tokens[users[i % users.length]];
    await sleep(Math.random() * POLL_INTERVAL_S * 1000); // clients don't all start at the same instant
    while (running) {
      pollingRequests += 1;
      pollTimes[i].push(performance.now());
      call(url, 'GET', '/state', token);
      await sleep(POLL_INTERVAL_S * 1000);
    }
  });

  // ── Event generator: a passenger and a driver going through rides ──
  const generator = (async () => {
    const steps = ['request', 'accept', 'start', 'complete'];
    let rideId = null;
    for (let i = 0; running; i++) {
      const step = steps[i % 4];
      if (step === 'request') rideId = (await call(url, 'POST', '/rides', tokens.aarav, { pickup: PLACES.library, drop: PLACES.hostel })).body.ride.id;
      else if (step === 'accept') await call(url, 'POST', `/rides/${rideId}/accept`, tokens.ramesh);
      else await call(url, 'POST', `/rides/${rideId}/status`, tokens.ramesh, { action: step });
      await sleep(eventIntervalS * 1000);
    }
  })();

  // The polling group also loads the page once at the start.
  pollingRequests += CLIENTS;

  await sleep(DURATION_S * 1000);
  running = false;
  await Promise.all([...pollers, generator]);
  await sleep(300);
  streams.forEach((s) => s.close());
  watcher.close();

  // Staleness for polling: after each event, how long until each client's next poll?
  const pollDelays = [];
  for (const t of eventTimes) {
    for (const times of pollTimes) {
      const next = times.find((p) => p >= t);
      if (next !== undefined) pollDelays.push(next - t);
    }
  }
  const avg = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

  return {
    eventIntervalS,
    eventsPerMin: (eventTimes.length / DURATION_S) * 60,
    pollingRequests,
    sseRequests,
    reduction: 1 - sseRequests / pollingRequests,
    pollStalenessMs: avg(pollDelays),
  };
}

async function main() {
  console.log(`\nPolling vs SSE: ${CLIENTS} clients per group, ${DURATION_S}s per scenario, polling every ${POLL_INTERVAL_S}s\n`);
  const results = [];
  for (const interval of EVENT_INTERVALS_S) {
    await resetDatabase();
    const server = await startServer();
    const tokens = {};
    for (const u of ['aarav', 'diya', 'kabir', 'ramesh', 'suresh', 'admin']) tokens[u] = await login(server.baseUrl, `${u}@campus.edu`);
    const r = await runScenario(server.baseUrl, tokens, interval);
    results.push(r);
    console.log(`  done: one ride event every ${interval}s`);
    await server.close();
  }

  console.log('\n  Event every | Events/min | Polling reqs | SSE reqs | Traffic saved | Polling avg staleness');
  console.log('  ------------|------------|--------------|----------|---------------|----------------------');
  for (const r of results) {
    console.log(
      `  ${`${r.eventIntervalS}s`.padEnd(11)} | ${r.eventsPerMin.toFixed(1).padStart(10)} | ${String(r.pollingRequests).padStart(12)} | ` +
      `${String(r.sseRequests).padStart(8)} | ${`${(r.reduction * 100).toFixed(0)}%`.padStart(13)} | ${`${Math.round(r.pollStalenessMs)} ms`.padStart(20)}`
    );
  }
  console.log('\n  SSE clients see each change within milliseconds (see bench:latency).');
  console.log('  Polling clients see it on their NEXT poll: about half the poll interval later, on average.\n');
  await pool.end();
}

main().catch((err) => { console.error(err); process.exit(1); });
