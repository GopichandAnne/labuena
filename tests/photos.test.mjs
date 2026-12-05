import assert from "node:assert/strict";
import test from "node:test";
import { isPhotoKey, listPhotos, photoObjectKey, savePhoto, servePhoto, sniffPhotoType } from "../backend/media/photos.ts";
import { TestR2 } from "./support/r2.mjs";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = new Uint8Array([...new TextEncoder().encode("RIFF"), 0, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 ")]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

test("photo type comes from the file's bytes, not its name", () => {
  assert.equal(sniffPhotoType(PNG), "image/png");
  assert.equal(sniffPhotoType(WEBP), "image/webp");
  assert.equal(sniffPhotoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffPhotoType(SVG), null);
});

test("photo keys are tidy, and only tidy keys are accepted", () => {
  assert.equal(photoObjectKey("IMG 1234 (2).JPG", "image/webp"), "catalog/img-1234-2.webp");
  assert.equal(photoObjectKey("???.png", "image/png"), "catalog/photo.png");
  assert.ok(isPhotoKey("catalog/gb-1.webp"));
  for (const key of ["catalog/../secret.webp", "other/a.webp", "catalog/a.svg", "catalog/.webp", "catalog/A.webp"]) {
    assert.ok(!isPhotoKey(key), key);
  }
});

test("saving a photo replaces one with the same name in another format, and rejects non-images", async () => {
  const bucket = new TestR2();
  await savePhoto(bucket, new File([PNG], "GB-1.png"));
  const saved = await savePhoto(bucket, new File([WEBP], "gb-1.webp"));
  assert.deepEqual(saved.url, "/media/catalog/gb-1.webp");
  assert.deepEqual((await listPhotos(bucket)).map((photo) => photo.key), ["catalog/gb-1.webp"]);
  await assert.rejects(savePhoto(bucket, new File([SVG], "logo.png")), /isn't a JPG, PNG/);
});

test("photos are served with their stored type, and anything else is a 404", async () => {
  const bucket = new TestR2();
  await savePhoto(bucket, new File([PNG], "a.png"));
  const response = await servePhoto(new Request("http://shop.test/media/catalog/a.png"), bucket);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), PNG);
  for (const path of ["/media/catalog/missing.png", "/media/catalog/..%2Fa.png", "/media/other/a.png"]) {
    assert.equal((await servePhoto(new Request(`http://shop.test${path}`), bucket)).status, 404, path);
  }
  assert.equal((await servePhoto(new Request("http://shop.test/media/catalog/a.png", { method: "DELETE" }), bucket)).status, 404);
});
