// The page's half of a check-in: ask the browser for the phone's location, then send it to the server.
// The page sends only the reading. The server decides which stop it is near, and who the guest is.

const LOCATION_ERRORS = {
  1: 'Location is off for this page. Allow it in your browser settings, then check in again.',
  2: "Your phone couldn't find where it is. Step into the open and try again.",
  3: 'Finding your location took too long. Try again.',
}

/** The phone's location as { lat, lng, accuracy }, or a thrown Error with a sentence for the page. */
export function readLocation(geolocation = globalThis.navigator?.geolocation) {
  return new Promise((resolve, reject) => {
    if (!geolocation) {
      reject(new Error("This browser can't share its location."))
      return
    }
    geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      err => reject(new Error(LOCATION_ERRORS[err?.code] || "Couldn't read your location.")),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    )
  })
}

/** Sends a reading to POST /api/found. Answers the server's body: { recorded, card, message }. */
export async function sendReading(reading) {
  let res
  try {
    res = await fetch('/api/found', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reading),
    })
  } catch {
    throw new Error("Couldn't reach this app's server. Check your connection and try again.")
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || "Couldn't check you in. Try again.")
  return body
}
