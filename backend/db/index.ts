import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.ts";

export type Database = ReturnType<typeof drizzle<typeof schema>>;

export function getDb(): Database {
  if (!env.DB) {
    throw new Error("The D1 binding `DB` is missing. Check d1_databases in wrangler.jsonc.");
  }
  return drizzle(env.DB, { schema });
}

/** True when an error means the tables don't exist yet, i.e. migrations haven't been applied. */
export function isMissingTableError(error: unknown): boolean {
  const messages: string[] = [];
  for (let current = error; current instanceof Error; current = current.cause) messages.push(current.message);
  return messages.some((message) => message.includes("no such table"));
}
