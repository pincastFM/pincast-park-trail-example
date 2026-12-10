# Pincast park trail example

A park trail app where people collect a card at each stop. When someone taps Check in, your server checks the phone is within 60 m of a stop, then Pincast records that stop's card, and the [Placecard kit's](https://www.npmjs.com/package/@pincast/placecard-kit) card table shows it. Pincast doesn't check where a person is: your app decides.

The trail is Hollow Creek Park, with 8 stops: trees, a footbridge, a spring and an overlook. The park, its stops and their coordinates are made up.

## Run it

You need Node 20.12 or later.

```sh
git clone https://github.com/pincastFM/pincast-park-trail-example
cd pincast-park-trail-example
npm ci
npm run dev
```

Open http://localhost:5173. Four sample cards are on the table, and four more wait under the Missing chip. With no key, the app never calls Pincast. Check in here still runs the check and says what it would record.

The made-up stops sit in open sea, so from your desk the check answers that you're not near the trail. To see it pass, set your browser's location to a stop: in Chrome, open DevTools, then More tools, then Sensors, and enter a stop's latitude and longitude from `server/stops.js`.

## Record real collects

```sh
npm run setup
```

With no `PINCAST_KEY` in `.env`, setup asks Pincast for a test app, which needs no account. It saves the key in `.env` without printing it (only your account can read the file, and git ignores it), puts the test app's id in `shared/app.js` and the goldens, and prints the claim link and the date the test app ends. Then it registers the set with `PUT /v1/sets/hollow-creek-trail`. Each call for a test app makes a new one, so setup asks only when `.env` has no key; run it again and it only sends the set. It refuses a key for another app than `APP.id` in `shared/app.js`, with a sentence that says what to change.

Run `npm run dev` again: the line at the top reads "Live from the Pincast API", and each check-in records a card.

Building on Pincast is free: keys, the card kit, sign-in, test apps and a listing cost nothing.

## How the check works

1. The page asks the browser for the phone's location and posts its latitude, longitude and accuracy to `POST /api/found`. It sends nothing else: no stop, no card, no person.
2. The server refuses a reading whose accuracy is worse than 100 m (`MAX_ACCURACY_M`): a reading that loose can't place the phone at one stop.
3. It measures the distance from the reading to each stop in `server/stops.js` and takes the nearest. The stops sit at least 120 m apart, so a reading matches one stop at most.
4. Further than 60 m (`RADIUS_M`), it answers 403 with a sentence: how far the nearest stop is, or that you're not near the trail.
5. Within 60 m, it records that stop's card with `postCollect`, for this phone's guest, with `at` set to the server's time. Under a test key the guest's id is `test_` plus its token.

The phone's location goes only to your server, which uses it for the check and keeps nothing. Pincast gets the card, the guest's id and the time.

## What the check can't stop

A phone's location can be faked: browser developer tools and spoofing apps report any place you like. So this is a light check, fine for a trail where a card is a keepsake. An app that needs more can use a location service that looks for faked locations. For a stronger check, the [mural walk example](https://github.com/pincastFM/pincast-mural-walk-example) asks for a code on a plaque at each place, and the [tour stamps example](https://github.com/pincastFM/pincast-tour-stamps-example) uses a stamp that staff show and that lasts a few minutes.

## Try it on a phone

Browsers share a location only with pages on HTTPS or on localhost. To open the app on your phone, put one stop in `server/stops.js` where you'll stand, then serve the built app through an HTTPS tunnel. With Cloudflare's `cloudflared` command installed:

```sh
npm run build
npm start
```

Then, in a second terminal:

```sh
cloudflared tunnel --url http://127.0.0.1:4173
```

Open the https address it prints on your phone. Any HTTPS tunnel or proxy to port 4173 works the same way. Use `npm start` for this, not `npm run dev`: the dev server turns away host names other than localhost.

## Where things are

| File | What it does |
| :- | :- |
| `server/stops.js` | Each stop's coordinates, the 60 m radius and the 100 m accuracy limit. The check's data stays here, on the server. |
| `server/presence.js` | The check: the accuracy, then the distance to the nearest stop. |
| `server/route.js` | `GET /api/collection` and `POST /api/found`. It holds the key and calls Pincast through `@pincast/api`. |
| `server/guest.js` | The guest cookie, and the actor id Pincast gets for it. |
| `server/collection.js` | Turns the set and one guest's collects into the kit's collection with `ttFromAppSet`. |
| `server/index.js` | The production server. In development, Vite mounts the same routes. |
| `scripts/setup.js` | `npm run setup`. |
| `shared/app.js` | The app's id, name and color, its set, its face and its rarity words. |
| `data/set.json` | The set and its cards: the exact body of `PUT /v1/sets/hollow-creek-trail`, with no coordinates. |
| `data/sample-collects.json` | A saved answer of `GET /v1/sets/:set/collects`, used when there's no key. |
| `src/App.vue` | The page: the Check in panel and the card table. |
| `src/checkin.js` | Asks the browser for the location and posts it. |
| `src/tabletop.js` | The table's config for `createTabletop`. |
| `src/trail.css` | The theme, and the app's own face under `.ttf[data-face="trail"]`. |
| `test/` | The tests. None of them reach Pincast. |

`.env` holds `PINCAST_KEY` (and `PINCAST_CLAIM_URL` after setup). See `.env.example`.

## Rules this app follows

- **The key stays on the server.** Only `server/route.js` and `scripts/setup.js` read it. The page gets the finished collection and a sentence.
- **The browser never chooses the person.** The server makes a random guest token, keeps it in an httpOnly cookie (SameSite=Lax, Secure over HTTPS) and reads it back. Nothing the page sends in a body, a query or a header picks the person. A guest token is never a person's id.
- **The check's data stays in the app.** The stops' coordinates live in `server/stops.js`, never in `data/set.json` and never in the page's code.

## Check it

```sh
npm test        # route, check, setup and conformance tests
npm run build   # builds the page into dist
npm start       # serves dist and the routes on http://127.0.0.1:4173
```

The tests cover a reading inside and outside the 60 m radius and one with poor accuracy; a test key always sending a `test_` id; the browser unable to set the person; `at` sent with each collect; no network call with no key; the key in no answer and no log line; setup against `@pincast/api/mock`, making one test app at most; and the kit's conformance suite. A change to the theme or the face's markup changes the goldens in `test/goldens`. Read the difference, then write them again with `UPDATE_GOLDENS=1 npm test`.

## Next

- A live key writes real data, and no API call deletes it. [Test and live](https://docs.pincast.fm/concepts/test-and-live) covers how to get one.
- Sign-in, and moving a guest's cards to the person who signs in, are at [docs.pincast.fm](https://docs.pincast.fm). After sign-in, one Pincast account holds a person's cards, and Placecard shows them all.
- Using a coding agent? `npx skills add pincastFM/skills`

## License

MIT. See [LICENSE](LICENSE).
