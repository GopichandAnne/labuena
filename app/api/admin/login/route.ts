import { adminPassword, allowLoginAttempt, checkSameOrigin, createSessionValue, passwordMatches, sessionCookie } from "../../../../backend/auth/admin.ts";

function redirect(request: Request, path: string, cookie?: string) {
  const headers = new Headers({ location: new URL(path, request.url).toString() });
  if (cookie) headers.set("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/** The sign-in form posts here. */
export async function POST(request: Request) {
  if (!checkSameOrigin(request)) return new Response("Cross-site request refused.", { status: 403 });
  if (!adminPassword()) return redirect(request, "/admin/login?error=setup");
  if (!(await allowLoginAttempt(request))) return redirect(request, "/admin/login?error=wait");

  const form = await request.formData().catch(() => null);
  const password = form?.get("password");
  if (typeof password !== "string" || !(await passwordMatches(password))) {
    return redirect(request, "/admin/login?error=password");
  }
  return redirect(request, "/admin/inventory", sessionCookie(request, await createSessionValue()));
}
