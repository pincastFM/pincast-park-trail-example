// The page's half of a check-in, against the app's own routes: what it sends when an answer gets lost.
import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectionRoute, foundRoute } from '../server/route.js'
import { STOPS } from '../server/stops.js'
import { sendReading } from '../src/checkin.js'
import { MOCK_KEY, startMockApi } from './mock-api.js'

const reading = ({ lat, lng }) => ({ lat, lng, accuracy: 20 })
const here = reading(STOPS[0])
const realFetch = fetch

let app
let mock
let cookie
let onAnswer
let sent
beforeEach(async () => {
  const kept = new Map()
  vi.stubGlobal('localStorage', { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) })
  mock = await startMockApi()
  const env = { PINCAST_KEY: MOCK_KEY, PINCAST_API: mock.url }
  const routes = { '/api/collection': collectionRoute(env, realFetch), '/api/found': foundRoute(env, realFetch) }
  app = createServer((req, res) => routes[req.url](req, res))
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve))
  // The page's fetch: it keeps the guest cookie, as a browser does. onAnswer can lose or change an answer.
  cookie = ''
  sent = []
  onAnswer = res => res
  vi.stubGlobal('fetch', async (path, options = {}) => {
    if (path === '/api/found') sent.push(JSON.parse(options.body))
    const res = await realFetch(`http://127.0.0.1:${app.address().port}${path}`, { ...options, headers: { ...options.headers, ...(cookie && { cookie }) } })
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
    return onAnswer(res)
  })
  await fetch('/api/collection')
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await new Promise(resolve => { app.closeAllConnections(); app.close(resolve) })
  await mock.close()
})

const later = () => new Promise(resolve => setTimeout(resolve, 5))
const counts = () => Object.values(mock.held).flat().map(c => [c.key, c.count])
const lost = () => { throw new TypeError('Failed to fetch') }
const cutOff = res => new Response('{"recorded":tr', { status: res.status })

describe('a check in whose answer gets lost', () => {
  it.each([['no answer', lost], ['half an answer', cutOff]])('%s: the next try sends the same time, and the card counts once', async (_, broken) => {
    onAnswer = broken
    await expect(sendReading(here)).rejects.toThrow("Couldn't reach this app's server")
    expect(counts()).toEqual([[STOPS[0].card, 1]])
    onAnswer = res => res
    await later()
    expect(await sendReading(here)).toMatchObject({ recorded: true, first: true, count: 1 })
    expect(sent[1].at).toBe(sent[0].at)
    expect(counts()).toEqual([[STOPS[0].card, 1]])
  })

  it.each([429, 502])('a %i keeps the time too', async (status) => {
    onAnswer = () => Response.json({ error: 'Try again.' }, { status })
    await expect(sendReading(here)).rejects.toThrow('Try again.')
    onAnswer = res => res
    await later()
    await sendReading(here)
    expect(sent[1].at).toBe(sent[0].at)
    expect(counts()).toEqual([[STOPS[0].card, 1]])
  })
})

describe('a new time', () => {
  it('goes with the next check in once the server has answered, so a second visit counts', async () => {
    await sendReading(here)
    await later()
    expect(await sendReading(here)).toMatchObject({ first: false, count: 2 })
    expect(sent[1].at).not.toBe(sent[0].at)
  })

  it('follows a refusal, which records nothing', async () => {
    await expect(sendReading({ lat: 0, lng: 0, accuracy: 20 })).rejects.toThrow('Check in within 60 m of a stop')
    await later()
    await sendReading(here)
    expect(sent[1].at).not.toBe(sent[0].at)
  })

  it('is made when the kept one is ten minutes old: by then it may be another stop', async () => {
    onAnswer = lost
    await expect(sendReading(here)).rejects.toThrow()
    onAnswer = res => res
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000)
    await sendReading(reading(STOPS[1])).catch(() => {})
    expect(sent[1].at).not.toBe(sent[0].at)
  })

  it('is made on every try when the browser stores nothing', async () => {
    const refuse = () => { throw new Error('SecurityError') }
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })
    expect(await sendReading(here)).toMatchObject({ recorded: true, first: true })
  })
})
