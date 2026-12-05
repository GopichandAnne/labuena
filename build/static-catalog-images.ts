import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const VIRTUAL_ID = "virtual:static-catalog-images";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
const IMAGE_FILE = /\.(avif|gif|jpe?g|png|webp)$/i;

/**
 * Exposes the file names in public/images/catalog as a virtual module, so the
 * inventory import can match a spreadsheet's "Image" column against photos that
 * ship with the site without a network round trip per row.
 */
export function staticCatalogImages(): Plugin {
  let directory = "";

  return {
    name: "static-catalog-images",
    configResolved(config) {
      directory = resolve(config.root, "public", "images", "catalog");
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : undefined;
    },
    async load(id) {
      if (id !== RESOLVED_ID) return undefined;
      this.addWatchFile(directory);
      const names = (await readdir(directory).catch(() => [])).filter((name) => IMAGE_FILE.test(name)).sort();
      return `export default ${JSON.stringify(names)};`;
    },
  };
}
