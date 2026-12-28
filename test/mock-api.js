// A local stand-in for the two calls the routes make, following the API reference: the key first
// (401 with none, 403 for a wrong one), then the limit (429), then the set id, the body and the set.
//   GET  /v1/sets/:set/collects  what the actors hold
//   POST /v1/sets/:set/collects  a collect: it keeps it, so a read after it shows the card
//   It counts as Pincast does: a time later than the last or earlier than the first counts, a repeat doesn't.
// Under a test key (this app's id starts test-) it refuses any actor id that doesn't start test_.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { APP, SET_ID } from '../shared/app.js'

export const MOCK_KEY = `pck_${APP.id}_mock0secret0mock0secret`
export const WRONG_KEY = `pck_${APP.id}_wrong0secret0wrong0secret`
const SET_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const CARDS = JSON.parse(readFileSync(new URL('../data/set.json', import.meta.url), 'utf8')).cards
const TEST_APP = /^test-/.test(APP.id)

const fail = (res, url, statusCode, code, fix, headers = {}) => {
  res.writeHead(statusCode, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify({ url, statusCode, statusMessage: '', message: fix, ...(code ? { data: { code, fix } } : {}) }))
}

export async function startMockApi({ holdings = {}, sets = [SET_ID], app = APP.id, limited = false } = {}) {
  const calls = []
  const held = structuredClone(holdings)
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock')
    const chunks = []
    for await (const c of req) chunks.push(c)
    const text = Buffer.concat(chunks).toString('utf8')
    let body
    try { body = text ? JSON.parse(text) : undefined } catch { body = text }
    calls.push({ method: req.method, path: url.pathname, actors: url.searchParams.getAll('actor'), key: req.headers['x-pincast-key'], body })

    const m = /^\/v1\/sets\/([^/]+)\/collects$/.exec(url.pathname)
    if (!m || (req.method !== 'GET' && req.method !== 'POST')) return fail(res, url.pathname, 404, null, 'Not found')
    const key = req.headers['x-pincast-key']
    if (!key) return fail(res, url.pathname, 401, 'key_missing', 'Send your app key in the X-Pincast-Key header.')
    if (key !== MOCK_KEY) return fail(res, url.pathname, 403, 'key_invalid', 'Send a key your app holds.')
    if (limited) return fail(res, url.pathname, 429, 'rate_limited', 'Wait, then send it again.', { 'Retry-After': '7' })
    const set = decodeURIComponent(m[1])
    if (!SET_RE.test(set)) return fail(res, url.pathname, 400, 'set_id_invalid', 'Send a set id that fits.')

    if (req.method === 'GET') {
      const actors = url.searchParams.getAll('actor')
      if (!actors.length) return fail(res, url.pathname, 400, 'field_required', 'Send actor in the query string.')
      if (actors.length > 3 || actors.some(a => a.length > 255)) return fail(res, url.pathname, 400, 'too_many_actors', 'At most three actor ids.')
      if (!sets.includes(set)) return fail(res, url.pathname, 404, 'set_not_registered', `Put the set ${set} first.`)
      const cards = actors.flatMap(a => held[a] || [])
      const counts = {}
      for (const c of cards) counts[c.type] = (counts[c.type] || 0) + 1
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ app, set, held: counts, cards }))
    }

    if (!body || typeof body !== 'object') return fail(res, url.pathname, 400, 'body_not_json', 'Send the body as JSON.')
    const actor = body.actor || {}
    if (!actor.id || !actor.source) return fail(res, url.pathname, 400, 'field_required', 'Send actor.id and actor.source.')
    if (TEST_APP && !actor.id.startsWith('test_')) return fail(res, url.pathname, 403, 'test_person_required', 'Send an actor id that starts test_.')
    if (!sets.includes(set)) return fail(res, url.pathname, 404, 'set_not_registered', `Put the set ${set} first.`)
    const card = CARDS.find(c => c.key === body.card)
    if (!card) return fail(res, url.pathname, 404, 'card_not_registered', 'Put the card first.')
    const at = body.at || new Date().toISOString()
    const list = (held[actor.id] ||= [])
    let mine = list.find(c => c.key === card.key)
    if (!mine) list.push(mine = heldCard(card.key, at, actor.source))
    if (at > mine.lastCollectedAt || at < mine.collectedAt) mine.count += 1
    if (at > mine.lastCollectedAt) mine.lastCollectedAt = at
    if (at < mine.collectedAt) mine.collectedAt = at
    const first = mine.collectedAt === at
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ collected: true, first, count: mine.count, collectedAt: mine.collectedAt, card: { key: card.key, type: card.type }, parent: null }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    calls,
    held,
    close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve) }),
  }
}

export const heldCard = (key, collectedAt = '2026-11-01T12:00:00.000Z', source = 'anonymous') => ({
  key, type: 'stop', parent: null, via: null, collectedAt, lastCollectedAt: collectedAt, count: 1, source,
})
