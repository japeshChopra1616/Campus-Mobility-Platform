/**
 * routes/places.js — GET /api/v1/places : campus quick-pick places (any logged-in user).
 * Admins add places through POST /api/v1/admin/places.
 */
const express = require('express');
const { authenticate } = require('../middleware/auth');
const places = require('../services/placeService');

const router = express.Router();

router.get('/', authenticate, async (req, res) => {
  res.json({ places: await places.listPlaces() });
});

module.exports = router;
