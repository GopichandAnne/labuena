import type { DeliveryAddress } from "../db/schema.ts";

/** Straight-line distance in miles between two points (haversine). */
export function distanceMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthMiles = 3958.8;
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthMiles * Math.asin(Math.sqrt(h));
}

export type GeocodeResult = { lat: number; lng: number; matchedAddress: string } | null;

/**
 * Looks up a US street address with the US Census Bureau geocoder (free, no
 * key). Returns null when the address can't be matched. Throws on a network
 * or service error, so callers can tell "not found" from "couldn't check".
 */
export const CENSUS_GEOCODER_URL = "https://geocoding.geo.census.gov/geocoder/locations/address";

export async function geocodeAddress(
  address: DeliveryAddress,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  baseUrl = CENSUS_GEOCODER_URL,
): Promise<GeocodeResult> {
  const url = new URL(baseUrl);
  url.searchParams.set("street", address.line1);
  url.searchParams.set("city", address.city);
  url.searchParams.set("state", address.state);
  url.searchParams.set("zip", address.zip);
  url.searchParams.set("benchmark", "Public_AR_Current");
  url.searchParams.set("format", "json");
  const response = await fetcher(url.toString(), { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Census geocoder answered HTTP ${response.status}`);
  const data = (await response.json()) as { result?: { addressMatches?: { matchedAddress: string; coordinates: { x: number; y: number } }[] } };
  const match = data.result?.addressMatches?.[0];
  return match ? { lat: match.coordinates.y, lng: match.coordinates.x, matchedAddress: match.matchedAddress } : null;
}

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Validates a delivery address from the checkout form. Texas only. */
export function readDeliveryAddress(value: unknown): { address: DeliveryAddress | null; errors: Record<string, string> } {
  const input = (value ?? {}) as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const line1 = clean(input.line1, 100);
  const line2 = clean(input.line2, 60) || null;
  const city = clean(input.city, 60);
  const state = clean(input.state, 2).toUpperCase() || "TX";
  const zip = clean(input.zip, 10);
  if (!/\d/.test(line1) || line1.length < 5) errors.line1 = "Enter the street address, like 123 Main St.";
  if (city.length < 2) errors.city = "Enter the city.";
  if (state !== "TX") errors.state = "We only deliver in Texas.";
  if (!/^\d{5}(-\d{4})?$/.test(zip)) errors.zip = "Enter a 5-digit ZIP code.";
  return Object.keys(errors).length ? { address: null, errors } : { address: { line1, line2, city, state, zip: zip.slice(0, 5) }, errors };
}
