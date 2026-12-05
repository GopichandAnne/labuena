import { checkSameOrigin, sessionCookie } from "../../../../backend/auth/admin.ts";

export async function POST(request: Request) {
  if (!checkSameOrigin(request)) return new Response("Cross-site request refused.", { status: 403 });
  return new Response(null, {
    status: 303,
    headers: { location: new URL("/admin/login", request.url).toString(), "set-cookie": sessionCookie(request, "", 0) },
  });
}
