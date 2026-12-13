/**
 * sse.js — the Server-Sent Events (SSE) broadcast engine.
 *
 * SSE = the browser opens ONE long-lived HTTP request, and the server keeps it open and
 * writes a message down it whenever something happens. Messages look like:
 *
 *     data: {"type":"ride.accepted","rideId":7}\n\n
 *
 * We keep every open connection in a Set. broadcast() writes to all of them.
 *
 * DESIGN CHOICE ("notify, then fetch"): events contain NO private data, just "ride 7 changed".
 * Each browser then calls GET /api/v1/state, which returns only what ITS role may see.
 * So RBAC is enforced in one place and a passenger never receives other people's details.
 */
const config = require('../config');

const clients = new Set(); // each item: { res, user }

/** Called by GET /api/v1/events: registers a browser as a listener. */
function addClient(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream', // tells the browser "this is an SSE stream"
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // stops nginx-style proxies from buffering messages
  });
  // `retry` tells the browser how long to wait before reconnecting if the connection drops.
  res.write(`retry: 3000\ndata: ${JSON.stringify({ type: 'connected', at: Date.now() })}\n\n`);

  const client = { res, user: req.user };
  clients.add(client);

  // Heartbeat: lines starting with ":" are comments, ignored by the browser,
  // but they stop proxies/load balancers from closing a quiet connection.
  const heartbeat = setInterval(() => res.write(': ping\n\n'), config.sseHeartbeatMs);

  // When the tab closes, clean up so we don't leak memory.
  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(client);
  });
}

/** Send an event to every connected browser. */
function broadcast(event) {
  const message = `data: ${JSON.stringify({ ...event, at: Date.now() })}\n\n`;
  for (const { res } of clients) res.write(message);
}

const clientCount = () => clients.size;

module.exports = { addClient, broadcast, clientCount };
