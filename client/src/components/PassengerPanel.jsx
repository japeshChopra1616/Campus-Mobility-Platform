/** Passenger: request a ride, track it live, cancel, and rate past rides. */
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ago } from '../format.js';
import { Pill, Route } from './Common.jsx';

function PlacePicker({ which, places, draft, setDraft }) {
  const current = draft[which];
  const known = current && places.some((p) => p.label === current.label);
  return (
    <label>{which === 'pickup' ? 'Pickup' : 'Drop-off'}
      <div className="row">
        <select value={current?.label || ''} onChange={(e) => setDraft({ ...draft, [which]: places.find((p) => p.label === e.target.value) })}>
          {places.map((p) => <option key={p.id} value={p.label}>{p.label}</option>)}
          {current && !known && <option value={current.label}>{current.label}</option>}
        </select>
        <button type="button" className="btn small" style={{ flex: 0 }} onClick={() => setDraft({ ...draft, picking: which })}>📍 Map</button>
      </div>
    </label>
  );
}

export default function PassengerPanel({ data, act, pending, places, draft, setDraft }) {
  const ride = data.activeRide;
  const [nearest, setNearest] = useState(null);

  // Nearest free driver to the chosen pickup point (GET /drivers/nearby).
  useEffect(() => {
    if (ride || !draft.pickup) return;
    api('GET', `/drivers/nearby?lat=${draft.pickup.lat}&lng=${draft.pickup.lng}&limit=1`)
      .then(({ drivers }) => setNearest(drivers[0] || null))
      .catch(() => setNearest(null));
  }, [ride, draft.pickup, data]);

  const step = ride ? { requested: 1, accepted: 2, in_progress: 3 }[ride.status] : 0;

  return (
    <>
      {ride ? (
        <div className="card highlight">
          <div className="card-head"><h2>Your ride</h2><Pill status={ride.status} /></div>
          <Route ride={ride} />
          <div className="steps">{[1, 2, 3, 4].map((i) => <span key={i} className={i <= step ? 'done' : ''} />)}</div>
          <div className="step-labels"><span>Requested</span><span>Accepted</span><span>On trip</span><span>Done</span></div>
          <div className="meta">{ride.driver_name ? <>Driver: <b>{ride.driver_name}</b> · {ride.vehicle_no}</> : 'Looking for a driver…'}</div>
          {['requested', 'accepted'].includes(ride.status) && (
            <div className="actions">
              <button className="btn danger" disabled={pending === 'cancel'}
                onClick={() => act('cancel', () => api('POST', `/rides/${ride.id}/status`, { action: 'cancel' }), 'Ride cancelled')}>Cancel ride</button>
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          <h2>Where to?</h2>
          <PlacePicker which="pickup" places={places} draft={draft} setDraft={setDraft} />
          <PlacePicker which="drop" places={places} draft={draft} setDraft={setDraft} />
          <button className="btn primary wide" disabled={!draft.pickup || !draft.drop || pending === 'request'}
            onClick={() => act('request', () => api('POST', '/rides', { pickup: draft.pickup, drop: draft.drop }), 'Ride requested')}>
            Request ride
          </button>
          <p className="meta">
            {data.onlineDrivers.length} driver(s) online
            {nearest && <> · nearest free: <b>{nearest.name}</b>, {nearest.distance_km} km away</>}
          </p>
        </div>
      )}

      <h3>Recent rides</h3>
      {data.history.length === 0 ? <div className="empty">No rides yet</div> : data.history.map((r) => (
        <div className="card" key={r.id}>
          <div className="card-head"><Route ride={r} /><Pill status={r.status} /></div>
          <div className="meta">{ago(r.requested_at)}{r.driver_name ? ` · ${r.driver_name}` : ''}</div>
          {r.status === 'completed' && (r.rating
            ? <div className="meta">You rated {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</div>
            : <div className="stars">{[1, 2, 3, 4, 5].map((n) => (
                <button key={n} title={`${n} star${n > 1 ? 's' : ''}`} disabled={pending === `rate-${r.id}`}
                  onClick={() => act(`rate-${r.id}`, () => api('POST', `/rides/${r.id}/rating`, { score: n }), 'Thanks for rating!')}>★</button>
              ))}</div>)}
        </div>
      ))}
    </>
  );
}
