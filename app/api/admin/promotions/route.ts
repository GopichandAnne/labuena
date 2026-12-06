import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../backend/http.ts";
import { createPromotion, listPromotions, readPromotionInput } from "../../../../backend/promotions/store.ts";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json({ promotions: await listPromotions(getDb()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const { promotion, errors } = readPromotionInput(await readJson(request));
    if (!promotion) return Response.json({ error: "Check the highlighted fields.", fieldErrors: errors }, { status: 400 });
    return Response.json({ promotion: await createPromotion(getDb(), promotion) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
