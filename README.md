# Pincast park trail example

A park trail app where people collect a card at each stop. When someone taps Check in, your server checks that the phone is within 60 m of a stop, and Pincast records that stop's card, which the [Placecard kit's](https://www.npmjs.com/package/@pincast/placecard-kit) card table then shows. Pincast doesn't check where a person is: your app decides.

The trail runs through Hollow Creek Park, with eight stops: trees, a footbridge, a spring and an overlook. The park, its stops and their coordinates are made up.

## Run it

You need Node 20.12 or later, and no key or account.

```sh
git clone https://github.com/pincastFM/pincast-park-trail-example
cd pincast-park-trail-example
npm ci
npm run dev
```

Open http://localhost:5173. Four sample cards sit on the table, and four more wait under the Missing chip. With no key, the app never calls Pincast: the check still runs and says what it would record.

The made-up stops sit in open sea, so from your desk the check answers that you're not near the trail. To see it pass, set your browser's location to a stop: in Chrome, open DevTools, then More tools, then Sensors, and enter a stop's latitude and longitude from `server/stops.js`.

### On a phone

Browsers share a location only with pages on HTTPS or on localhost. To open the app on your phone, move one stop in `server/stops.js` to where you'll stand, then serve the built app through an HTTPS tunnel. If you have Cloudflare's `cloudflared` command:

```sh
npm run build
npm start
```

Then, in a second terminal:

```sh
npm run tunnel
```

That runs `cloudflared tunnel` to port 4173. Open the https address it prints on your phone. Any HTTPS tunnel or proxy to port 4173 works the same way. Use `npm start` for this, not `npm run dev`: the dev server turns away host names other than localhost.

## Record real collects

```sh
npm run setup
```

With no `PINCAST_KEY` in `.env`, setup asks Pincast for a test app, which needs no account. It saves the key in `.env` without printing it (only your account can read the file, and git ignores it), writes the test app's id into `shared/app.js` and the goldens, and prints the date the test app ends and a one-time link that keeps it past that date when you open it signed in to Pincast. Claiming the app accepts the Pincast developer terms (https://pincast.fm/developers/terms). Then it registers the set `hollow-creek-trail` from `data/set.json`. The set's `meta.listed` is `false`, which keeps it off the Placecard map and front page.

Each request for a test app makes a new one, so setup asks only when `.env` has no key. With a key there, it sends the set again and nothing else. It refuses a key for any app other than `APP.id` in `shared/app.js`, and says what to change.

Run `npm run dev` again. The line at the top reads "Live from the Pincast API: the cards collected on this phone.", and each check-in at a stop records that stop's card for the guest on this phone. A test key writes only for test people, whose ids start `test_`, so the app sends `test_` plus the guest's token as the person's id.

Building on Pincast is free: keys, the card kit, sign-in, test apps and a listing cost nothing.

## How the check works

1. The page asks the browser for the phone's location and posts its latitude, longitude and accuracy to `POST /api/found`, with the time of the check-in. It sends nothing else: no stop, no card, no person.
2. The server refuses a reading whose accuracy is worse than 100 m (`MAX_ACCURACY_M`). A reading that loose can't place the phone at one stop.
3. It measures the distance from the reading to each stop in `server/stops.js` and takes the nearest. The stops sit at least 120 m apart, so a reading matches one stop at most.
4. Further than 60 m (`RADIUS_M`), it answers 403 with a sentence: how far away the nearest stop is, or that you're not near the trail.
5. Within 60 m, it records that stop's card with `postCollect` for this phone's guest, with `at` set to the time the page sent. It refuses a time that's missing, more than a day old or more than five minutes ahead.
6. If the answer gets lost, the page keeps the time for up to ten minutes and sends the same one on the next try. Pincast counts the same card, person and time once, so trying again doesn't count as a second check-in. After ten minutes, it does.
7. Only `GET /api/collection`, the page's first call, makes a guest. A check-in from a phone with no guest cookie answers 409 and records nothing: if the check-in made the guest and its answer got lost, the next try would come from a second person. The page waits for that first call before it sends a check-in.

The phone's location goes to your server alone, which uses it for the check and keeps nothing. Your server sends Pincast the card, the guest's id and the time.

## What the check can't stop

Anyone can fake a phone's location: browser developer tools and spoofing apps report any place you like. That makes this a light check, fine for a trail where a card is a keepsake. An app that needs more can add a location service that looks for faked locations, or use a check that needs no location at all. The [mural walk example](https://github.com/pincastFM/pincast-mural-walk-example) asks for the code on a plaque at each place, and in the [tour stamps example](https://github.com/pincastFM/pincast-tour-stamps-example) staff show a stamp that lasts ten minutes.

## Where things are

| File | What it does |
| :- | :- |
| `server/stops.js` | Each stop's coordinates, the 60 m radius and the 100 m accuracy limit. The check's data stays here, on the server. |
| `server/presence.js` | The check: the accuracy, then the distance to the nearest stop. |
| `server/route.js` | `GET /api/collection` and `POST /api/found`. It holds the key and calls Pincast through `@pincast/api`. |
| `server/guest.js` | The guest cookie, and the actor id the server sends Pincast for it. |
| `server/collection.js` | Turns the set and one guest's collects into the kit's collection with `ttFromAppSet`. |
| `server/index.js` | The production server. In development, Vite mounts the same routes. |
| `scripts/setup.js` | `npm run setup`. |
| `shared/app.js` | The app's id, name and color, its set, its face and its rarity words. |
| `data/set.json` | The set and its cards: the exact body of `PUT /v1/sets/hollow-creek-trail`, with no coordinates. The API doesn't send a set's cards back, so the app keeps this copy. |
| `data/sample-collects.json` | A saved answer of `GET /v1/sets/:set/collects`, which the app shows when there's no key. |
| `src/App.vue` | The page: the Check in panel and the card table. |
| `src/checkin.js` | Asks the browser for the location and posts it with the time. |
| `src/kept-time.js` | Keeps a check-in's time until the server answers. |
| `src/tabletop.js` | The table's config for `createTabletop`. |
| `src/trail.css` | The theme, and the app's own face under `.ttf[data-face="trail"]`. |
| `test/` | The tests. None of them reach Pincast. |

The settings live in `.env` (see `.env.example`): `PINCAST_KEY`, and `PINCAST_CLAIM_URL` after setup.

## Three rules this app follows

- **The key stays on the server.** In the running app, only `server/route.js` reads it, and `npm run setup` reads it from `.env`. The server sends the page the finished collection.
- **The browser never chooses the person.** The server makes a random guest token, keeps it in an `HttpOnly`, `SameSite=Lax` cookie (and marks it `Secure` over HTTPS) and reads it back. No route takes a person's id from the page: the server sets it from the guest cookie.
- **Presence data stays in the app.** The stops' coordinates live in `server/stops.js`, never in `data/set.json`, the page's code or a call to Pincast.

## Check it

```sh
npm test        # 77 tests, none of which reach Pincast
npm run build   # builds the page into dist
npm start       # serves dist and the routes on http://127.0.0.1:4173
```

The tests cover a reading inside the 60 m radius, one outside it and one with poor accuracy; a test key always sending a `test_` id; the browser unable to set the person; `at` sent with every collect; a check-in sent again after a lost answer counting once; no network call with no key; the key in no answer and no log line; setup against `@pincast/api/mock`, asking for one test app at most; and the kit's conformance suite.

A change to the theme or the face's markup changes the goldens in `test/goldens`. Write them again with `npm run goldens`, then read the difference.

## Next

- **A live key.** A live key writes real data, and no API call deletes it. [Test and live](https://docs.pincast.fm/concepts/test-and-live) covers taking an app live on the dashboard, which makes the key. Put it in `.env` as `PINCAST_KEY`, set `APP.id` in `shared/app.js` to your app's id (the part of the key between `pck_` and the next underscore), run `npm run goldens`, then `npm run setup`. Under a live key, the app sends the guest's token itself as the person's id.
- **Sign-in and claims.** A guest's cards belong to the cookie on one phone. When the guest signs in, a claim moves the cards to them. From then on one Pincast account holds them, and Placecard, where a person sees every card they've collected, shows them all. See [docs.pincast.fm](https://docs.pincast.fm).
- **Using a coding agent?** `npx skills add pincastFM/skills`

## License

MIT. See [LICENSE](LICENSE).
