import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../../backend/http.ts";
import { TransitionError, applyStaffAction, type StaffAction } from "../../../../../backend/orders/store.ts";
import { notifyOrderInBackground } from "../../../../../backend/notifications/service.ts";

const ACTIONS: StaffAction[] = ["ready", "picked_up", "cancel", "refunded"];

type Context = { params: Promise<{ id: string }> };

/** Staff actions: { action: "ready" | "picked_up" | "cancel" | "refunded", idChecked?, reason? }. */
export async function POST(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const id = Number((await params).id);
    const body = (await readJson(request)) as { action?: string; idChecked?: unknown; reason?: unknown };
    if (!Number.isInteger(id) || !ACTIONS.includes(body.action as StaffAction)) {
      return Response.json({ error: "Unknown action." }, { status: 400 });
    }
    const order = await applyStaffAction(getDb(), id, body.action as StaffAction, {
      idChecked: body.idChecked === true,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    });
    if (body.action === "ready") await notifyOrderInBackground(getDb(), id, "ready");
    if (body.action === "cancel") await notifyOrderInBackground(getDb(), id, "cancelled");
    return Response.json({ order });
  } catch (error) {
    if (error instanceof TransitionError) return Response.json({ error: error.message }, { status: 409 });
    return errorResponse(error);
  }
}
