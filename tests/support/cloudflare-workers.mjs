// Test stand-in for the "cloudflare:workers" module. Tests set the bindings
// with setTestEnv() before calling server code.
export const env = {};

export function setTestEnv(bindings) {
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, bindings);
}
