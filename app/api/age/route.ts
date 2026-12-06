import { MINIMUM_AGE, RESTRICTED_PATH, ageCookie, ageFromBirthDate, returnPath } from "../../../backend/age/gate.ts";

/**
 * The age gate posts the visitor's date of birth here. 21 or older: remember
 * it and return them to the page they were on. Under 21: the restricted page.
 * A missing or impossible date goes back to the gate. A plain form post, so
 * the gate works without JavaScript. The date of birth isn't stored.
 */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const field = (name: string) => Number(form?.get(name));
  const age = ageFromBirthDate(field("year"), field("month"), field("day"));
  const back = returnPath(request, form?.get("next"));
  const target = age === null ? `${back}${back.includes("?") ? "&" : "?"}age=invalid` : age >= MINIMUM_AGE ? back : RESTRICTED_PATH;
  const headers = new Headers({ location: new URL(target, request.url).toString(), "cache-control": "no-store" });
  if (age !== null && age >= MINIMUM_AGE) headers.set("set-cookie", ageCookie(request));
  return new Response(null, { status: 303, headers });
}
