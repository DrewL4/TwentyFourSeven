import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { isPublicSignUpPath, withSecureCookies } from "@/lib/auth-cookies";
import { toNextJsHandler } from "better-auth/next-js";

const handlers = toNextJsHandler(auth.handler);

export async function GET(request: NextRequest) {
  return withSecureCookies(request, await handlers.GET(request));
}

export async function POST(request: NextRequest) {
  // Server code still creates accounts (WatchTower sign-in, first admin) through auth.api.
  if (isPublicSignUpPath(request.nextUrl.pathname)) {
    return NextResponse.json(
      { message: "Sign-up is turned off. Sign in with WatchTower.", code: "SIGN_UP_DISABLED" },
      { status: 404 },
    );
  }
  return withSecureCookies(request, await handlers.POST(request));
}
