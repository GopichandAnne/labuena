const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** Product photos are either site paths (prefixed with the base path) or full https:// links. */
export function imageSrc(image: string) {
  return image.startsWith("/") ? `${basePath}${image}` : image;
}
