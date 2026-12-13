/**
 * routes/state.js — GET /api/v1/state
 * Returns everything the logged-in user's dashboard needs, filtered by their role.
 */
const express = require('express');
const { authenticate } = require('../middleware/auth');
const rides = require('../services/rideService');

const router = express.Router();

router.get('/', authenticate, async (req, res) => {
  res.json(await rides.getStateFor(req.user));
});

module.exports = router;
