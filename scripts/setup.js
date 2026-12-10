// npm run setup: makes this copy live, in one command.
//
// With no PINCAST_KEY in .env, it asks Pincast for a test app once (no account needed), saves the key
// in .env (only your account can read it, and git ignores it), puts the test app's id in shared/app.js
// and the goldens, and prints the claim link and the day the test app ends. Each such call makes a new
// app, so once .env holds a key, setup never asks again.
// Then, with a key, it registers the set in data/set.json with PUT /v1/sets/:set.
// It never prints the key, and it refuses a key for another app than the one shared/app.js names.
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'
import { Pincast, PincastError, keyInfo } from '@pincast/api'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TEST_APP_NAME = 'Hollow Creek Trail'
const APP_ID_RE = /(export const APP = \{ id: ')([^']*)(')/
const SET_ID_RE = /export const SET_ID = '([^']+)'/

/** The settings in root/.env, or {} with no file. */
export function readEnvFile(root) {
  const path = join(root, '.env')
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}
}

/** The app id and set id that root/shared/app.js names. */
function readApp(root) {
  const text = readFileSync(join(root, 'shared', 'app.js'), 'utf8')
  const id = APP_ID_RE.exec(text)?.[2]
  const setId = SET_ID_RE.exec(text)?.[1]
  if (!id || !setId) throw new Error("shared/app.js doesn't name APP.id and SET_ID the way setup reads them.")
  return { id, setId }
}

/** Puts an app id in shared/app.js and in the goldens, which draw it into every card's data-id. */
export function setAppId(root, from, to) {
  const appFile = join(root, 'shared', 'app.js')
  writeFileSync(appFile, readFileSync(appFile, 'utf8').replace(APP_ID_RE, (_, a, _id, b) => `${a}${to}${b}`))
  const goldens = join(root, 'test', 'goldens')
  if (!existsSync(goldens)) return
  for (const name of readdirSync(goldens).filter(n => n.endsWith('.html'))) {
    const path = join(goldens, name)
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll(`data-id="${from}:`, `data-id="${to}:`))
  }
}

/**
 * Writes the key and the claim link into root/.env, keeping its other lines, readable only by this
 * account. The claim link is quoted because it holds a #.
 */
export function writeKey(root, { key, claimUrl }) {
  const path = join(root, '.env')
  const had = existsSync(path)
  if (had) chmodSync(path, 0o600)
  const kept = had
    ? readFileSync(path, 'utf8').split('\n').filter(line => !/^\s*(PINCAST_KEY|PINCAST_CLAIM_URL)\s*=/.test(line))
    : ['# Made by npm run setup. This file holds your key, so keep it private.']
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop()
  const lines = [...kept, `PINCAST_KEY=${key}`]
  if (claimUrl) lines.push(`PINCAST_CLAIM_URL="${claimUrl}"`)
  writeFileSync(path, `${lines.join('\n')}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
}

const day = iso => (typeof iso === 'string' ? iso.slice(0, 10) : 'its end date')

// One sentence for a refused call. It branches on the error's code; the fix is Pincast's own advice.
function refusalText(err, what) {
  if (!(err instanceof PincastError)) return `${what} failed: ${err?.message || err}`
  if (err.status == null && !err.code) return `Couldn't reach the Pincast API for ${what}. Check your connection, then run npm run setup again.`
  if (err.code === 'test_apps_limit') return 'Pincast has made all the test apps it makes today. Try again tomorrow, or put a key from your Pincast dashboard in .env as PINCAST_KEY.'
  if (err.code === 'rate_limited' || err.code === 'quota_exceeded' || err.status === 429) {
    return `Pincast asked to wait${err.retryAfter != null ? ` ${err.retryAfter} seconds` : ''} before ${what}. Run npm run setup again after that.`
  }
  if (err.code?.startsWith('key_')) return 'Pincast refused the key in .env. Check PINCAST_KEY.'
  const said = [err.code, err.field && `(${err.field})`].filter(Boolean).join(' ')
  return `Pincast refused ${what}: ${err.status}${said ? ` ${said}` : ''}.${err.fix ? ` ${err.fix}` : ''}`
}

/**
 * The whole setup. Answers the exit code: 0 when the set is registered, 1 when something was refused.
 * env overrides root/.env: PINCAST_KEY, and PINCAST_API for another address (the tests' mock).
 */
export async function setup({ root = ROOT, env = {}, log = console.log, fetch } = {}) {
  const settings = { ...readEnvFile(root), ...env }
  const baseUrl = (settings.PINCAST_API || '').trim() || undefined
  const client = key => new Pincast({ key, baseUrl, retries: 0, ...(fetch ? { fetch } : {}) })
  let app = readApp(root)
  let key = (settings.PINCAST_KEY || '').trim()

  if (!key) {
    log('There is no PINCAST_KEY in .env, so setup is asking Pincast for a test app. It needs no account.')
    let made
    try {
      made = await client(null).postTestApp({ name: TEST_APP_NAME })
    } catch (err) {
      log(refusalText(err, 'a test app'))
      return 1
    }
    key = made.key
    writeKey(root, { key, claimUrl: made.claim?.url })
    log(`Pincast made the test app ${made.app.id}. Its key is in .env, which only your account can read and git ignores.`)
    if (made.app.id !== app.id) {
      setAppId(root, app.id, made.app.id)
      log(`shared/app.js and the goldens in test/goldens now name ${made.app.id}.`)
      app = { ...app, id: made.app.id }
    }
    log('')
    log(`The test app ends on ${day(made.app.expiresAt)} unless you claim it. To keep it, open this link while signed in to Pincast:`)
    log('')
    log(`  ${made.claim?.url}`)
    log('')
    log('Claiming the app accepts the Pincast developer terms: https://pincast.fm/developers/terms')
    log('The link works once, and .env keeps a copy as PINCAST_CLAIM_URL. Run setup again any time: with a key in .env, it only sends the set.')
    log('')
  }

  const info = keyInfo(key)
  if (!info) {
    log("The PINCAST_KEY in .env doesn't have the shape pck_<app id>_<secret>. Check it, then run npm run setup again.")
    return 1
  }
  if (info.app !== app.id) {
    log(`The key in .env is for the app ${info.app}, and shared/app.js names ${app.id}. Set APP.id in shared/app.js to ${info.app}, write the goldens again with UPDATE_GOLDENS=1 npm test, then run npm run setup again.`)
    return 1
  }
  if (!info.test) log('This is a live key: the set is real data, and no API call deletes it.')

  const body = JSON.parse(readFileSync(join(root, 'data', 'set.json'), 'utf8'))
  let put
  try {
    put = await client(key).putSet(app.setId, body)
  } catch (err) {
    log(refusalText(err, `the set ${app.setId}`))
    return 1
  }
  const c = put.cards || {}
  log(`Pincast has the set ${app.setId}${put.setCreated ? ', new' : ''}: ${c.created ?? 0} cards created, ${c.updated ?? 0} updated, ${c.unchanged ?? 0} unchanged.`)
  log('Start the app with npm run dev, then open http://localhost:5173.')
  return 0
}

// Run as a script: the key comes from .env, or from PINCAST_KEY in the shell when it is set there.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = {}
  for (const name of ['PINCAST_KEY', 'PINCAST_API']) if ((process.env[name] || '').trim()) env[name] = process.env[name]
  process.exitCode = await setup({ env })
}
