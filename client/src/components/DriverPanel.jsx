/** Driver: go online/offline, share location, accept, start and complete rides. */
import { api } from '../api.js';
import { ago } from '../format.js';
import { useToast } from './Toasts.jsx';
import { Route, Pill } from './Common.jsx';

export default function DriverPanel({ data, act, pending, session }) {
  const { profile, activeRide: ride, openRequests, stats } = data;
  const toast = useToast();
  const me = session.user.id;

  const shareLocation = () => {
    if (!navigator.geolocation) return toast('Location is not available in this browser', true);
    navigator.geolocation.getCurrentPosition(
      (pos) => act('location', () => api('PATCH', `/drivers/${me}/location`, { lat: pos.coords.latitude, lng: pos.coords.longitude }), 'Location updated'),
      () => toast('Could not read your location', true)
    );
  };

  return (
    <>
      <div className="switch">
        <div>
          <strong>{profile.is_online ? 'You are online' : 'You are offline'}</strong>
          <div className="meta">{profile.vehicle_no} · {stats.trips} trips · {stats.rating ? `★ ${stats.rating}` : 'no ratings yet'}</div>
        </div>
        <button className={`btn ${profile.is_online ? '' : 'primary'}`} disabled={pending === 'availability'}
          onClick={() => act('availability', () => api('POST', `/drivers/${me}/availability`, { online: !profile.is_online }))}>
          {profile.is_online ? 'Go offline' : 'Go online'}
        </button>
      </div>
      <button className="btn small wide" onClick={shareLocation} disabled={pending === 'location'}>📍 Use my current location</button>

      {ride && (
        <div className="card highlight" style={{ marginTop: 12 }}>
          <div className="card-head"><h2>Current ride</h2><Pill status={ride.status} /></div>
          <Route ride={ride} />
          <div className="meta">Passenger: <b>{ride.passenger_name}</b></div>
          <div className="actions">
            {ride.status === 'accepted' ? (
              <>
                <button className="btn primary" disabled={!!pending}
                  onClick={() => act('start', () => api('POST', `/rides/${ride.id}/status`, { action: 'start' }), 'Trip started')}>Start trip</button>
                <button className="btn danger" disabled={!!pending}
                  onClick={() => act('cancel', () => api('POST', `/rides/${ride.id}/status`, { action: 'cancel' }), 'Ride cancelled')}>Cancel</button>
              </>
            ) : (
              <button className="btn primary" disabled={!!pending}
                onClick={() => act('complete', () => api('POST', `/rides/${ride.id}/status`, { action: 'complete' }), 'Trip completed')}>Complete trip</button>
            )}
          </div>
        </div>
      )}

      <h3>Open requests · nearest first ({openRequests.length})</h3>
      {openRequests.length === 0 ? <div className="empty">No one is waiting. New requests appear here instantly.</div>
        : openRequests.map((r) => (
          <div className="card" key={r.id}>
            <div className="card-head"><Route ride={r} /><span className="meta">{r.distance_km} km</span></div>
            <div className="meta">{r.passenger_name} · {ago(r.requested_at)}</div>
            <div className="actions">
              <button className="btn primary small" disabled={!profile.is_online || !!ride || pending === `accept-${r.id}`}
                onClick={() => act(`accept-${r.id}`, () => api('POST', `/rides/${r.id}/accept`), 'Ride accepted')}>Accept</button>
            </div>
          </div>
        ))}
      {!profile.is_online && <p className="meta">Go online to accept rides.</p>}
    </>
  );
}
