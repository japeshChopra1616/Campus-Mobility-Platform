/**
 * config.js — every setting the app needs, in one place.
 *
 * Values come from environment variables when they are set (that's how you would
 * configure a real deployment), otherwise they fall back to local-development defaults.
 */
module.exports = {
  port: Number(process.env.PORT) || 3000,

  // Where PostgreSQL lives. Format: postgres://USER:PASSWORD@HOST:PORT/DATABASE
  databaseUrl:
    process.env.DATABASE_URL || 'postgres://campus:campus@localhost:5432/campus_mobility',

  // Managed databases such as AWS RDS require encrypted (TLS) connections.
  // DATABASE_SSL=true turns TLS on; DATABASE_CA_PATH points at the provider's CA
  // certificate bundle so the server's identity is verified too.
  databaseSsl: process.env.DATABASE_SSL === 'true',
  databaseCaPath: process.env.DATABASE_CA_PATH || null,
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX) || 10,

  // Secret key used to sign login tokens. In production this must be a long random
  // value kept out of the code. Anyone who knows it could forge tokens.
  tokenSecret: process.env.TOKEN_SECRET || 'dev-only-secret-change-me',

  // How long a login token stays valid (seconds). 8 hours = one working shift.
  tokenTtlSeconds: 8 * 60 * 60,

  // Create demo accounts (password "password123") on an empty database?
  // On by default for development; in production only when SEED_DEMO=true (e.g. a public demo site).
  seedDemo: process.env.SEED_DEMO ? process.env.SEED_DEMO === 'true' : process.env.NODE_ENV !== 'production',

  // SSE heartbeat: a tiny comment sent every 25s so proxies don't close idle connections.
  sseHeartbeatMs: 25_000,
};

// Refuse to start in production with the development secret.
if (process.env.NODE_ENV === 'production' && module.exports.tokenSecret === 'dev-only-secret-change-me') {
  throw new Error('TOKEN_SECRET must be set in production');
}
