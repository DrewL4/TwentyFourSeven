import { NextRequest, NextResponse } from "next/server";

/**
 * CORS only for origins listed in TRUSTED_ORIGINS / CORS_ORIGIN (for example the web dev
 * server on another port). The app itself is served from the same origin as the API, so
 * production needs none of this; unknown origins get no CORS headers at all.
 */
function allowedOrigin(request: NextRequest): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const list = `${process.env.TRUSTED_ORIGINS || ""},${process.env.CORS_ORIGIN || ""}`
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return list.includes(origin.replace(/\/$/, "")) ? origin : null;
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
    Vary: "Origin",
  };
}

export function middleware(request: NextRequest) {
  const origin = allowedOrigin(request);
  if (request.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 200,
      headers: origin ? { ...corsHeaders(origin), "Access-Control-Max-Age": "86400" } : {},
    });
  }

  const res = NextResponse.next();
  if (origin) {
    for (const [k, v] of Object.entries(corsHeaders(origin))) res.headers.set(k, v);
  }
  return res;
}

export const config = {
  matcher: ["/api/:path*", "/rpc/:path*"],
};
