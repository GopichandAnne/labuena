// Test stand-in for the "cloudflare:workers" module. Tests set the bindings
// with setTestEnv() before calling server code.
export const env = {};

export function setTestEnv(bindings) {
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, bindings);
}

// Background work queued with waitUntil(); tests await it with flushWaitUntil().
const pending = [];
export function waitUntil(promise) {
  pending.push(promise);
}
export async function flushWaitUntil() {
  while (pending.length) await pending.shift();
}
