import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import { PincastError } from '@pincast/api'
import { startMock } from '@pincast/api/mock'
import { SET_ID } from '../shared/app.js'
import { GUEST_COOKIE, actorIdFor } from '../server/guest.js'
import { collectionRoute, foundRoute, fromPincastError, readCollection, recordFound } from '../server/route.js'
import { STOPS } from '../server/stops.js'
import { MOCK_KEY, WRONG_KEY, heldCard, startMockApi } from './mock-api.js'

// Every line the routes log, so the last test can check that no key is in any of them.
const logged = []
beforeAll(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.map(String).join(' ')) })
  }
})
afterAll(() => vi.restoreAllMocks())

let mock
afterEach(async () => { if (mock) await mock.close(); mock = null })

const TOKEN = '0123456789abcdef0123456789abcdef'
const guest = { token: TOKEN, isNew: false }
const ACTOR = `test_${TOKEN}`
const live = (extra = {}) => ({ PINCAST_KEY: MOCK_KEY, PINCAST_API: mock.url, ...extra })
const heldTitles = body => body.collection.cards.filter(c => c.held).map(c => c.title)
const noNetwork = () => { throw new Error('no call should be made') }

// Points at a distance from a stop: north by `m` metres (a degree of latitude is about 111,195 m).
const footbridge = STOPS.find(s => s.card === 'stop:footbridge')
const north = (stop, m) => ({ lat: stop.lat + m / 111195, lng: stop.lng })
const at = (stop, m = 0, accuracy = 20) => ({ ...north(stop, m), accuracy, at: new Date().toISOString() })

describe('the collection with no key', () => {
  it('answers from the sample and makes no network call', async () => {
    const { status, body } = await readCollection({}, guest, noNetwork)
    expect(status).toBe(200)
    expect(body.source).toBe('sample')
    expect(body.collection.cards).toHaveLength(8)
    expect(heldTitles(body)).toEqual(['Gate Oak', 'Twin Sycamores', 'The Footbridge', 'Cold Spring'])
  })

  it('treats a blank key as no key', async () => {
    const { body } = await readCollection({ PINCAST_KEY: '   ' }, guest, noNetwork)
    expect(body.source).toBe('sample')
  })
})

describe('the collection with a key', () => {
  it("reads this guest's collects with the key in the header, as a test_ id", async () => {
    mock = await startMockApi({ holdings: { [ACTOR]: [heldCard('stop:the-overlook')] } })
    const { status, body } = await readCollection(live(), guest)
    expect(status).toBe(200)
    expect(body.source).toBe('live')
    expect(heldTitles(body)).toEqual(['The Overlook'])
    expect(mock.calls).toEqual([{ method: 'GET', path: `/v1/sets/${SET_ID}/collects`, actors: [ACTOR], key: MOCK_KEY, body: undefined }])
  })

  it('makes no call for a guest the server has just made, who holds nothing yet', async () => {
    mock = await startMockApi()
    const { status, body } = await readCollection(live(), { token: TOKEN, isNew: true })
    expect(status).toBe(200)
    expect(body.source).toBe('live')
    expect(heldTitles(body)).toEqual([])
    expect(mock.calls).toHaveLength(0)
  })

  it('refuses a key for another app before calling the API', async () => {
    mock = await startMockApi()
    const { status, body } = await readCollection(live({ PINCAST_KEY: 'pck_other-app_mock0secret0mock0secret' }), guest)
    expect(status).toBe(500)
    expect(body.error).toContain('other-app')
    expect(body.error).not.toContain('mock0secret')
    expect(mock.calls).toHaveLength(0)
  })

  it('refuses a key with the wrong shape without repeating it', async () => {
    mock = await startMockApi()
    const { status, body } = await readCollection(live({ PINCAST_KEY: 'not-a-key-at-all' }), guest)
    expect(status).toBe(500)
    expect(body.error).not.toContain('not-a-key-at-all')
    expect(mock.calls).toHaveLength(0)
  })
})

describe('when the API refuses a read', () => {
  it('403: says the key was refused', async () => {
    mock = await startMockApi()
    const { status, body } = await readCollection(live({ PINCAST_KEY: WRONG_KEY }), guest)
    expect(status).toBe(502)
    expect(body.error).toContain('refused')
  })

  it('404: says to register the set first', async () => {
    mock = await startMockApi({ sets: [] })
    const { status, body } = await readCollection(live(), guest)
    expect(status).toBe(502)
    expect(body.error).toContain('npm run setup')
  })

  it('429: passes Retry-After on, and calls once', async () => {
    mock = await startMockApi({ limited: true })
    const { status, retryAfter } = await readCollection(live(), guest)
    expect(status).toBe(429)
    expect(retryAfter).toBe('7')
    expect(mock.calls).toHaveLength(1)
  })

  it('an answer for another app is an error, not a crash', async () => {
    mock = await startMockApi({ app: 'other-app' })
    const { status, body } = await readCollection(live(), guest)
    expect(status).toBe(502)
    expect(body.error).toBeTruthy()
  })

  it('an API it cannot reach is a 502', async () => {
    const { status, body } = await readCollection({ PINCAST_KEY: MOCK_KEY, PINCAST_API: 'http://127.0.0.1:9/v1' }, guest)
    expect(status).toBe(502)
    expect(body.error).toContain('reach')
  })
})

