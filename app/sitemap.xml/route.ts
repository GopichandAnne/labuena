import { env } from "cloudflare:workers";

/** The public pages, for search engines. Products are listed on /catalog. */
const PAGES = [
  { path: "/", changefreq: "weekly", priority: "1.0" },
  { path: "/catalog", changefreq: "daily", priority: "0.9" },
  { path: "/terms", changefreq: "yearly", priority: "0.2" },
  { path: "/privacy", changefreq: "yearly", priority: "0.2" },
  { path: "/accessibility", changefreq: "yearly", priority: "0.2" },
];

export function GET(request: Request) {
  const configured = String((env as unknown as Record<string, unknown>).SITE_URL ?? "");
  const origin = /^https:\/\//.test(configured) ? configured.replace(/\/$/, "") : new URL(request.url).origin;
  const urls = PAGES.map(({ path, changefreq, priority }) => `  <url><loc>${origin}${path}</loc><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
