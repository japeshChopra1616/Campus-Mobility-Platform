# Campus Mobility Platform

A full-stack ride-dispatch system for campus e-rickshaws. Passengers request rides on a campus map, drivers accept and complete them, and admins run the fleet, with every screen updating live.

**Stack:** Node.js · Express 5 · PostgreSQL 16 · React 18 (Vite) · Leaflet · Server-Sent Events · Docker · GitHub Actions · AWS (EC2, RDS, ECR, S3, CloudFront)

## Highlights

- **23 REST endpoints** under `/api/v1`, with **role-based access control** for Passenger, Driver and Admin (role checks, ownership checks and role-filtered data)
- **Duplicate-booking protection:** every ride-state change is one atomic conditional `UPDATE` (e.g. *accept only if still requested*), backed by **partial unique indexes** (one active ride per passenger and per driver). A test fires **100 simultaneous accepts for one ride; exactly 1 succeeds**.
- **Real-time sync with Server-Sent Events** instead of polling: events carry no personal data; each client re-fetches only what its role may see
- **React client** with three role dashboards and a Leaflet/OpenStreetMap campus map (nearest-first dispatch using haversine distance)
- **34 automated tests** (integration, against a real PostgreSQL) with **~95% line coverage**; CI fails below 80%
- **CI/CD:** GitHub Actions runs the tests, builds the Docker image, pushes to ECR, deploys to EC2 via SSM, publishes the client to S3 + CloudFront, then smoke-tests `/api/v1/health`

## Architecture

```
Browser (React + Leaflet)
   │  HTTPS
CloudFront ──── /*        ──► S3 (built React app)
   │
   └─────────── /api/*    ──► EC2 (Docker: Node.js + Express API) ──► RDS PostgreSQL
                                   │
                                   └── SSE stream /api/v1/events (live updates)
```

Inside the API: `middleware` (JWT auth → 401, role → 403) → `routes` (thin HTTP handlers) → `services` (business rules + SQL) → PostgreSQL (constraints, partial unique indexes).

## Run locally

Requires **Node.js 20+** and **Docker Desktop**.

```bash
docker compose up -d db          # PostgreSQL (+ a separate test database)
npm install
npm start                        # API on http://localhost:3000
npm run client:dev               # React dev server on http://localhost:5173 (proxies /api to :3000)
```

Or run everything in containers: `docker compose up --build`, then open http://localhost:3000.

Demo accounts (development only, password `password123`): `aarav@campus.edu` (passenger), `ramesh@campus.edu` (driver), `admin@campus.edu` (admin). Open two browser windows as passenger and driver to watch live updates.

| Command | What it does |
|---|---|
| `npm test` | 34 integration tests (uses the `campus_mobility_test` database) |
| `npm run test:coverage` | Tests + coverage report; fails below 80% lines |
| `npm run bench:latency` | Dispatch sync time: accept → all 50 SSE clients refreshed (p50/p95) |
| `npm run bench:polling` | Request count: 2 s polling vs SSE at several event rates |
| `npm run bench:load` | k6 load test: 200 virtual users, fails if p95 ≥ 100 ms ([install k6](https://k6.io/docs/get-started/installation/)) |
| `npm run db:reset` | Wipe and re-seed the database |
| `npm run create-admin` | Create an admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` |

## Configuration

See `.env.example`. Key settings: `DATABASE_URL`, `DATABASE_SSL` / `DATABASE_CA_PATH` (TLS to RDS), `TOKEN_SECRET` (required in production), and `SEED_DEMO` (demo accounts; off in production unless set).

## API

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/health` | — | API + database health |
| POST | `/auth/login` | — | Email + password → JWT |
| POST | `/auth/register` | — | Passenger sign-up → JWT |
| GET | `/auth/me` | any | My account |
| GET | `/state` | any | Dashboard data, filtered by role |
| GET | `/events` | any | SSE stream (`?token=`) |
| GET | `/places` | any | Campus quick-pick places |
| GET | `/rides` | passenger, driver | My ride history (`?status&limit&offset`) |
| GET | `/rides/:id` | owner, driver, admin | One ride |
| POST | `/rides` | passenger | Request a ride |
| POST | `/rides/:id/accept` | driver | Accept (atomic; 409 if taken) |
| POST | `/rides/:id/status` | passenger, driver, admin | `start` / `complete` / `cancel` |
| POST | `/rides/:id/rating` | passenger | Rate 1–5 after completion |
| GET | `/drivers/nearby` | passenger, admin | Free drivers, nearest first |
| GET | `/drivers/:id` | that driver, admin | Profile + stats |
| PATCH | `/drivers/:id/location` | that driver, admin | Report position |
| POST | `/drivers/:id/availability` | that driver, admin | Go online/offline |
| GET | `/admin/analytics` | admin | Fleet and ride statistics |
| GET | `/admin/rides` | admin | All rides, filter + total |
| GET | `/admin/drivers` | admin | Fleet list |
| POST | `/admin/drivers` | admin | Onboard a driver |
| PATCH | `/admin/users/:id` | admin | Rename / deactivate a user |
| POST | `/admin/places` | admin | Add a campus place |

Status codes: `400` bad input · `401` not logged in · `403` wrong role / not yours · `404` not found · `409` conflicts with current state.

## Deployment

See [`deploy/AWS_SETUP.md`](deploy/AWS_SETUP.md) for the one-time AWS setup. After that, every merge to `main` deploys automatically through `.github/workflows/deploy.yml`.

## Project structure

```
src/            API: app.js, server.js, config.js, routes/, services/, middleware/, realtime/, db/, utils/
client/         React app (Vite): components/, useLiveData.js (SSE), api.js
test/           Integration tests (node:test) against PostgreSQL
bench/          Latency and polling benchmarks, k6 load test
deploy/         EC2 deploy script and AWS setup guide
.github/        CI and deploy workflows
```
