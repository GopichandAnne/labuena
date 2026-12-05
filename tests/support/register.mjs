// Loaded with `node --import ./tests/support/register.mjs` so that imports of
// "cloudflare:workers" resolve to the test stand-in.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        if (specifier === "cloudflare:workers") {
          return { url: ${JSON.stringify(new URL("./cloudflare-workers.mjs", import.meta.url).href)}, shortCircuit: true };
        }
        return next(specifier, context);
      }
    `),
);
