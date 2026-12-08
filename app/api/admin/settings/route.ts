import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { readPaymentSettings } from "../../../../backend/payments/in-person.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../backend/http.ts";
import { getSettings, readComplianceSettings, readDeliverySettings, readImportSettings, saveSetting } from "../../../../backend/settings/store.ts";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json({ settings: await getSettings(getDb()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Saves one section: { section: "delivery" | "imports" | "compliance", values }. */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const body = (await readJson(request)) as { section?: string; values?: unknown };
    const db = getDb();
    const current = await getSettings(db);
    if (body.section === "delivery") {
      const { value, errors } = readDeliverySettings(body.values, current.delivery);
      if (!value) return Response.json({ error: "Check the highlighted fields.", fieldErrors: errors }, { status: 400 });
      await saveSetting(db, "delivery", value);
    } else if (body.section === "imports") {
      const { value, errors } = readImportSettings(body.values);
      if (!value) return Response.json({ error: "Check the highlighted fields.", fieldErrors: errors }, { status: 400 });
      await saveSetting(db, "imports", value);
    } else if (body.section === "compliance") {
      const { value, errors } = readComplianceSettings(body.values, current.compliance);
      if (!value) return Response.json({ error: "Check the highlighted fields.", fieldErrors: errors }, { status: 400 });
      await saveSetting(db, "compliance", value);
    } else if (body.section === "payments") {
      const { value, errors } = readPaymentSettings(body.values);
      if (!value) return Response.json({ error: "Check the highlighted fields.", fieldErrors: errors }, { status: 400 });
      await saveSetting(db, "payments", value);
    } else {
      return Response.json({ error: "Unknown settings section." }, { status: 400 });
    }
    return Response.json({ settings: await getSettings(db) });
  } catch (error) {
    return errorResponse(error);
  }
}
