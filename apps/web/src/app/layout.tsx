import type { Metadata, Viewport } from "next";
import "../index.css";
import Providers from "@/components/providers";
import AuthGuard from "@/components/auth-guard";
import BundleWatch from "@/components/bundle-watch";
import AppLayout from "@/components/app-layout";
import {
  BRAND_THEME_COLOR,
  PRODUCT_DESCRIPTION,
  PRODUCT_NAME,
} from "@/lib/brand";

/**
 * Absolute base for og:image and other metadata URLs. The web app is a static export, so this is
 * fixed when the image is built: set NEXT_PUBLIC_APP_URL at build time to use another domain.
 */
const METADATA_BASE = process.env.NEXT_PUBLIC_APP_URL || "https://247.midweststreams.us";

export const metadata: Metadata = {
  metadataBase: new URL(METADATA_BASE),
  title: PRODUCT_NAME,
  description: PRODUCT_DESCRIPTION,
  applicationName: PRODUCT_NAME,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-48.png", sizes: "48x48", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    title: PRODUCT_NAME,
    description: PRODUCT_DESCRIPTION,
    images: [{ url: "/og.png", width: 1200, height: 630, alt: PRODUCT_NAME }],
  },
  twitter: {
    card: "summary_large_image",
    title: PRODUCT_NAME,
    description: PRODUCT_DESCRIPTION,
    images: ["/og.png"],
  },
};

export const viewport: Viewport = {
  themeColor: BRAND_THEME_COLOR,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <Providers>
          <BundleWatch />
          <AuthGuard>
            <AppLayout>
              {children}
            </AppLayout>
          </AuthGuard>
        </Providers>
      </body>
    </html>
  );
}
