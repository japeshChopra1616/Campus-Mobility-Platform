/**
 * CampusMap.jsx — the Leaflet map. Parents pass plain data ({ markers, lines });
 * this component owns the Leaflet objects and redraws whenever the data changes.
 *   markers: [{ lat, lng, kind: 'pickup'|'drop'|'driver'|'me'|'request', label }]
 *   lines:   [[{lat,lng}, {lat,lng}], ...]
 */
import { Component, useEffect, useRef } from 'react';
import L from 'leaflet';

const CAMPUS_CENTER = [29.8665, 77.8962]; // IIT Roorkee
const COLORS = { pickup: '#15803d', drop: '#b91c1c', driver: '#2563eb', me: '#0f766e', request: '#b45309' };

/** Keeps a map failure (e.g. tiles or Leaflet errors) from taking down the whole dashboard. */
export class MapErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err) { console.warn('Map failed to render:', err.message); }
  render() {
    return this.state.failed
      ? <div className="map-wrap"><div className="map-fallback">The map could not load. Everything else still works.</div></div>
      : this.props.children;
  }
}

export default function CampusMap({ markers, lines, onClick, hint }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const fitted = useRef(false);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  // Create the map once.
  useEffect(() => {
    map.current = L.map(el.current).setView(CAMPUS_CENTER, 16);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.on('click', (e) => clickRef.current?.(e.latlng.lat, e.latlng.lng));
    const resize = () => map.current.invalidateSize();
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('resize', resize); map.current.remove(); };
  }, []);

  // Redraw markers and routes whenever they change.
  useEffect(() => {
    if (!map.current || !layer.current) return;
    layer.current.clearLayers();
    for (const m of markers) {
      L.circleMarker([m.lat, m.lng], {
        radius: m.kind === 'driver' || m.kind === 'me' ? 9 : 8,
        color: '#fff', weight: 2, fillColor: COLORS[m.kind] || '#555', fillOpacity: 1,
      }).bindTooltip(m.label || m.kind).addTo(layer.current);
    }
    for (const [a, b] of lines) {
      L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: '#0f766e', weight: 3, dashArray: '6 6' }).addTo(layer.current);
    }
    // Zoom to fit the markers once, and only when the map has a real size on screen.
    const size = map.current.getSize();
    if (!fitted.current && markers.length && size.x > 0 && size.y > 0) {
      map.current.fitBounds(L.latLngBounds(markers.map((m) => [m.lat, m.lng])).pad(0.3), { maxZoom: 17 });
      fitted.current = true;
    }
  }, [markers, lines]);

  return (
    <div className="map-wrap">
      <div id="map" ref={el} />
      {hint && <div className="map-hint">{hint}</div>}
    </div>
  );
}
