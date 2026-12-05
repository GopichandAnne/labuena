import { isMissingTableError } from "./db/index.ts";
import { BadRequest } from "./inventory/service.ts";
import { PhotoError } from "./media/photos.ts";

const MAX_JSON_BYTES = 8 * 1024 * 1024;

/** Reads a JSON body, refusing anything over 8 MB. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_JSON_BYTES) throw new BadRequest("That file is too large. Split it into smaller sheets.");
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequest("Expected JSON.");
  }
}

/** Turns expected failures into messages for the admin page, and logs the rest. */
export function errorResponse(error: unknown): Response {
  if (error instanceof BadRequest || error instanceof PhotoError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (isMissingTableError(error)) {
    return Response.json({ error: "The database isn't set up yet. Run the migrations (see README)." }, { status: 503 });
  }
  console.error(error);
  return Response.json({ error: "Something went wrong on the server. Try again; nothing was changed." }, { status: 500 });
}
