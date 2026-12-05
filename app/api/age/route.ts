import { RESTRICTED_PATH, ageCookie, returnPath } from "../../../backend/age/gate.ts";

/**
 * The age gate's buttons post here. "yes" remembers the answer and returns the
 * visitor to the page they were on; anything else goes to the restricted page.
 * A plain form post, so the gate works without JavaScript.
 */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const confirmed = form?.get("answer") === "yes";
  const location = new URL(confirmed ? returnPath(request, form?.get("next")) : RESTRICTED_PATH, request.url);
  const headers = new Headers({ location: location.toString(), "cache-control": "no-store" });
  if (confirmed) headers.set("set-cookie", ageCookie(request));
  return new Response(null, { status: 303, headers });
}
