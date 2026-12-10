// Where each trail stop is: the presence check's data, kept on the server.
// These coordinates are never in data/set.json, never sent to Pincast and never in the page's code.
//
// Hollow Creek Park is made up, and so are these points: they sit in open sea, about 2 km from
// latitude 0, longitude 0, so no phone is ever near one. Put your own stops here. To try the check at
// your desk, set one stop's lat and lng to where you are.

// How close a phone must be to a stop, in metres.
export const RADIUS_M = 60

// The worst accuracy the server accepts, in metres. A phone reports how sure it is of its location;
// a reading that could be off by more than this can't tell one stop from the next.
export const MAX_ACCURACY_M = 100

// One entry for each card in data/set.json, by its key.
export const STOPS = [
  { card: 'stop:gate-oak', lat: 0.012, lng: 0.015 },
  { card: 'stop:twin-sycamores', lat: 0.0132, lng: 0.0164 },
  { card: 'stop:footbridge', lat: 0.0147, lng: 0.0173 },
  { card: 'stop:cold-spring', lat: 0.0165, lng: 0.017 },
  { card: 'stop:fallen-hemlock', lat: 0.0179, lng: 0.0156 },
  { card: 'stop:lightning-pine', lat: 0.0176, lng: 0.0137 },
  { card: 'stop:grandmother-beech', lat: 0.016, lng: 0.0128 },
  { card: 'stop:the-overlook', lat: 0.0142, lng: 0.0133 },
]
