import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkPresence, distanceM, nearestStop } from '../server/presence.js'
import { MAX_ACCURACY_M, RADIUS_M, STOPS } from '../server/stops.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const set = JSON.parse(readFileSync(join(root, 'data', 'set.json'), 'utf8'))
const titleOf = key => set.cards.find(c => c.key === key)?.title ?? key

// A point `m` metres from a stop, along a bearing in degrees (0 is north, 90 east).
const from = (stop, m, bearing = 0) => {
  const b = (bearing * Math.PI) / 180
  const dLat = (m * Math.cos(b)) / 111195
  const dLng = (m * Math.sin(b)) / (111195 * Math.cos((stop.lat * Math.PI) / 180))
  return { lat: stop.lat + dLat, lng: stop.lng + dLng }
}
const spring = STOPS.find(s => s.card === 'stop:cold-spring')

describe('the numbers', () => {
  it('are a 60 m radius and 100 m accuracy', () => {
    expect(RADIUS_M).toBe(60)
    expect(MAX_ACCURACY_M).toBe(100)
  })

  it('measures distance along the earth', () => {
    expect(distanceM({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111195, -1)
    expect(distanceM(spring, from(spring, 42, 135))).toBeCloseTo(42, 0)
  })
})

describe('the check', () => {
  it('passes inside the radius, in any direction', () => {
    for (const bearing of [0, 90, 180, 270]) {
      expect(checkPresence({ ...from(spring, 59, bearing), accuracy: 15 }, titleOf)).toMatchObject({ ok: true, card: 'stop:cold-spring' })
    }
  })

  it('passes right at the stop and at the accuracy limit', () => {
    expect(checkPresence({ ...spring, accuracy: 100 }).ok).toBe(true)
  })

  it('refuses just outside the radius, naming the nearest stop', () => {
    const r = checkPresence({ ...from(spring, 62, 90), accuracy: 10 }, titleOf)
    expect(r).toMatchObject({ ok: false, status: 403 })
    expect(r.error).toBe("You're about 70 m from the nearest stop, Cold Spring. Check in within 60 m of a stop.")
  })

  it('refuses a reading far from the trail without naming a stop', () => {
    const r = checkPresence({ lat: 40.5, lng: -3.2, accuracy: 10 }, titleOf)
    expect(r).toMatchObject({ ok: false, status: 403 })
    expect(r.error).toBe("You're not near the trail. Check in within 60 m of a stop.")
  })

  it('refuses poor accuracy, even at the stop itself', () => {
    const r = checkPresence({ ...spring, accuracy: 100.5 }, titleOf)
    expect(r).toMatchObject({ ok: false, status: 403 })
    expect(r.error).toContain('about 110 m')
    expect(r.error).toContain('100 m or better')
  })

  it('refuses a reading with no accuracy, or a broken one', () => {
    for (const bad of [{ ...spring }, { ...spring, accuracy: 0 }, { ...spring, accuracy: -5 }, { ...spring, accuracy: '10' }]) {
      expect(checkPresence(bad)).toMatchObject({ ok: false, status: 400 })
    }
  })

  it('refuses what is not a location', () => {
    for (const bad of [null, 'here', {}, { lat: '0.01', lng: 0.01, accuracy: 5 }, { lat: 91, lng: 0, accuracy: 5 }, { lat: 0, lng: 181, accuracy: 5 }, { lat: Number.NaN, lng: 0, accuracy: 5 }]) {
      expect(checkPresence(bad)).toMatchObject({ ok: false, status: 400 })
    }
  })

  it('takes the nearest stop', () => {
    const between = { lat: (STOPS[0].lat + STOPS[1].lat) / 2, lng: (STOPS[0].lng + STOPS[1].lng) / 2 }
    const near = nearestStop({ lat: between.lat + (STOPS[1].lat - between.lat) * 0.2, lng: between.lng + (STOPS[1].lng - between.lng) * 0.2 })
    expect(near.stop.card).toBe(STOPS[1].card)
  })
})

describe('the stops', () => {
  it('match the set: one stop for each card', () => {
    expect(STOPS.map(s => s.card).sort()).toEqual(set.cards.map(c => c.key).sort())
  })

  it('sit at least twice the radius apart, so one reading matches one stop at most', () => {
    for (let i = 0; i < STOPS.length; i++) {
      for (let j = i + 1; j < STOPS.length; j++) expect(distanceM(STOPS[i], STOPS[j])).toBeGreaterThan(2 * RADIUS_M)
    }
  })

  it('stay out of the set: no card carries a place', () => {
    const text = readFileSync(join(root, 'data', 'set.json'), 'utf8')
    for (const card of set.cards) {
      expect(card).not.toHaveProperty('lat')
      expect(card).not.toHaveProperty('lng')
    }
    for (const stop of STOPS) {
      expect(text).not.toContain(String(stop.lat))
      expect(text).not.toContain(String(stop.lng))
    }
  })

  it("stay out of the page's code: nothing in src or shared reads server files", () => {
    for (const dir of ['src', 'shared']) {
      for (const name of readdirSync(join(root, dir))) {
        const text = readFileSync(join(root, dir, name), 'utf8')
        expect(text, `${dir}/${name}`).not.toMatch(/server\/|stops\.js|presence\.js/)
        for (const stop of STOPS) expect(text, `${dir}/${name}`).not.toContain(String(stop.lat))
      }
    }
  })
})
