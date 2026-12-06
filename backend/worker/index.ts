/** Cloudflare Worker entry point. `Env` comes from worker-configuration.d.ts (`npm run cf-typegen`). */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import { sendBackInStockAlerts } from "../stock-alerts/service.ts";
import handler from "vinext/server/app-router-entry";
import { MEDIA_PREFIX } from "../inventory/images.ts";
import { servePhoto } from "../media/photos.ts";
import { getDb } from "../db/index.ts";
import { checkoutConfig } from "../orders/config.ts";
import { runOrderMaintenance } from "../payments/service.ts";
import { retryNotifications } from "../notifications/service.ts";
import { handleInventoryEmail } from "../inventory/inbound.ts";

/** Bindings added by the Cloudflare Vite plugin at build time, on top of wrangler.jsonc's. */
type WorkerEnv = Env & { ASSETS: Fetcher; IMAGES: ImagesBinding };

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Product photos uploaded from the admin, stored in R2.
    if (url.pathname.startsWith(MEDIA_PREFIX)) {
      return servePhoto(request, env.MEDIA);
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format: format as ImageOutputOptions["format"], quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },

  /**
   * Email Routing: inventory reports mailed to the shop's inventory address
   * (e.g. a scheduled Modisoft report) are imported automatically.
   */
  async email(message: Parameters<typeof handleInventoryEmail>[0], _env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(handleInventoryEmail(message).catch((error) => console.error("Inventory email failed", error)));
  },

  /** Cron trigger (wrangler.jsonc): confirm late card payments, release unpaid holds, retry texts, send back-in-stock alerts. */
  async scheduled(_controller: unknown, _env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runOrderMaintenance(getDb(), checkoutConfig()).then(
        ({ paid, expired }) => console.log(`Order upkeep: ${paid} payment(s) recorded, ${expired} unpaid order(s) released.`),
        (error) => console.error("Order upkeep failed", error),
      ),
    );
    ctx.waitUntil(
      sendBackInStockAlerts(getDb()).then(
        (sent) => sent && console.log(`Back-in-stock alerts: ${sent} sent.`),
        (error) => console.error("Back-in-stock alerts failed", error),
      ),
    );
    ctx.waitUntil(
      retryNotifications(getDb()).then(
        (sent) => sent && console.log(`Retried texts: ${sent} sent.`),
        (error) => console.error("Text retry failed", error),
      ),
    );
  },
};

export default worker;
