/**
 * load-test.k6.js — load test with k6 (https://k6.io).
 *
 * Simulates 200 concurrent users using the app: passengers loading their dashboard,
 * places, ride history and nearby drivers; drivers loading open requests and
 * reporting their location; an admin loading analytics. Each virtual user pauses
 * 1–3 s between actions, like a real person.
 *
 * Pass/fail thresholds (the run fails if either is missed):
 *   - p95 response time under 100 ms
 *   - fewer than 1% failed requests
 *
 * Run:  k6 run bench/load-test.k6.js                                  (local server)
 *       k6 run -e BASE_URL=https://your-cloudfront-domain bench/load-test.k6.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = (__ENV.BASE_URL || 'http://localhost:3000') + '/api/v1';
const VUS = Number(__ENV.VUS || 200);

export const options = {
  scenarios: {
    users: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: VUS }, // ramp up
        { duration: '1m', target: VUS },  // hold at peak
        { duration: '15s', target: 0 },   // ramp down
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<100'],
    http_req_failed: ['rate<0.01'],
  },
};

function login(email) {
  const res = http.post(`${BASE}/auth/login`, JSON.stringify({ email, password: 'password123' }),
    { headers: { 'Content-Type': 'application/json' } });
  check(res, { 'login ok': (r) => r.status === 200 });
  return res.json('token');
}

// Log in once per role before the test (password hashing is deliberately slow,
// so we don't make every virtual user log in).
export function setup() {
  return {
    passenger: login('aarav@campus.edu'),
    passenger2: login('diya@campus.edu'),
    driver: login('ramesh@campus.edu'),
    admin: login('admin@campus.edu'),
  };
}

const auth = (token) => ({ headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
const ok = (res, name) => check(res, { [`${name} 200`]: (r) => r.status === 200 });

export default function (t) {
  const roll = Math.random();
  if (roll < 0.6) {
    // Passenger (60% of users)
    const token = Math.random() < 0.5 ? t.passenger : t.passenger2;
    ok(http.get(`${BASE}/state`, auth(token)), 'passenger state');
    ok(http.get(`${BASE}/places`, auth(token)), 'places');
    ok(http.get(`${BASE}/drivers/nearby?lat=29.8649&lng=77.8966&limit=3`, auth(token)), 'nearby');
    ok(http.get(`${BASE}/rides?limit=10`, auth(token)), 'history');
  } else if (roll < 0.95) {
    // Driver (35%): dashboard + location ping (a write)
    ok(http.get(`${BASE}/state`, auth(t.driver)), 'driver state');
    const lat = 29.86 + Math.random() * 0.01;
    const lng = 77.89 + Math.random() * 0.01;
    ok(http.patch(`${BASE}/drivers/5/location`, JSON.stringify({ lat, lng }), auth(t.driver)), 'location');
  } else {
    // Admin (5%)
    ok(http.get(`${BASE}/admin/analytics`, auth(t.admin)), 'analytics');
    ok(http.get(`${BASE}/admin/rides?limit=15`, auth(t.admin)), 'admin rides');
  }
  sleep(1 + Math.random() * 2);
}
