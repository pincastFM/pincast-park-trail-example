// The app's two API routes. This is the one file the running app reads the key in.
//   GET  /api/collection  this device's guest's cards, as the collection the table draws
//   POST /api/found       a phone's location and the time: the presence check, then the collect
import { Pincast, PincastError, keyInfo } from '@pincast/api'
import { APP, SET_ID } from '../shared/app.js'
import { actorIdFor, guestFor, readGuest } from './guest.js'
import { sampleCollects, titleOf, toCollection } from './collection.js'
import { checkPresence } from './presence.js'

const TIMEOUT_MS = 8000
const MAX_BODY_BYTES = 4096
const FIVE_MINUTES = 5 * 60 * 1000
const ONE_DAY = 24 * 60 * 60 * 1000

const UNREADABLE = 'The Pincast API sent an answer this app could not read.'
const KEY_REFUSED = 'The Pincast API refused this key. Check PINCAST_KEY.'
const TOO_MANY = 'Too many calls to the Pincast API. Wait a moment and try again.'

// What the page shows when Pincast refuses a call, by the error's code. The code stays the same from
// release to release; the API's own message may be worded better later, so the app never reads it.
const SAYS = {
  key_missing: 'The Pincast API got no key.',
  set_not_registered: `Set ${SET_ID} isn't registered for this app yet. Run npm run setup.`,
  card_not_registered: "This stop's card isn't in the set on Pincast yet. Run npm run setup.",
  card_retired: "This stop's card is retired, so it takes no new collects.",
  actor_signed_in: 'This guest id holds cards as a signed-in person, so a guest collect is refused.',
  test_person_required: 'A test key writes only for test people, whose ids start with test_.',
  test_limit_reached: 'This test app is full. Claim it to raise its limits.',
  rate_limited: TOO_MANY,
  quota_exceeded: 'This app has made all its Pincast calls for today. Try again after midnight UTC.',
}
// For a refusal that carries no code this app knows.
const BY_STATUS = { 401: SAYS.key_missing, 403: KEY_REFUSED, 404: SAYS.set_not_registered }
// Refusals about this collect itself, not the app's setup: the page gets Pincast's 409.
const CONFLICT = new Set(['card_retired', 'actor_signed_in'])

/**
 * A failed Pincast call as the route's answer: { status, body, retryAfter? }. A 429 keeps its status
 * and passes Retry-After on, a retired card or a signed-in guest id is a 409, and every other refusal
 * is a 502, each with one sentence. The log line names the call, the status and the code, and nothing else.
 */
export function fromPincastError(err) {
  if (!(err instanceof PincastError)) return { status: 502, body: { error: UNREADABLE } }
  console.warn(`Pincast ${err.operation || 'call'}: ${err.status ?? 'no answer'}${err.code ? ` ${err.code}` : ''}`)
  if (err.status === 429 || err.code === 'rate_limited' || err.code === 'quota_exceeded') {
    const retryAfter = err.retryAfter == null ? undefined : String(err.retryAfter)
    return { status: 429, retryAfter, body: { error: SAYS[err.code] || TOO_MANY } }
  }
  if (err.status == null && !err.code) return { status: 502, body: { error: "Couldn't reach the Pincast API." } }
  const error = SAYS[err.code] || (err.code?.startsWith('key_') ? KEY_REFUSED : null)
    || BY_STATUS[err.status] || `The Pincast API answered ${err.status}.`
  return { status: CONFLICT.has(err.code) ? 409 : 502, body: { error } }
}

/**
 * The key from the server's settings: { key } (null with none), or { refusal } when it is not a key
 * or is for another app than APP.id. Neither sentence repeats the key's secret.
 */
function keyFrom(env) {
  const key = (env.PINCAST_KEY || '').trim()
  if (!key) return { key: null }
  const info = keyInfo(key)
  if (!info) {
    return { refusal: { status: 500, body: { error: "This key doesn't have the shape pck_<app id>_<secret>. Check PINCAST_KEY." } } }
  }
  if (info.app !== APP.id) {
    return { refusal: { status: 500, body: { error: `This key is for the app ${info.app}. Set APP.id in shared/app.js to your app's id.` } } }
  }
  return { key }
}

// The client makes no retries of its own: a 429 goes back to the page at once, with its Retry-After.
const pincastFor = (env, key, fetchImpl) => new Pincast({
  key,
  baseUrl: (env.PINCAST_API || '').trim() || undefined,
  retries: 0,
  timeoutMs: TIMEOUT_MS,
  ...(fetchImpl ? { fetch: fetchImpl } : {}),
})

/**
 * What GET /api/collection answers: { status, body, retryAfter? }. `guest` is this device's guest,
 * { token, isNew }, from its cookie. With no key it answers from the sample and makes no call.
 */
