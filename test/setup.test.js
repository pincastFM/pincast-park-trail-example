// npm run setup, against @pincast/api's mock only. Every test checks the setup reached nothing else.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { keyInfo } from '@pincast/api'
import { startMock } from '@pincast/api/mock'
import { APP, SET_ID } from '../shared/app.js'
import { setup } from '../scripts/setup.js'

const here = join(dirname(fileURLToPath(import.meta.url)), '..')
let root
let mock
let lines

// A copy of the files setup reads and writes, so the tests never touch this folder's own.
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'trail-setup-'))
  for (const file of ['shared/app.js', 'data/set.json']) {
    mkdirSync(join(root, dirname(file)), { recursive: true })
    copyFileSync(join(here, file), join(root, file))
  }
  mkdirSync(join(root, 'test', 'goldens'), { recursive: true })
  writeFileSync(join(root, 'test', 'goldens', 'a.table-phone.html'), `<div data-id="${APP.id}:${SET_ID}:stop:gate-oak"></div>\n`)
  mock = await startMock()
  lines = []
})
afterEach(async () => {
  await mock.close()
  rmSync(root, { recursive: true, force: true })
})

// The fetch setup gets: it refuses any address but the mock's.
const onlyMock = () => (input, init) => {
  if (!String(input).startsWith(mock.url)) throw new Error(`setup tried to reach ${input}`)
  return fetch(input, init)
}
const run = (env = {}) => setup({ root, env: { PINCAST_API: mock.url, ...env }, log: line => lines.push(String(line)), fetch: onlyMock() })
const ops = () => mock.requests.map(r => r.operationId)
const envFile = () => parseEnv(readFileSync(join(root, '.env'), 'utf8'))
const output = () => lines.join('\n')
const ANOTHER_KEY = 'pck_another-app_mock0secret0mock0secret'

describe('npm run setup with no key', () => {
  it('makes one test app, saves its key in .env (mode 600) without printing it, and registers the set', async () => {
    expect(await run()).toBe(0)
    expect(ops()).toEqual(['postTestApp', 'putSet'])
    expect(mock.requests[0].body).toEqual({ name: 'Hollow Creek Trail' })

    const saved = envFile()
    const info = keyInfo(saved.PINCAST_KEY)
    expect(info).toMatchObject({ test: true })
    expect(statSync(join(root, '.env')).mode & 0o777).toBe(0o600)
    expect(output()).not.toContain(saved.PINCAST_KEY)

    // The set goes out under the new key, exactly as data/set.json has it.
    expect(mock.requests[1].path).toBe(`/sets/${SET_ID}`)
    expect(mock.requests[1].headers['x-pincast-key']).toBe(saved.PINCAST_KEY)
    expect(mock.requests[1].body).toEqual(JSON.parse(readFileSync(join(here, 'data', 'set.json'), 'utf8')))

    // The claim link and the end date are printed, and the link is kept in .env.
    expect(saved.PINCAST_CLAIM_URL).toMatch(/^https:\/\/pincast\.fm\/developers\/claim#code=/)
    expect(output()).toContain(saved.PINCAST_CLAIM_URL)
    expect(output()).toMatch(/ends on \d{4}-\d{2}-\d{2}/)

    // shared/app.js and the goldens now name the new app, so the app takes its key.
    expect(readFileSync(join(root, 'shared', 'app.js'), 'utf8')).toContain(`{ id: '${info.app}',`)
    expect(readFileSync(join(root, 'test', 'goldens', 'a.table-phone.html'), 'utf8')).toContain(`data-id="${info.app}:${SET_ID}:`)
  })

  it('never asks for a second test app: run again, it only sends the set', async () => {
    expect(await run()).toBe(0)
    mock.reset()
    expect(await run()).toBe(0)
    expect(ops()).toEqual(['putSet'])
  })

  it('keeps the other lines of an .env that has no key yet', async () => {
    writeFileSync(join(root, '.env'), '# my notes\nPINCAST_KEY=\nPORT=4180\n', { mode: 0o644 })
    expect(await run()).toBe(0)
    const saved = envFile()
    expect(saved.PORT).toBe('4180')
    expect(saved.PINCAST_KEY).toMatch(/^pck_/)
    expect(readFileSync(join(root, '.env'), 'utf8').match(/PINCAST_KEY=/g)).toHaveLength(1)
    expect(statSync(join(root, '.env')).mode & 0o777).toBe(0o600)
  })

  it('stops after one refused call, and writes nothing', async () => {
    mock.answerNext({ status: 429, code: 'test_apps_limit', fix: 'Try again tomorrow.', headers: { 'Retry-After': '1' } })
    expect(await run()).toBe(1)
    expect(ops()).toEqual(['postTestApp'])
    expect(existsSync(join(root, '.env'))).toBe(false)
    expect(output()).toContain('all the test apps it makes today')
  })
})

describe('npm run setup with a key', () => {
  it('registers the set with the key from .env and prints no key', async () => {
    const key = `pck_${APP.id}_mock0secret0mock0secret`
    writeFileSync(join(root, '.env'), `PINCAST_KEY=${key}\n`, { mode: 0o600 })
    expect(await run()).toBe(0)
    expect(ops()).toEqual(['putSet'])
    expect(mock.requests[0].headers['x-pincast-key']).toBe(key)
    expect(output()).toContain(`Pincast has the set ${SET_ID}`)
    expect(output()).not.toContain('mock0secret')
  })

  it('refuses a key for another app, with a sentence and no call', async () => {
    writeFileSync(join(root, '.env'), `PINCAST_KEY=${ANOTHER_KEY}\n`, { mode: 0o600 })
    expect(await run()).toBe(1)
    expect(ops()).toEqual([])
    expect(output()).toContain('another-app')
    expect(output()).toContain(APP.id)
    expect(output()).not.toContain('mock0secret')
  })

  it('says so when Pincast refuses the key, without printing it', async () => {
    const key = `pck_${APP.id}_mock0secret0mock0secret`
    mock.answerNext({ status: 403, code: 'key_invalid', fix: 'Send a key your app holds.' })
    expect(await run({ PINCAST_KEY: key })).toBe(1)
    expect(ops()).toEqual(['putSet'])
    expect(output()).toContain('refused the key')
    expect(output()).not.toContain('mock0secret')
  })
})
