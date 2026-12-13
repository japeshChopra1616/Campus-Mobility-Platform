/**
 * routes/admin.js — admins only.
 *   GET   /api/v1/admin/analytics     fleet and ride statistics
 *   GET   /api/v1/admin/rides         all rides (?status=&limit=&offset=) with a total
 *   GET   /api/v1/admin/drivers       every driver with status, trips and rating
 *   POST  /api/v1/admin/drivers       onboard a driver { name, email, password, vehicle_no, lat?, lng? }
 *   PATCH /api/v1/admin/users/:id     { name?, is_active? } rename or deactivate an account
 *   POST  /api/v1/admin/places        add a campus place { label, lat, lng }
 */
const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const rides = require('../services/rideService');
const drivers = require('../services/driverService');
const users = require('../services/userService');
const places = require('../services/placeService');
const { parseId } = require('../utils/validate');
const { clientCount, broadcast } = require('../realtime/sse');

const router = express.Router();
router.use(authenticate, requireRole('admin')); // every route below is admin-only

router.get('/analytics', async (req, res) => {
  const analytics = await rides.getAnalytics();
  res.json({ ...analytics, liveConnections: clientCount() });
});

router.get('/rides', async (req, res) => {
  res.json(await rides.listAllRides(req.query));
});

router.get('/drivers', async (req, res) => {
  res.json({ drivers: await drivers.listDrivers() });
});

router.post('/drivers', async (req, res) => {
  const driver = await drivers.createDriver(req.body);
  broadcast({ type: 'driver.created', driverId: driver.id });
  res.status(201).json({ driver });
});

router.patch('/users/:id', async (req, res) => {
  const user = await users.updateUser(req.user, parseId(req.params.id), req.body);
  broadcast({ type: 'user.updated', userId: user.id });
  res.json({ user });
});

router.post('/places', async (req, res) => {
  const place = await places.createPlace(req.body);
  broadcast({ type: 'place.created', placeId: place.id });
  res.status(201).json({ place });
});

module.exports = router;
