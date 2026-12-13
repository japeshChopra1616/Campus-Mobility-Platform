/** Decides what each role sees on the map: plain data for CampusMap to draw. */
import { ACTIVE } from '../format.js';

const pt = (lat, lng) => ({ lat, lng });

export function mapFor(role, data, draft) {
  if (role === 'passenger') {
    const ride = data.activeRide;
    const a = ride ? pt(ride.pickup_lat, ride.pickup_lng) : draft.pickup;
    const b = ride ? pt(ride.drop_lat, ride.drop_lng) : draft.drop;
    const markers = [];
    if (a) markers.push({ ...a, kind: 'pickup', label: `Pickup: ${ride ? ride.pickup_label : a.label}` });
    if (b) markers.push({ ...b, kind: 'drop', label: `Drop-off: ${ride ? ride.drop_label : b.label}` });
    if (ride?.driver_lat) markers.push({ lat: ride.driver_lat, lng: ride.driver_lng, kind: 'driver', label: `Your driver: ${ride.driver_name}` });
    else data.onlineDrivers.forEach((d) => markers.push({ ...pt(d.lat, d.lng), kind: 'driver', label: 'Available driver' }));
    return { markers, lines: a && b ? [[a, b]] : [] };
  }
  if (role === 'driver') {
    const { profile, activeRide: ride, openRequests } = data;
    const markers = [{ lat: profile.lat, lng: profile.lng, kind: 'me', label: 'You' }];
    const lines = [];
    if (ride) {
      markers.push({ lat: ride.pickup_lat, lng: ride.pickup_lng, kind: 'pickup', label: `Pickup: ${ride.pickup_label}` });
      markers.push({ lat: ride.drop_lat, lng: ride.drop_lng, kind: 'drop', label: `Drop-off: ${ride.drop_label}` });
      lines.push([pt(ride.pickup_lat, ride.pickup_lng), pt(ride.drop_lat, ride.drop_lng)]);
    } else {
      openRequests.forEach((r) => markers.push({ lat: r.pickup_lat, lng: r.pickup_lng, kind: 'request', label: `${r.passenger_name} → ${r.drop_label}` }));
    }
    return { markers, lines };
  }
  // admin
  const markers = data.drivers.filter((d) => d.is_online).map((d) => ({ lat: d.lat, lng: d.lng, kind: 'driver', label: `${d.name}${d.busy ? ' (on trip)' : ''}` }));
  const lines = [];
  data.rides.filter((r) => ACTIVE.includes(r.status)).forEach((r) => {
    markers.push({ lat: r.pickup_lat, lng: r.pickup_lng, kind: 'pickup', label: `#${r.id} pickup: ${r.pickup_label}` });
    markers.push({ lat: r.drop_lat, lng: r.drop_lng, kind: 'drop', label: `#${r.id} drop-off: ${r.drop_label}` });
    lines.push([pt(r.pickup_lat, r.pickup_lng), pt(r.drop_lat, r.drop_lng)]);
  });
  return { markers, lines };
}
