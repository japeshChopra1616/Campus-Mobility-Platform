/**
 * helpers.js — shared tools for tests and benchmarks:
 * start the server on a random port, log in, call the API, listen to SSE.
 */
const http = require('http');

// Tests use a separate database because they wipe it before each test.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL || 'postgres://campus:campus@localhost:5432/campus_mobility_test';

const { createApp } = require('../src/app');
const { resetDatabase } = require('../src/db/seed');
const { pool } = require('../src/db/pool');

/** Starts the app on a free port. Returns { baseUrl, close }. */
async function startServer() {
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve)); // port 0 = "any free port"
  const baseUrl = `http://localhost:${server.address().port}`;
  return {
    baseUrl,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

/** Calls the API. Returns { status, body }. */
async function call(baseUrl, method, path, token, body) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(baseUrl, email, password = 'password123') {
  const { status, body } = await call(baseUrl, 'POST', '/auth/login', null, { email, password });
  if (status !== 200) throw new Error(`Login failed for ${email}: ${status}`);
  return body.token;
}

/**
 * Opens an SSE connection (like the browser's EventSource) and collects events.
 * Returns { events, waitFor(predicate), close() }.
 */
function openEventStream(baseUrl, token, onEvent) {
  return new Promise((resolve, reject) => {
    const events = [];
    const waiters = [];
    const req = http.get(`${baseUrl}/api/v1/events?token=${encodeURIComponent(token)}`, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`SSE status ${res.statusCode}`));
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const line = block.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue; // heartbeat comment
          const event = { ...JSON.parse(line.slice(6)), receivedAt: performance.now() };
          events.push(event);
          if (onEvent) onEvent(event);
          for (const w of [...waiters]) if (w.predicate(event)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(event); }
          if (event.type === 'connected') resolve(stream);
        }
      });
    });
    req.on('error', reject);
    const stream = {
      events,
      waitFor: (predicate, timeoutMs = 3000) =>
        new Promise((res, rej) => {
          const found = events.find(predicate);
          if (found) return res(found);
          const timer = setTimeout(() => rej(new Error('Timed out waiting for SSE event')), timeoutMs);
          waiters.push({ predicate, resolve: (e) => { clearTimeout(timer); res(e); } });
        }),
      close: () => req.destroy(),
    };
  });
}

const PLACES = {
  library: { label: 'Central Library', lat: 29.8662, lng: 77.8955 },
  hostel: { label: 'Ganga Bhawan', lat: 29.8711, lng: 77.8941 },
  gate: { label: 'Main Gate', lat: 29.8618, lng: 77.8946 },
};

module.exports = { startServer, call, login, openEventStream, resetDatabase, pool, PLACES };
