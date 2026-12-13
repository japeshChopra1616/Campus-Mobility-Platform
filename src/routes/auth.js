/**
 * routes/auth.js
 *   POST /api/v1/auth/login      email + password -> signed token
 *   POST /api/v1/auth/register   passenger self sign-up -> signed token
 *   GET  /api/v1/auth/me         the logged-in user's account
 */
const express = require('express');
const { query } = require('../db/pool');
const { verifyPassword } = require('../utils/password');
const { createToken } = require('../utils/token');
const { HttpError } = require('../middleware/errorHandler');
const { authenticate } = require('../middleware/auth');
const users = require('../services/userService');

const router = express.Router();

router.post('/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || !password) throw new HttpError(400, 'Email and password are required');

  const [user] = await query('SELECT id, name, role, password_hash, is_active FROM users WHERE email = $1', [email]);

  // Same message whether the email or the password was wrong,
  // so attackers can't discover which emails have accounts.
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'Wrong email or password');
  }
  if (!user.is_active) throw new HttpError(403, 'This account has been deactivated');

  res.json({ token: createToken(user), user: { id: user.id, name: user.name, role: user.role } });
});

router.post('/register', async (req, res) => {
  const user = await users.registerPassenger(req.body);
  res.status(201).json({ token: createToken(user), user: { id: user.id, name: user.name, role: user.role } });
});

router.get('/me', authenticate, async (req, res) => {
  res.json({ user: await users.getUser(req.user.id) });
});

module.exports = router;