export async function readCollection(env = process.env, guest = null, fetchImpl) {
  const { key, refusal } = keyFrom(env)
  if (refusal) return refusal
  if (!key) return { status: 200, body: { source: 'sample', collection: toCollection(sampleCollects) } }

  // A guest the server has just made holds nothing yet, so there is nothing to ask Pincast.
  if (!guest?.token || guest.isNew) return { status: 200, body: { source: 'live', collection: toCollection(null) } }

  let collects
  try {
    collects = await pincastFor(env, key, fetchImpl).getCollects(SET_ID, { actor: actorIdFor(guest.token, key) })
  } catch (err) {
    return fromPincastError(err)
  }
  try {
    return { status: 200, body: { source: 'live', collection: toCollection(collects) } }
  } catch {
    return { status: 502, body: { error: UNREADABLE } }
  }
}

/**
 * What POST /api/found answers: { status, body, retryAfter? }. `reading` is the page's JSON body,
 * { lat, lng, accuracy, at }, and nothing else in it is read. The server checks the reading against its
 * own stops, then records that stop's card for this device's guest. With no key it says what it would record.
 */
export async function recordFound(env = process.env, guest = null, reading = null, fetchImpl) {
  const { key, refusal } = keyFrom(env)
  if (refusal) return refusal

  const check = checkPresence(reading, titleOf)
  if (!check.ok) return { status: check.status, body: { error: check.error } }
  const card = { key: check.card, title: titleOf(check.card) }

  // The page makes `at` once and sends the same one when it tries again, because Pincast counts the same card,
  // person and time once. Never fill in a missing time here: each try would get a new one and count again.
  const at = Date.parse(reading.at)
  const age = Date.now() - at
  if (!(age >= -FIVE_MINUTES && age <= ONE_DAY)) {
    return { status: 400, body: { error: "This check-in's time is missing, over a day old or ahead of now. Check this phone's clock, then check in again." } }
  }

  if (!key) {
    const message = `You're at ${card.title}. With a key, this would record ${card.title} for this phone's guest.`
    return { status: 200, body: { recorded: false, card, message } }
  }
  // Only GET /api/collection makes a guest. If this route made one and its answer got lost, the next try
  // would come from a second person.
  if (!guest?.token) return { status: 409, body: { error: 'This phone has no guest yet. Allow cookies, reload the page and check in again.' } }

  let answer
  try {
    answer = await pincastFor(env, key, fetchImpl).postCollect(SET_ID, {
      card: card.key,
      actor: { id: actorIdFor(guest.token, key), source: 'anonymous' },
      at: new Date(at).toISOString(),
    })
  } catch (err) {
    return fromPincastError(err)
  }
  const first = answer?.first === true
  const count = Number.isInteger(answer?.count) ? answer.count : null
  const message = first || !count
    ? `Found: ${card.title}. It's on your table now.`
    : `Found: ${card.title} again. You've checked in here ${count} times.`
  return { status: 200, body: { recorded: true, card, first, count, message } }
}

// The request's body as text. Past MAX_BODY_BYTES it reads on to the end and keeps nothing, so the
// 413 still reaches the page.
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size <= MAX_BODY_BYTES) chunks.push(chunk)
    })
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) reject(Object.assign(new Error('body too large'), { tooLarge: true }))
      else resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

function json(res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
}

function send(res, { status, body, retryAfter }, head = false) {
  res.statusCode = status
  if (retryAfter) res.setHeader('Retry-After', retryAfter)
  res.end(head ? undefined : JSON.stringify(body))
}

/** GET /api/collection as Node middleware: Vite mounts it in dev, server/index.js in production. */
export function collectionRoute(env = process.env, fetchImpl) {
  return async (req, res) => {
    json(res)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD')
      return send(res, { status: 405, body: { error: 'Use GET.' } })
    }
    const guest = guestFor(req, res)
    send(res, await readCollection(env, guest, fetchImpl), req.method === 'HEAD')
  }
}

/** POST /api/found as Node middleware. It takes JSON only, which a plain form on another site can't send. */
export function foundRoute(env = process.env, fetchImpl) {
  return async (req, res) => {
    json(res)
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(res, { status: 405, body: { error: 'Use POST.' } })
    }
    if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) {
      return send(res, { status: 415, body: { error: 'Send the location as JSON.' } })
    }
    let reading
    try {
      reading = JSON.parse(await readBody(req))
    } catch (err) {
      if (err?.tooLarge) return send(res, { status: 413, body: { error: 'Send only the location.' } })
      return send(res, { status: 400, body: { error: 'Send the location as JSON.' } })
    }
    send(res, await recordFound(env, { token: readGuest(req) }, reading, fetchImpl))
  }
}