describe('a check in with no key', () => {
  it('runs the check, says what it would record, and makes no network call', async () => {
    const { status, body } = await recordFound({}, guest, at(footbridge, 30), noNetwork)
    expect(status).toBe(200)
    expect(body.recorded).toBe(false)
    expect(body.card).toEqual({ key: 'stop:footbridge', title: 'The Footbridge' })
    expect(body.message).toBe("You're at The Footbridge. With a key, this would record The Footbridge for this phone's guest.")
  })

  it('still refuses a phone that is too far away', async () => {
    const { status, body } = await recordFound({}, guest, at(footbridge, 75), noNetwork)
    expect(status).toBe(403)
    expect(body.error).toContain('The Footbridge')
  })
})

describe('a check in with a key', () => {
  it('records the nearest stop within 60 m for this guest, as a test_ id, with the time', async () => {
    mock = await startMockApi()
    const reading = at(footbridge, 55)
    const { status, body } = await recordFound(live(), guest, reading)
    expect(status).toBe(200)
    expect(body).toMatchObject({ recorded: true, first: true, count: 1, card: { key: 'stop:footbridge', title: 'The Footbridge' } })
    expect(body.message).toBe("Found: The Footbridge. It's on your table now.")
    expect(mock.calls).toHaveLength(1)
    const call = mock.calls[0]
    expect(call).toMatchObject({ method: 'POST', path: `/v1/sets/${SET_ID}/collects`, key: MOCK_KEY })
    expect(call.body.card).toBe('stop:footbridge')
    expect(call.body.actor).toEqual({ id: ACTOR, source: 'anonymous' })
    expect(call.body.at).toBe(reading.at)
  })

  it('counts a check in sent twice with the same time once', async () => {
    mock = await startMockApi()
    const reading = at(footbridge)
    const one = await recordFound(live(), guest, reading)
    const two = await recordFound(live(), guest, { ...reading, ...north(footbridge, 9) })
    expect(two).toEqual(one)
    expect(two.body).toMatchObject({ recorded: true, first: true, count: 1 })
    expect(mock.calls).toHaveLength(2)
  })

  it('refuses a missing, old or future time instead of filling one in', async () => {
    mock = await startMockApi()
    const fromNow = min => new Date(Date.now() + min * 60_000).toISOString()
    for (const time of [undefined, null, '', 'soon', 7, fromNow(-24 * 60 - 1), fromNow(6)]) {
      const { status, body } = await recordFound(live(), guest, { ...at(footbridge), at: time })
      expect(status, String(time)).toBe(400)
      expect(body.error).toContain("Check this phone's clock")
    }
    expect(mock.calls).toHaveLength(0)
    for (const time of [fromNow(-23 * 60), fromNow(4)]) {
      expect((await recordFound(live(), guest, { ...at(footbridge), at: time })).status).toBe(200)
    }
  })

  it('sends no location to Pincast: only the card, the actor and the time', async () => {
    mock = await startMockApi()
    await recordFound(live(), guest, at(footbridge, 10))
    expect(Object.keys(mock.calls[0].body).sort()).toEqual(['actor', 'at', 'card'])
  })

  it('says how many times on a second check in at the same stop', async () => {
    mock = await startMockApi()
    await recordFound(live(), guest, { ...at(footbridge), at: new Date(Date.now() - 60_000).toISOString() })
    const { body } = await recordFound(live(), guest, at(footbridge, 5))
    expect(body).toMatchObject({ recorded: true, first: false, count: 2 })
    expect(body.message).toBe("Found: The Footbridge again. You've checked in here 2 times.")
  })

  it('records nothing outside the radius, and calls nothing', async () => {
    mock = await startMockApi()
    const { status, body } = await recordFound(live(), guest, at(footbridge, 61))
    expect(status).toBe(403)
    expect(body.error).toBe("You're about 70 m from the nearest stop, The Footbridge. Check in within 60 m of a stop.")
    expect(mock.calls).toHaveLength(0)
  })

  it('records nothing when the reading is not accurate enough, even right at a stop', async () => {
    mock = await startMockApi()
    const { status, body } = await recordFound(live(), guest, at(footbridge, 0, 101))
    expect(status).toBe(403)
    expect(body.error).toContain('100 m or better')
    expect(mock.calls).toHaveLength(0)
  })

  it('passes a 429 on with its Retry-After, after one call', async () => {
    mock = await startMockApi({ limited: true })
    const { status, retryAfter, body } = await recordFound(live(), guest, at(footbridge))
    expect(status).toBe(429)
    expect(retryAfter).toBe('7')
    expect(body.error).toContain('Wait')
    expect(mock.calls).toHaveLength(1)
  })

  it('says to run setup when the set is not registered', async () => {
    mock = await startMockApi({ sets: [] })
    const { status, body } = await recordFound(live(), guest, at(footbridge))
    expect(status).toBe(502)
    expect(body.error).toContain('npm run setup')
  })

  it('says the key was refused, without repeating it', async () => {
    mock = await startMockApi()
    const { status, body } = await recordFound(live({ PINCAST_KEY: WRONG_KEY }), guest, at(footbridge))
    expect(status).toBe(502)
    expect(body.error).toContain('refused')
    expect(JSON.stringify(body)).not.toContain(WRONG_KEY)
  })
})

