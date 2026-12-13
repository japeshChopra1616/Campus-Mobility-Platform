/**
 * Dashboard.jsx — the logged-in screen: top bar, the role's panel, and the map.
 * Data comes from useLiveData (GET /state + SSE). Actions go through act(), which
 * calls the API, shows a toast, and refreshes; other screens update via SSE.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useLiveData } from '../useLiveData.js';
import { useToast } from './Toasts.jsx';
import CampusMap, { MapErrorBoundary } from './CampusMap.jsx';
import PassengerPanel from './PassengerPanel.jsx';
import DriverPanel from './DriverPanel.jsx';
import AdminPanel from './AdminPanel.jsx';
import { mapFor } from './mapLayers.js';

export default function Dashboard({ session, onLogout }) {
  const { role } = session.user;
  const { data, analytics, live, refresh } = useLiveData(role);
  const toast = useToast();
  const [places, setPlaces] = useState([]);
  const [draft, setDraft] = useState({ pickup: null, drop: null, picking: null });
  const [pending, setPending] = useState(null); // key of the action in progress, to disable its button

  useEffect(() => {
    api('GET', '/places').then(({ places: list }) => {
      setPlaces(list);
      setDraft((d) => ({ ...d, pickup: d.pickup || list[0] || null, drop: d.drop || list[1] || null }));
    }).catch((err) => toast(err.message, true));
  }, [toast]);

  const act = useCallback(async (key, fn, successMessage) => {
    setPending(key);
    try {
      await fn();
      if (successMessage) toast(successMessage);
      await refresh();
    } catch (err) {
      toast(err.message, true);
    } finally {
      setPending(null);
    }
  }, [refresh, toast]);

  const onMapClick = useCallback((lat, lng) => {
    setDraft((d) => d.picking
      ? { ...d, [d.picking]: { label: `Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`, lat, lng }, picking: null }
      : d);
  }, []);

  const layers = useMemo(() => (data ? mapFor(role, data, draft) : { markers: [], lines: [] }), [role, data, draft]);
  const liveText = live.status === 'live'
    ? `● Live${live.syncMs != null ? ` · synced in ${live.syncMs} ms` : ''}`
    : live.status === 'reconnecting' ? '● Reconnecting…' : '● Connecting…';

  const panelProps = { data, act, pending, session };
  return (
    <section className="dashboard">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">◉</span> Campus Mobility</div>
        <div className="topbar-right">
          <span className={`live ${live.status === 'live' ? 'on' : live.status === 'reconnecting' ? 'off' : ''}`}
            title="Real-time connection (Server-Sent Events)">{liveText}</span>
          <span className="who">{session.user.name}<span className="role">{role}</span></span>
          <button className="btn ghost" onClick={onLogout}>Log out</button>
        </div>
      </header>
      <main className="layout">
        <aside className="panel">
          {!data ? <p className="muted">Loading…</p>
            : role === 'passenger' ? <PassengerPanel {...panelProps} places={places} draft={draft} setDraft={setDraft} />
            : role === 'driver' ? <DriverPanel {...panelProps} />
            : <AdminPanel {...panelProps} analytics={analytics} />}
        </aside>
        <MapErrorBoundary>
          <CampusMap markers={layers.markers} lines={layers.lines} onClick={onMapClick}
            hint={draft.picking ? `Click the map to set your ${draft.picking}` : null} />
        </MapErrorBoundary>
      </main>
    </section>
  );
}
