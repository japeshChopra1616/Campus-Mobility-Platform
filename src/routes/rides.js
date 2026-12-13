/**
 * routes/rides.js — the ride lifecycle endpoints.
 *
 *   GET  /api/v1/rides               my ride history (?status=&limit=&offset=)
 *   GET  /api/v1/rides/:id           one ride (owner, assigned driver, admin; drivers for open requests)
 *   POST /api/v1/rides               passenger requests a ride
 *   POST /api/v1/rides/:id/accept    driver accepts
 *   POST /api/v1/rides/:id/status    { action: 'start' | 'complete' | 'cancel' }
 *   POST /api/v1/rides/:id/rating    passenger rates the driver { score: 1-5 }
 *
 * Every route has the same shape:
 *   1. middleware checks login + role (RBAC)
 *   2. rideService applies the business rules and talks to the database
 *   3. we broadcast an SSE event so every open screen updates instantly
 *   4. we send the JSON response
 */
const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const rides = require('../services/rideService');
const { broadcast } = require('../realtime/sse');

const router = express.Router();
router.use(authenticate); // every ride endpoint needs a logged-in user

router.get('/', async (req, res) => {
  res.json({ rides: await rides.listMyRides(req.user, req.query) });
});

router.get('/:id', async (req, res) => {
  res.json({ ride: await rides.getRide(req.user, rides.parseId(req.params.id)) });
});

router.post('/', requireRole('passenger'), async (req, res) => {
  const ride = await rides.requestRide(req.user.id, req.body);
  broadcast({ type: 'ride.requested', rideId: ride.id, status: ride.status });
  res.status(201).json({ ride }); // 201 = Created
});

router.post('/:id/accept', requireRole('driver'), async (req, res) => {
  const ride = await rides.acceptRide(req.user, rides.parseId(req.params.id));
  broadcast({ type: 'ride.accepted', rideId: ride.id, status: ride.status });
  res.json({ ride });
});

router.post('/:id/status', requireRole('passenger', 'driver', 'admin'), async (req, res) => {
  const ride = await rides.changeRideStatus(req.user, rides.parseId(req.params.id), req.body.action);
  broadcast({ type: `ride.${ride.status}`, rideId: ride.id, status: ride.status });
  res.json({ ride });
});

router.post('/:id/rating', requireRole('passenger'), async (req, res) => {
  const rating = await rides.rateRide(req.user, rides.parseId(req.params.id), req.body);
  broadcast({ type: 'ride.rated', rideId: rating.ride_id });
  res.status(201).json({ rating });
});

module.exports = router;
