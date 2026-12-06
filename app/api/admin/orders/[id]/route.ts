import { env } from "cloudflare:workers";
import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { HandoverError, readHandover } from "../../../../../backend/compliance/handover.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../../backend/http.ts";
import { notifyOrderInBackground } from "../../../../../backend/notifications/service.ts";
import { TransitionError, applyStaffAction, getOrderById, type StaffAction } from "../../../../../backend/orders/store.ts";

const ACTIONS: StaffAction[] = ["ready", "picked_up", "cancel", "refunded"];

type Context = { params: Promise<{ id: string }> };

/**
 * Staff actions: { action: "ready" | "picked_up" | "cancel" | "refunded", handover?, reason? }.
 * Handing over ("picked_up") needs the ID check record, plus a signature for
 * deliveries and orders with vapes.
 */
export async function POST(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const id = Number((await params).id);
    const body = (await readJson(request)) as { action?: string; handover?: unknown; reason?: unknown };
    if (!Number.isInteger(id) || !ACTIONS.includes(body.action as StaffAction)) {
      return Response.json({ error: "Unknown action." }, { status: 400 });
    }
    const db = getDb();
    let handover;
    if (body.action === "picked_up") {
      const order = await getOrderById(db, id);
      if (!order) return Response.json({ error: "That order doesn't exist." }, { status: 404 });
      const needsSignature = order.fulfillment === "delivery" || order.items.some((item) => item.regulated === "ends");
      const checked = readHandover(body.handover, needsSignature);
      let signatureKey: string | null = null;
      const bucket = (env as { MEDIA?: R2Bucket }).MEDIA;
      if (checked.signature && bucket) {
        signatureKey = `signatures/${order.number}.png`;
        await bucket.put(signatureKey, checked.signature, { httpMetadata: { contentType: "image/png" } });
      }
      handover = { ...checked.handover, signatureKey, at: new Date().toISOString() };
    }
    const order = await applyStaffAction(db, id, body.action as StaffAction, {
      handover,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    });
    if (body.action === "ready") await notifyOrderInBackground(db, id, "ready");
    if (body.action === "cancel") await notifyOrderInBackground(db, id, "cancelled");
    return Response.json({ order });
  } catch (error) {
    if (error instanceof TransitionError || error instanceof HandoverError) return Response.json({ error: error.message }, { status: 409 });
    return errorResponse(error);
  }
}
