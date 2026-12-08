type HeaderBag = { get(name: string): string | null };

/**
 * True when the browser reached us over HTTPS. nginx passes on the X-Forwarded-Proto of a
 * reverse proxy in front (or sets its own scheme). A client that fakes "https" over plain HTTP
 * only gets a cookie its own browser will not keep.
 */
export function isHttpsRequest(headers: HeaderBag, url?: string): boolean {
  const proto = (headers.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  if (proto) return proto === "https";
  return typeof url === "string" && url.startsWith("https://");
}

/** Adds `Secure` to a Set-Cookie value that does not have it. */
export function addSecureAttribute(cookie: string): string {
  return /;\s*secure\s*(;|$)/i.test(cookie) ? cookie : `${cookie}; Secure`;
}

/**
 * Sign-in cookies get `Secure` whenever the request came in over HTTPS, and stay usable over
 * plain HTTP on the home network. (Better Auth's own switch is per server, not per request, and
 * would also rename the cookie, signing everyone out.)
 */
export function withSecureCookies(request: { headers: HeaderBag; url?: string }, response: Response): Response {
  if (!isHttpsRequest(request.headers, request.url)) return response;
  const cookies = response.headers.getSetCookie();
  if (cookies.length === 0) return response;
  const headers = new Headers(response.headers);
  headers.delete("set-cookie");
  for (const cookie of cookies) headers.append("set-cookie", addSecureAttribute(cookie));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Public e-mail sign-up is off: accounts come from WatchTower (or an admin), never from this endpoint. */
export function isPublicSignUpPath(pathname: string): boolean {
  return /\/api\/auth\/sign-up(\/|$)/i.test(pathname);
}