describe('refusals, by code', () => {
  const refused = (status, code, extra = {}) => fromPincastError(new PincastError({ status, code, ...extra }))

  it('maps each code to a status and a sentence', () => {
    expect(refused(409, 'card_retired')).toMatchObject({ status: 409, body: { error: expect.stringContaining('retired') } })
    expect(refused(409, 'actor_signed_in').status).toBe(409)
    expect(refused(404, 'card_not_registered').body.error).toContain('npm run setup')
    expect(refused(403, 'key_expired').body.error).toContain('refused this key')
    expect(refused(409, 'test_limit_reached').body.error).toContain('Claim it')
    expect(refused(429, 'quota_exceeded', { retryAfter: 120 })).toMatchObject({ status: 429, retryAfter: '120' })
    expect(refused(418, null)).toMatchObject({ status: 502, body: { error: 'The Pincast API answered 418.' } })
    expect(refused(null, null)).toMatchObject({ status: 502, body: { error: "Couldn't reach the Pincast API." } })
  })
})

describe('the actor id', () => {
  it('is test_ and the token under a test key, and the token itself under a live key', () => {
    expect(actorIdFor(TOKEN, MOCK_KEY)).toBe(`test_${TOKEN}`)
    expect(actorIdFor(TOKEN, 'pck_harbor-parks_mock0secret0mock0secret')).toBe(TOKEN)
  })
})

describe('the collect fits the API file', () => {
  it("@pincast/api's mock takes the body the route sends", async () => {
    const api = await startMock({ key: MOCK_KEY })
    try {
      const { status, body } = await recordFound({ PINCAST_KEY: MOCK_KEY, PINCAST_API: api.url }, guest, at(footbridge))
      expect(status).toBe(200)
      expect(body.recorded).toBe(true)
      const [req] = api.requests
      expect(req.operationId).toBe('postCollect')
      expect(req.path).toBe(`/sets/${SET_ID}/collects`)
      expect(req.headers['idempotency-key']).toBeTruthy()
      expect(req.body).toMatchObject({ card: 'stop:footbridge', actor: { id: ACTOR, source: 'anonymous' } })
    } finally {
      await api.close()
    }
  })
})

