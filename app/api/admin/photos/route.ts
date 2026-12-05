import { env } from "cloudflare:workers";
import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { errorResponse } from "../../../../backend/http.ts";
import { PhotoError, deletePhoto, listPhotos, savePhoto } from "../../../../backend/media/photos.ts";

function bucket(): R2Bucket {
  if (!env.MEDIA) throw new PhotoError("Photo storage isn't set up. Check r2_buckets in wrangler.jsonc.");
  return env.MEDIA;
}

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json({ photos: await listPhotos(bucket()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Uploads one photo, sent as multipart form data in the "file" field. */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw new PhotoError("No photo was sent.");
    return Response.json({ photo: await savePhoto(bucket(), file) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await deletePhoto(bucket(), new URL(request.url).searchParams.get("key") ?? "");
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
