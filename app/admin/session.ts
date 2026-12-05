import { cookies } from "next/headers";
import { SESSION_COOKIE, isValidSession } from "../../backend/auth/admin.ts";

/** True when the current request carries a valid admin session cookie. */
export async function hasAdminSession(): Promise<boolean> {
  return isValidSession((await cookies()).get(SESSION_COOKIE)?.value);
}
