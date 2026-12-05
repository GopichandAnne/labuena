import { CATALOG_MEDIA_FOLDER, MEDIA_PREFIX, imageKey } from "../inventory/images.ts";

/** Largest photo accepted. The admin page shrinks photos before upload, so this is a safety net. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
} as const;

type PhotoType = keyof typeof EXTENSIONS;

export type Photo = {
  key: string;
  /** File name without the folder, as typed in the Image column. */
  name: string;
  url: string;
  size: number;
  uploaded: string;
};

/**
 * Identifies the image format from the file's first bytes. The browser's
 * claimed type is ignored, so a renamed HTML or SVG file can't be stored and
 * later served as an "image".
 */
export function sniffPhotoType(bytes: Uint8Array): PhotoType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12))) return "image/avif";
  return null;
}

/** "IMG 1234.JPG" -> "catalog/img-1234.jpg". */
export function photoObjectKey(fileName: string, type: PhotoType): string {
  return `${CATALOG_MEDIA_FOLDER}${imageKey(fileName) || "photo"}.${EXTENSIONS[type]}`;
}

/** Only keys inside the catalog folder with a plain file name can be read or deleted. */
export function isPhotoKey(key: string): boolean {
  return /^catalog\/[a-z0-9][a-z0-9-]*\.(jpg|png|webp|avif|gif)$/.test(key);
}

function toPhoto(object: R2Object): Photo {
  return {
    key: object.key,
    name: object.key.slice(CATALOG_MEDIA_FOLDER.length),
    url: `${MEDIA_PREFIX}${object.key}`,
    size: object.size,
    uploaded: object.uploaded.toISOString(),
  };
}

export async function listPhotos(bucket: R2Bucket): Promise<Photo[]> {
  const photos: Photo[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: CATALOG_MEDIA_FOLDER, cursor, limit: 1000 });
    photos.push(...page.objects.filter((object) => isPhotoKey(object.key)).map(toPhoto));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return photos.sort((a, b) => a.name.localeCompare(b.name));
}

export class PhotoError extends Error {}

/**
 * Stores a photo under a name derived from its file name. A photo with the
 * same name (ignoring extension) is replaced, so "mint.jpg" uploaded twice, or
 * once as .png and later as .webp, always means one photo.
 */
export async function savePhoto(bucket: R2Bucket, file: File): Promise<Photo> {
  if (file.size > MAX_PHOTO_BYTES) throw new PhotoError(`${file.name} is larger than 10 MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffPhotoType(bytes);
  if (!type) throw new PhotoError(`${file.name} isn't a JPG, PNG, WebP, AVIF or GIF image.`);

  const key = photoObjectKey(file.name, type);
  const sameName = (await listPhotos(bucket)).filter((photo) => imageKey(photo.key) === imageKey(key) && photo.key !== key);
  const object = await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  if (sameName.length) await bucket.delete(sameName.map((photo) => photo.key));
  return toPhoto(object);
}

export async function deletePhoto(bucket: R2Bucket, key: string): Promise<void> {
  if (!isPhotoKey(key)) throw new PhotoError("That isn't a photo.");
  await bucket.delete(key);
}

/** Serves GET/HEAD /media/<key> from R2. */
export async function servePhoto(request: Request, bucket: R2Bucket | undefined): Promise<Response> {
  const key = decodeURIComponent(new URL(request.url).pathname.slice(MEDIA_PREFIX.length));
  if ((request.method !== "GET" && request.method !== "HEAD") || !bucket || !isPhotoKey(key)) {
    return new Response("Not found", { status: 404 });
  }

  const object = await bucket.get(key, { onlyIf: request.headers });
  if (!object) return new Response("Not found", { status: 404 });

  const headers = new Headers({
    "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
    etag: object.httpEtag,
    // Photos keep their URL when replaced, so cache briefly and revalidate.
    "cache-control": "public, max-age=300, stale-while-revalidate=86400",
    "x-content-type-options": "nosniff",
  });
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : object.body, { headers });
}
