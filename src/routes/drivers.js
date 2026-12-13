/**
 * routes/drivers.js
 *   GET   /api/v1/drivers/nearby?lat=&lng=&limit=   free online drivers, nearest first (passenger, admin)
 *   GET   /api/v1/drivers/:id                       driver profile + stats (that driver, admin)
 *   PATCH /api/v1/drivers/:id/location              { lat, lng } (that driver, admin)
 *   POST  /api/v1/drivers/:id/availability          { online: true|false } (that driver, admin)
 */
const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const rides = require('../services/rideService');
const drivers = require('../services/driverService');
const { parseId } = require('../utils/validate');
const { broadcast } = require('../realtime/sse');

const router = express.Router();
router.use(authenticate);

// Must come before '/:id', or Express would treat "nearby" as an id.
router.get('/nearby', requireRole('passenger', 'admin'), async (req, res) => {
  res.json({ drivers: await drivers.listNearby(req.query) });
});

router.get('/:id', requireRole('driver', 'admin'), async (req, res) => {
  res.json({ driver: await drivers.getDriver(req.user, parseId(req.params.id)) });
});

router.patch('/:id/location', requireRole('driver', 'admin'), async (req, res) => {
  const driver = await drivers.updateLocation(req.user, parseId(req.params.id), req.body);
  broadcast({ type: 'driver.location', driverId: driver.user_id });
  res.json({ driver });
});

router.post('/:id/availability', requireRole('driver', 'admin'), async (req, res) => {
  const driver = await rides.setAvailability(req.user, parseId(req.params.id), req.body);
  broadcast({ type: 'driver.availability', driverId: driver.user_id, online: driver.is_online });
  res.json({ driver });
});

module.exports = router;
