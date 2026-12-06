import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../../backend/http.ts";
import { deletePromotion, readPromotionInput, updatePromotion } from "../../../../../backend/promotions/store.ts";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const { promotion, errors } = readPromotionInput(await readJson(request));
    if (!promotion) return Response.json({ error: "Check the highlighted fields.", fieldErrors: errors }, { status: 400 });
    const updated = await updatePromotion(getDb(), Number((await params).id), promotion);
    return updated ? Response.json({ promotion: updated }) : Response.json({ error: "Promotion not found." }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const deleted = await deletePromotion(getDb(), Number((await params).id));
    return deleted ? new Response(null, { status: 204 }) : Response.json({ error: "Promotion not found." }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
