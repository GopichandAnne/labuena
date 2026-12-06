import { requireAdmin } from "../../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../../../backend/http.ts";
import { loadHeldImport } from "../../../../../../backend/inventory/inbound.ts";
import { dismissHeldImport, getSync } from "../../../../../../backend/inventory/store.ts";

type Context = { params: Promise<{ id: string }> };

/** A held import's file contents, so it can be previewed and applied from the admin page. */
export async function GET(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const sync = await getSync(getDb(), Number((await params).id));
    if (!sync || sync.status !== "held") return Response.json({ error: "That import isn't waiting for review." }, { status: 404 });
    const file = sync.fileKey ? await loadHeldImport(sync.fileKey) : null;
    if (!file) return Response.json({ error: "This import has no readable file. Dismiss it." }, { status: 404 });
    return Response.json({ ...file, note: sync.note });
  } catch (error) {
    return errorResponse(error);
  }
}

/** { action: "dismiss" } closes a held import. */
export async function POST(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const body = (await readJson(request)) as { action?: string; note?: string };
    if (body.action !== "dismiss") return Response.json({ error: "Unknown action." }, { status: 400 });
    const note = typeof body.note === "string" && body.note ? body.note.slice(0, 200) : "Dismissed";
    const done = await dismissHeldImport(getDb(), Number((await params).id), note);
    return done ? new Response(null, { status: 204 }) : Response.json({ error: "That import isn't waiting for review." }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
