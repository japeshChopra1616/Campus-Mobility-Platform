/**
 * useLiveData — loads the dashboard data for the logged-in role and keeps it live.
 *
 *   1. GET /state (and /admin/analytics for admins)   -> data
 *   2. open the SSE stream                            -> on every event, repeat step 1
 *   3. on every (re)connect, repeat step 1            -> nothing is missed after a drop
 *
 * Events carry no personal data ("ride 7 changed"); /state returns only what this
 * role may see, so access control is enforced in one place on the server.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, eventsUrl } from './api.js';

export function useLiveData(role) {
  const [data, setData] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [live, setLive] = useState({ status: 'connecting', syncMs: null });
  const inFlight = useRef(null);

  const refresh = useCallback(async () => {
    // Collapse bursts of events into one fetch at a time.
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const [state, stats] = await Promise.all([
          api('GET', '/state'),
          role === 'admin' ? api('GET', '/admin/analytics') : Promise.resolve(null),
        ]);
        setData(state);
        if (stats) setAnalytics(stats);
      } finally {
        inFlight.current = null;
      }
    })();
    return inFlight.current;
  }, [role]);

  useEffect(() => {
    const events = new EventSource(eventsUrl());
    events.onopen = () => { setLive((l) => ({ ...l, status: 'live' })); refresh().catch(() => {}); };
    events.onerror = () => setLive((l) => ({ ...l, status: 'reconnecting' })); // the browser retries by itself
    events.onmessage = (msg) => {
      const event = JSON.parse(msg.data);
      if (event.type === 'connected') return;
      setLive({ status: 'live', syncMs: Math.max(0, Date.now() - event.at) });
      refresh().catch(() => {});
    };
    return () => events.close();
  }, [refresh]);

  return { data, analytics, live, refresh };
}
