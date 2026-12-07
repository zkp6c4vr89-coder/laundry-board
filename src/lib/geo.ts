// The phone's position, from the browser's built-in Geolocation API (free, no
// key). Needs https (or localhost) and the person's permission.

export type Position = { lat: number; lng: number; accuracy: number };

export class GeoError extends Error {}

export function getPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (typeof window !== "undefined" && !window.isSecureContext) {
      reject(new GeoError("Location only works on the secure (https) link of the app, not via a Wi-Fi IP address."));
      return;
    }
    if (!("geolocation" in navigator)) {
      reject(new GeoError("This browser can't share its location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) =>
        reject(
          new GeoError(
            e.code === e.PERMISSION_DENIED
              ? "Allow location access so the app can check you're at the laundry room (browser settings → Location)."
              : "Couldn't get your location. Turn on Location / GPS and try again.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 5_000 },
    );
  });
}

/** Metres between two points. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}
