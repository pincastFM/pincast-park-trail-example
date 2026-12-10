// The person is a guest per device. The server makes a random token, keeps it in a cookie the page
// can't read, and reads it back on each call. The browser never sends a person's id.
import { randomBytes } from 'node:crypto'
import { isTestKey } from '@pincast/api'

export const GUEST_COOKIE = 'pincast_guest'
const TOKEN_RE = /^[a-f0-9]{32}$/
const YEAR_S = 365 * 24 * 60 * 60

/** A new guest token: 16 random bytes as 32 lowercase hex digits. */
export const newGuestToken = () => randomBytes(16).toString('hex')

/** The guest token from the request's cookie, or null when there is none or it isn't one this server makes. */
export function readGuest(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || part.slice(0, at).trim() !== GUEST_COOKIE) continue
    const value = part.slice(at + 1).trim()
    if (TOKEN_RE.test(value)) return value
  }
  return null
}

/** True when the page was asked for over https, directly or through a proxy that says so. */
export const isHttps = req => req.socket?.encrypted === true
  || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https'

/** The Set-Cookie value for a guest token: httpOnly, SameSite=Lax, and Secure over https. */
export const guestCookie = (token, secure) =>
  `${GUEST_COOKIE}=${token}; Path=/; Max-Age=${YEAR_S}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`

/**
 * This device's guest: the token from its cookie, or a new one, sent back in Set-Cookie.
 * Answers { token, isNew }.
 */
export function guestFor(req, res) {
  const token = readGuest(req)
  if (token) return { token, isNew: false }
  const made = newGuestToken()
  res.setHeader('Set-Cookie', guestCookie(made, isHttps(req)))
  return { token: made, isNew: true }
}

/**
 * The actor id Pincast gets for a guest token. A test key writes only for ids that start test_,
 * so under one the id is test_ and the token; under a live key it is the token itself.
 */
export const actorIdFor = (token, key) => (isTestKey(key) ? `test_${token}` : token)