describe('the routes over HTTP', () => {
  const serve = async (handler) => {
    const server = createServer(handler)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(resolve => server.close(resolve)) }
  }
  const post = (url, body, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const cookieOf = res => res.headers.get('set-cookie')
  const tokenOf = res => new RegExp(`${GUEST_COOKIE}=([a-f0-9]{32})`).exec(cookieOf(res) || '')?.[1]

  it('answers GET with JSON that is not cached', async () => {
    const s = await serve(collectionRoute({}))
    const res = await fetch(s.url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await res.json()).source).toBe('sample')
    await s.close()
  })

  it('gives a new device a guest cookie: random, httpOnly, SameSite=Lax, and not Secure over http', async () => {
    const s = await serve(collectionRoute({}))
    const one = await fetch(s.url)
    const two = await fetch(s.url)
    const cookie = cookieOf(one)
    expect(cookie).toMatch(new RegExp(`^${GUEST_COOKIE}=[a-f0-9]{32}; `))
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Path=/')
    expect(cookie).not.toContain('Secure')
    expect(tokenOf(one)).not.toBe(tokenOf(two))
    await s.close()
  })

  it('marks the cookie Secure behind an https proxy', async () => {
    const s = await serve(collectionRoute({}))
    const res = await fetch(s.url, { headers: { 'X-Forwarded-Proto': 'https' } })
    expect(cookieOf(res)).toContain('; Secure')
    await s.close()
  })

  it('keeps the guest it made: no new cookie when the device sends its own back', async () => {
    const s = await serve(collectionRoute({}))
    const res = await fetch(s.url, { headers: { Cookie: `${GUEST_COOKIE}=${TOKEN}` } })
    expect(cookieOf(res)).toBeNull()
    await s.close()
  })

  it('takes no person from the browser: not from the query, the body, a header or a made-up cookie', async () => {
    mock = await startMockApi({ holdings: { [ACTOR]: [heldCard('stop:gate-oak')], test_someone_else: [heldCard('stop:the-overlook')] } })
    const read = await serve(collectionRoute(live()))
    const body = await (await fetch(`${read.url}?actor=test_someone_else`, { headers: { Cookie: `${GUEST_COOKIE}=${TOKEN}`, 'X-Pincast-Actor': 'test_someone_else' } })).json()
    expect(heldTitles(body)).toEqual(['Gate Oak'])
    expect(mock.calls[0].actors).toEqual([ACTOR])

    const found = await serve(foundRoute(live()))
    const res = await post(found.url, { ...at(footbridge), actor: { id: 'test_someone_else', source: 'logto' }, person: 'test_someone_else', card: 'stop:the-overlook' }, { Cookie: `${GUEST_COOKIE}=${TOKEN}` })
    expect(res.status).toBe(200)
    expect(mock.calls[1].body.actor).toEqual({ id: ACTOR, source: 'anonymous' })
    expect(mock.calls[1].body.card).toBe('stop:footbridge')

    await read.close()
    await found.close()
  })

  it('never makes a guest for a check in, and refuses a cookie this server did not make', async () => {
    mock = await startMockApi()
    const found = await serve(foundRoute(live()))
    for (const cookie of ['', `${GUEST_COOKIE}=test_someone_else`]) {
      const res = await post(found.url, at(footbridge), { Cookie: cookie })
      expect(res.status).toBe(409)
      expect(cookieOf(res)).toBeNull()
      expect((await res.json()).error).toContain('reload the page')
    }
    expect(mock.calls).toHaveLength(0)
    await found.close()
  })

  it('a check in, then a read, shows the new card on the table', async () => {
    mock = await startMockApi()
    const found = await serve(foundRoute(live()))
    const read = await serve(collectionRoute(live()))
    const token = tokenOf(await fetch(read.url))
    const first = await post(found.url, at(footbridge), { Cookie: `${GUEST_COOKIE}=${token}` })
    expect((await first.json()).recorded).toBe(true)
    const body = await (await fetch(read.url, { headers: { Cookie: `${GUEST_COOKIE}=${token}` } })).json()
    expect(heldTitles(body)).toEqual(['The Footbridge'])
    await found.close()
    await read.close()
  })

  it('takes POST with JSON only on /api/found', async () => {
    const s = await serve(foundRoute({}))
    const get = await fetch(s.url)
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    const form = await fetch(s.url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'lat=0&lng=0&accuracy=5' })
    expect(form.status).toBe(415)
    expect((await post(s.url, '{not json')).status).toBe(400)
    expect((await post(s.url, { lat: 0, lng: 0, accuracy: 5, pad: 'x'.repeat(5000) })).status).toBe(413)
    const missing = await post(s.url, { lat: footbridge.lat })
    expect(missing.status).toBe(400)
    expect((await missing.json()).error).toBeTruthy()
    await s.close()
  })

  it('refuses anything but GET and HEAD on /api/collection', async () => {
    const s = await serve(collectionRoute({}))
    const res = await fetch(s.url, { method: 'POST' })
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('GET, HEAD')
    await s.close()
  })

  it('passes Retry-After on to the page', async () => {
    mock = await startMockApi({ limited: true })
    const s = await serve(foundRoute(live()))
    const res = await post(s.url, at(footbridge), { Cookie: `${GUEST_COOKIE}=${TOKEN}` })
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('7')
    await s.close()
  })
})

describe('the key', () => {
  it('never appears in an answer or a log line', async () => {
    mock = await startMockApi({ holdings: { [ACTOR]: [heldCard('stop:gate-oak')] } })
    const answers = [
      await readCollection(live(), guest),
      await readCollection(live({ PINCAST_KEY: WRONG_KEY }), guest),
      await recordFound(live(), guest, at(footbridge)),
      await recordFound(live({ PINCAST_KEY: WRONG_KEY }), guest, at(footbridge)),
      await recordFound(live({ PINCAST_API: 'http://127.0.0.1:9/v1' }), guest, at(footbridge)),
    ]
    await mock.close()
    mock = await startMockApi({ limited: true })
    answers.push(await recordFound(live(), guest, at(footbridge)))
    const text = JSON.stringify(answers) + logged.join('\n')
    expect(logged.length).toBeGreaterThan(0)
    for (const secret of [MOCK_KEY, WRONG_KEY, 'mock0secret', 'wrong0secret']) expect(text).not.toContain(secret)
  })
})
