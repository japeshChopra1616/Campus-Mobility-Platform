/**
 * app.js — builds the Express application (but does not start it).
 *
 * Kept separate from server.js so tests can create the app on a random port.
 *
 * A request travels top to bottom through this list until something responds:
 *   JSON body parser -> static files -> API routes -> 404 -> error handler
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const { errorHandler, HttpError } = require('./middleware/errorHandler');
const { pool } = require('./db/pool');

function createApp() {
  const app = express();

  app.use(express.json()); // turns a JSON request body into req.body

  // Serves the built React app (client/dist) when it exists, e.g. inside the Docker image.
  // In production on AWS the frontend is served from S3 + CloudFront instead.
  const clientDist = path.join(__dirname, '..', 'client', 'dist');
  if (fs.existsSync(clientDist)) app.use(express.static(clientDist));

  // API version 1. Versioning (/v1/) lets us change the API later without breaking old clients.
  // Health check used by Docker, the deploy pipeline and monitoring: is the API up AND can it reach the database?
  app.get('/api/v1/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: 'up' });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });
  app.use('/api/v1/auth', require('./routes/auth'));
  app.use('/api/v1/state', require('./routes/state'));
  app.use('/api/v1/places', require('./routes/places'));
  app.use('/api/v1/rides', require('./routes/rides'));
  app.use('/api/v1/drivers', require('./routes/drivers'));
  app.use('/api/v1/admin', require('./routes/admin'));
  app.use('/api/v1/events', require('./routes/events'));

  // Nothing above matched.
  app.use((req, res, next) => next(new HttpError(404, 'Not found')));

  // Must be last: catches every error thrown above.
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
