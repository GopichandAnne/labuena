import type { Metadata } from "next";
import "./globals.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: "La Buena Smoke & Vape | North Austin",
  description:
    "North Austin smoke shop at 10014 N Lamar Blvd: premium cigars, cigarillos and wraps, hookah and shisha, kratom, papers and glass. Order online for pickup or local delivery. 21+.",
  metadataBase: new URL(process.env.SITE_URL ?? "https://labuena.annen315.workers.dev"),
  openGraph: {
    type: "website",
    siteName: "La Buena Smoke & Vape",
    title: "La Buena Smoke & Vape | North Austin",
    description: "North Austin smoke shop at 10014 N Lamar Blvd: premium cigars, cigarillos and wraps, hookah and shisha, kratom, papers and glass. Order online for pickup or local delivery. 21+.",
    images: [{ url: `${basePath}/og-image.jpg`, width: 1200, height: 630, alt: "La Buena Smoke & Vape, 10014 N Lamar Blvd, Austin" }],
    locale: "en_US",
  },
  twitter: { card: "summary_large_image", title: "La Buena Smoke & Vape | North Austin", description: "North Austin smoke shop at 10014 N Lamar Blvd: premium cigars, cigarillos and wraps, hookah and shisha, kratom, papers and glass. Order online for pickup or local delivery. 21+.", images: [`${basePath}/og-image.jpg`] },
  icons: {
    icon: `${basePath}/man-logo-mark.svg`,
    apple: `${basePath}/man-logo-mark.png`,
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400..700&amp;display=swap" />
        <link rel="preload" href={`${basePath}/man-logo-mark.svg`} as="image" type="image/svg+xml" />
      </head>
      <body>{children}</body>
    </html>
  );
}
