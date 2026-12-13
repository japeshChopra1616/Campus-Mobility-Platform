/**
 * routes/events.js — GET /api/v1/events?token=...
 * Opens the Server-Sent Events stream. The connection stays open; see realtime/sse.js.
 */
const express = require('express');
const { authenticate } = require('../middleware/auth');
const { addClient } = require('../realtime/sse');

const router = express.Router();

router.get('/', authenticate, (req, res) => addClient(req, res));

module.exports = router;
