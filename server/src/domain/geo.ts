export interface Place {
  postcode: string;
  city: string;
  lat: number;
  lon: number;
}

/** Factory: Detmold, DE 32756. */
export const FACTORY: Place = { postcode: '32756', city: 'Detmold', lat: 51.9364, lon: 8.8791 };

/**
 * The order data contains only these 12 postcodes, so a static table is enough.
 * Production would use a postcode geocoding dataset (e.g. GeoNames) instead.
 */
const PLACES: Place[] = [
  { postcode: '10115', city: 'Berlin', lat: 52.5323, lon: 13.3846 },
  { postcode: '20095', city: 'Hamburg', lat: 53.5511, lon: 10.0006 },
  { postcode: '28195', city: 'Bremen', lat: 53.0793, lon: 8.8017 },
  { postcode: '30159', city: 'Hannover', lat: 52.3745, lon: 9.7386 },
  { postcode: '44135', city: 'Dortmund', lat: 51.5136, lon: 7.4653 },
  { postcode: '50667', city: 'Köln', lat: 50.9384, lon: 6.9583 },
  { postcode: '60311', city: 'Frankfurt am Main', lat: 50.1109, lon: 8.6821 },
  { postcode: '70173', city: 'Stuttgart', lat: 48.7784, lon: 9.18 },
  { postcode: '80331', city: 'München', lat: 48.1374, lon: 11.5755 },
  { postcode: '90402', city: 'Nürnberg', lat: 49.4521, lon: 11.0767 },
  { postcode: '04109', city: 'Leipzig', lat: 51.3397, lon: 12.3731 },
  { postcode: '01067', city: 'Dresden', lat: 51.0504, lon: 13.7373 },
];

const BY_POSTCODE = new Map(PLACES.map((p) => [p.postcode, p]));

export function findPlace(postcode: string): Place | undefined {
  return postcode === FACTORY.postcode ? FACTORY : BY_POSTCODE.get(postcode);
}

export function allDestinations(): Place[] {
  return [...PLACES];
}

/** Great-circle distance in km — drones fly straight lines. */
export function distanceKm(a: Place, b: Place): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
