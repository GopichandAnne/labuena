/**
 * Turns whatever was typed in the spreadsheet's Image column into something the
 * storefront can display. Accepted values:
 *
 * - blank: use an uploaded or bundled photo whose file name matches the SKU
 * - a file name, with or without extension, in any letter case
 *   ("Miami Mint.JPG" matches the uploaded "miami-mint.webp")
 * - a full https:// link; Google Drive and Dropbox share links are converted
 *   to direct image links
 * - a site path starting with "/", such as /images/catalog/foo.webp
 */

/** Where uploaded photos are served from (see backend/media). */
export const MEDIA_PREFIX = "/media/";
/** R2 folder for catalog photos. */
export const CATALOG_MEDIA_FOLDER = "catalog/";
/** Where photos bundled with the site live, under public/. */
export const STATIC_CATALOG_PREFIX = "/images/catalog/";

export type ImageLibrary = {
  /** Normalized key -> R2 object key, for photos uploaded in the admin. */
  uploaded: Map<string, string>;
  /** Normalized key -> file name, for photos in public/images/catalog. */
  bundled: Map<string, string>;
};

export type ResolvedImage = {
  /** URL or site path to display, or null for the placeholder. */
  image: string | null;
  /** Explains why the value couldn't be used, when it couldn't. */
  warning?: string;
};

/** "Photos/Miami Mint (1).JPG" -> "miami-mint-1". Used to match names loosely. */
export function imageKey(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  return base
    .replace(/\.(avif|gif|jpe?g|png|webp|heic|heif)$/i, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildImageLibrary(uploadedObjectKeys: Iterable<string>, bundledFileNames: Iterable<string>): ImageLibrary {
  const uploaded = new Map<string, string>();
  for (const objectKey of uploadedObjectKeys) uploaded.set(imageKey(objectKey), objectKey);
  const bundled = new Map<string, string>();
  for (const fileName of bundledFileNames) bundled.set(imageKey(fileName), fileName);
  return { uploaded, bundled };
}

function lookup(library: ImageLibrary, name: string): string | null {
  const key = imageKey(name);
  if (!key) return null;
  const objectKey = library.uploaded.get(key);
  if (objectKey) return `${MEDIA_PREFIX}${objectKey}`;
  const fileName = library.bundled.get(key);
  if (fileName) return `${STATIC_CATALOG_PREFIX}${fileName}`;
  return null;
}

/** Rewrites Google Drive and Dropbox share links to links that return the image itself. */
export function directImageUrl(url: URL): URL {
  if (url.hostname === "drive.google.com" || url.hostname === "docs.google.com") {
    const id = url.pathname.match(/\/d\/([\w-]{10,})/)?.[1] ?? url.searchParams.get("id");
    if (id) return new URL(`https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1600`);
  }
  if (url.hostname === "www.dropbox.com" || url.hostname === "dropbox.com") {
    const direct = new URL(url);
    direct.searchParams.delete("dl");
    direct.searchParams.set("raw", "1");
    return direct;
  }
  return url;
}

export function resolveImage(ref: string | null, sku: string, library: ImageLibrary): ResolvedImage {
  const value = ref?.trim() ?? "";

  if (!value) {
    return { image: lookup(library, sku) };
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return { image: null, warning: `"${value}" isn't a valid link.` };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { image: null, warning: `Only https:// links can be used for photos, not "${url.protocol}".` };
    }
    if (url.protocol === "http:") {
      url.protocol = "https:";
    }
    return { image: directImageUrl(url).toString() };
  }

  if (value.startsWith("/") && !value.startsWith("//")) {
    // A site path. Prefer an uploaded copy if the file name matches one.
    return { image: lookup(library, value) ?? value };
  }

  const found = lookup(library, value);
  if (found) return { image: found };
  return {
    image: null,
    warning: `No photo named "${value}". Upload it under Photos, or check the spelling.`,
  };
}
