/**
 * api.js — every call to the backend goes through api().
 * It attaches the login token, turns error responses into JavaScript errors carrying
 * the server's message, and announces an expired session so the app can log out.
 */
let token = null;
export const setToken = (t) => { token = t; };

export async function api(method, path, body) {
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && token) window.dispatchEvent(new Event('session-expired'));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

/** URL of the live event stream. EventSource cannot send headers, so the token goes in the query. */
export const eventsUrl = () => `/api/v1/events?token=${encodeURIComponent(token)}`;
