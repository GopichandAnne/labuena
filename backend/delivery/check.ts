import { env } from "cloudflare:workers";
import type { DeliveryAddress } from "../db/schema.ts";
import type { DeliverySettings } from "../settings/store.ts";
import { CENSUS_GEOCODER_URL, distanceMiles, geocodeAddress } from "./geo.ts";

export type DeliveryCheck =
  | { ok: true; distanceMiles: number; matchedAddress: string }
  | { ok: false; reason: "disabled" | "not_found" | "too_far" | "unavailable"; message: string; distanceMiles?: number };

/** Checks that delivery is on and the address is within the radius of the shop. */
export async function checkDeliveryAddress(settings: DeliverySettings, address: DeliveryAddress, fetcher?: typeof fetch): Promise<DeliveryCheck> {
  if (!settings.enabled) return { ok: false, reason: "disabled", message: "Delivery isn't available right now. Choose pickup instead." };
  let match;
  try {
    // GEOCODER_URL can point at a stand-in geocoder for local testing.
    const baseUrl = (env as { GEOCODER_URL?: string }).GEOCODER_URL || CENSUS_GEOCODER_URL;
    match = await geocodeAddress(address, fetcher, baseUrl);
  } catch (error) {
    console.error("Address lookup failed", error);
    return { ok: false, reason: "unavailable", message: "We couldn't check that address right now. Try again in a minute, or choose pickup." };
  }
  if (!match) {
    return { ok: false, reason: "not_found", message: "We couldn't find that address. Check the street, city and ZIP code." };
  }
  const miles = distanceMiles({ lat: settings.shopLatitude, lng: settings.shopLongitude }, match);
  if (miles > settings.radiusMiles) {
    return {
      ok: false,
      reason: "too_far",
      distanceMiles: miles,
      message: `That address is ${miles.toFixed(1)} miles away. We deliver within ${settings.radiusMiles} miles of the shop. Choose pickup instead.`,
    };
  }
  return { ok: true, distanceMiles: miles, matchedAddress: match.matchedAddress };
}
