/**
 * Admin: live operations overview, fleet management (online/offline, deactivate,
 * onboard drivers), and the full ride list with a status filter.
 */
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ago, minutes } from '../format.js';
import { useToast } from './Toasts.jsx';
import { Pill } from './Common.jsx';

const STATUSES = ['requested', 'accepted', 'in_progress', 'completed', 'cancelled'];
const Kpi = ({ value, label }) => <div className="kpi"><div className="value">{value}</div><div className="label">{label}</div></div>;

export default function AdminPanel({ data, analytics, act, pending }) {
  const toast = useToast();
  const [fleet, setFleet] = useState([]);
  const [filter, setFilter] = useState('');
  const [rideList, setRideList] = useState({ rides: [], total: 0 });
  const [newDriver, setNewDriver] = useState({ name: '', email: '', password: '', vehicle_no: '' });

  // Re-load the fleet and ride list whenever live data changes (an SSE event arrived) or the filter changes.
  useEffect(() => {
    api('GET', '/admin/drivers').then((r) => setFleet(r.drivers)).catch((e) => toast(e.message, true));
  }, [data, toast]);
  useEffect(() => {
    api('GET', `/admin/rides?limit=15${filter ? `&status=${filter}` : ''}`).then(setRideList).catch((e) => toast(e.message, true));
  }, [data, filter, toast]);

  const a = analytics || data.analytics;
  const maxHour = Math.max(1, ...a.ridesByHour.map((h) => h.rides));
  const hours = Array.from({ length: 24 }, (_, h) => a.ridesByHour.find((x) => x.hour === h)?.rides || 0);
  const set = (k) => (e) => setNewDriver({ ...newDriver, [k]: e.target.value });

  const onboard = (e) => {
    e.preventDefault();
    act('onboard', async () => {
      await api('POST', '/admin/drivers', newDriver);
      setNewDriver({ name: '', email: '', password: '', vehicle_no: '' });
    }, 'Driver onboarded');
  };

  return (
    <>
      <h2>Operations overview</h2>
      <div className="kpis">
        <Kpi value={a.totalRides} label="Total rides" />
        <Kpi value={a.completionRate == null ? '—' : `${a.completionRate}%`} label="Completion rate" />
        <Kpi value={`${a.fleet.online}/${a.fleet.total}`} label={`Drivers online (${a.fleet.busy} on a trip)`} />
        <Kpi value={a.ratings.average ? `★ ${a.ratings.average}` : '—'} label={`Avg rating (${a.ratings.count})`} />
        <Kpi value={minutes(a.avgWaitSeconds)} label="Avg wait for a driver" />
        <Kpi value={analytics ? analytics.liveConnections : '—'} label="Live SSE connections" />
      </div>

      <h3>Rides by status</h3>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {STATUSES.map((s) => <span key={s} style={{ flex: 'none' }}><Pill status={s} /> <b>{a.ridesByStatus[s] || 0}</b></span>)}
      </div>

      <h3>Requests by hour of day</h3>
      <div className="bars">{hours.map((n, h) => <div key={h} style={{ height: `${(n / maxHour) * 100}%` }} title={`${h}:00 — ${n} rides`} />)}</div>
      <div className="bar-labels">{hours.map((_, h) => <span key={h}>{h % 6 === 0 ? h : ''}</span>)}</div>

      <h3>Fleet</h3>
      <table>
        <thead><tr><th>Driver</th><th>Trips</th><th>Rating</th><th /></tr></thead>
        <tbody>
          {fleet.map((d) => (
            <tr key={d.id}>
              <td><span className={`dot ${d.busy ? 'busy' : d.is_online ? 'on' : ''}`} />{d.name}{!d.is_active && <span className="meta"> (deactivated)</span>}</td>
              <td>{d.trips}</td>
              <td>{d.rating ?? '—'}</td>
              <td className="row" style={{ gap: 4 }}>
                <button className="btn small" disabled={d.busy || !d.is_active || !!pending}
                  onClick={() => act(`avail-${d.id}`, () => api('POST', `/drivers/${d.id}/availability`, { online: !d.is_online }))}>
                  {d.is_online ? 'Set offline' : 'Set online'}</button>
                <button className="btn small danger" disabled={d.busy || !!pending}
                  onClick={() => act(`active-${d.id}`, () => api('PATCH', `/admin/users/${d.id}`, { is_active: !d.is_active }),
                    d.is_active ? 'Driver deactivated' : 'Driver reactivated')}>
                  {d.is_active ? 'Deactivate' : 'Reactivate'}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Onboard a driver</h3>
      <form className="card" onSubmit={onboard}>
        <div className="row"><input placeholder="Name" value={newDriver.name} onChange={set('name')} required />
          <input placeholder="Vehicle no." value={newDriver.vehicle_no} onChange={set('vehicle_no')} required /></div>
        <div className="row"><input type="email" placeholder="Email" value={newDriver.email} onChange={set('email')} required />
          <input type="password" placeholder="Password (8+)" minLength={8} value={newDriver.password} onChange={set('password')} required /></div>
        <button className="btn primary wide" disabled={pending === 'onboard'} style={{ marginTop: 8 }}>Add driver</button>
      </form>

      <h3>Rides ({rideList.total})</h3>
      <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ marginBottom: 8 }}>
        <option value="">All statuses</option>
        {STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
      </select>
      <table>
        <thead><tr><th>#</th><th>Route</th><th>Status</th></tr></thead>
        <tbody>
          {rideList.rides.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td>{r.pickup_label} → {r.drop_label}
                <div className="meta">{r.passenger_name}{r.driver_name ? ` · ${r.driver_name}` : ''} · {ago(r.requested_at)}</div></td>
              <td><Pill status={r.status} />
                {['requested', 'accepted'].includes(r.status) && (
                  <button className="btn small danger" disabled={!!pending}
                    onClick={() => act(`cancel-${r.id}`, () => api('POST', `/rides/${r.id}/status`, { action: 'cancel' }), 'Ride cancelled')}> ✕</button>)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
