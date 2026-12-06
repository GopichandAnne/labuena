import { env } from "cloudflare:workers";
import { requireAdmin } from "../../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../../backend/db/index.ts";
import { getOrderById } from "../../../../../../backend/orders/store.ts";

type Context = { params: Promise<{ id: string }> };

/** The signature captured at hand-over. Admin only; signatures are never public. */
export async function GET(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const order = await getOrderById(getDb(), Number((await params).id));
  const key = order?.handover?.signatureKey;
  const bucket = (env as { MEDIA?: R2Bucket }).MEDIA;
  const object = key && bucket ? await bucket.get(key) : null;
  if (!object) return new Response("Not found", { status: 404 });
  return new Response(object.body, { headers: { "content-type": "image/png", "cache-control": "private, no-store" } });
}
