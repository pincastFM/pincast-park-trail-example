// The app's own check that a phone is at a trail stop. Pincast doesn't check where a person is:
// this app does, here on its server, before it records anything.
import { MAX_ACCURACY_M, RADIUS_M, STOPS } from './stops.js'

const EARTH_RADIUS_M = 6371008.8

/** The distance in metres between two points, along the earth's surface (the haversine formula). */
export function distanceM(a, b) {
  const rad = d => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

const isNumber = v => typeof v === 'number' && Number.isFinite(v)

/** The nearest stop to a point, and how far it is. */
export function nearestStop(point, stops = STOPS) {
  let best = null
  for (const stop of stops) {
    const d = distanceM(point, stop)
    if (!best || d < best.distance) best = { stop, distance: d }
  }
  return best
}

// Distances in sentences: rounded up to 10 m, so a reading refused at 61 m never reads as 60 m.
const roughly = m => (m < 1000 ? `${Math.ceil(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`)

/**
 * Checks one reading from the phone: { lat, lng, accuracy } in degrees and metres.
 * Answers { ok: true, card, distance } for a stop within the radius, or { ok: false, status, error }
 * with a sentence for the page. `titleOf` gives a card's title for those sentences.
 */
export function checkPresence(reading, titleOf = key => key) {
  const { lat, lng, accuracy } = reading && typeof reading === 'object' ? reading : {}
  if (!isNumber(lat) || !isNumber(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { ok: false, status: 400, error: 'Send the location as lat and lng in degrees.' }
  }
  if (!isNumber(accuracy) || accuracy <= 0) {
    return { ok: false, status: 400, error: 'Send how accurate the location is, in metres.' }
  }
  if (accuracy > MAX_ACCURACY_M) {
    return {
      ok: false,
      status: 403,
      error: `Your phone's location is only good to about ${roughly(accuracy)}, and a check-in needs ${MAX_ACCURACY_M} m or better. Step into the open, wait a few seconds and try again.`,
    }
  }
  const near = nearestStop({ lat, lng })
  if (!near || near.distance > RADIUS_M) {
    const where = near && near.distance < 5000
      ? `You're about ${roughly(near.distance)} from the nearest stop, ${titleOf(near.stop.card)}.`
      : "You're not near the trail."
    return { ok: false, status: 403, error: `${where} Check in within ${RADIUS_M} m of a stop.` }
  }
  return { ok: true, card: near.stop.card, distance: near.distance }
}
