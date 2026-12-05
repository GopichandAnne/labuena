// In-memory stand-in for an R2 bucket, covering what backend/media uses.
export class TestR2 {
  objects = new Map();

  async put(key, value, options = {}) {
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(await new Response(value).arrayBuffer());
    const object = { key, size: bytes.length, uploaded: new Date(), httpEtag: `"${key}-${bytes.length}"`, httpMetadata: options.httpMetadata ?? {}, bytes };
    this.objects.set(key, object);
    return object;
  }
  async get(key) {
    const object = this.objects.get(key);
    if (!object) return null;
    return { ...object, body: new Blob([object.bytes]).stream() };
  }
  async list({ prefix = "" } = {}) {
    return { objects: [...this.objects.values()].filter((object) => object.key.startsWith(prefix)), truncated: false };
  }
  async delete(keys) {
    for (const key of [keys].flat()) this.objects.delete(key);
  }
}
