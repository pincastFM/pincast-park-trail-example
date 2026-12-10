// Who this app is. APP.id is the app id in your key: npm run setup puts it here when it makes a test app.
export const APP = { id: 'test-3iph4ekyr4', name: 'Hollow Creek', color: '#3F7D4E' }

// The set this app shows, as it's named in /v1/sets/:set.
export const SET_ID = 'hollow-creek-trail'

// The app's own face: the kit's destination face draws it, under the id `trail`.
export const FACES = { trail: { base: 'destination' } }

// The rarity words on this set's cards, low to high.
export const RARITIES = ['Common', 'Uncommon', 'Rare']
