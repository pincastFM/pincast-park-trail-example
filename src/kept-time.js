// The time of a check-in, kept until the server answers. If the answer gets lost, the next try sends the
// same time, and Pincast counts the same card, person and time once.

/** The time kept under `key` when it is younger than `limitMs`, or the time now, which it keeps. */
export function keptTime(key, limitMs) {
  const now = new Date().toISOString()
  try {
    const kept = localStorage.getItem(key)
    const at = Date.now() - Date.parse(kept) < limitMs ? kept : now
    localStorage.setItem(key, at)
    return at
  } catch {
    return now // This browser stores nothing for the page.
  }
}

/**
 * Forgets the time once the server's whole answer is here. With no answer, half of one, a 429 or a 5xx,
 * the card may be recorded or not, so the time stays for the next try.
 */
export function answered(key, res, body) {
  if (!res || !body || res.status === 429 || res.status >= 500) return
  try { localStorage.removeItem(key) } catch { /* nothing was kept */ }
}
