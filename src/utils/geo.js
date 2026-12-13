/**
 * geo.js — distance between two points on Earth.
 *
 * The haversine formula gives the straight-line ("as the crow flies") distance between
 * two latitude/longitude points, accounting for the Earth being a sphere.
 * We use it to sort open ride requests by how close they are to a driver (dispatch).
 */
const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;

function distanceKm(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

module.exports = { distanceKm };
