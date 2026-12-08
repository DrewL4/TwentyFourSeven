import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import prisma from "../../prisma";

// Parse trusted origins from environment variable
const getTrustedOrigins = () => {
  const trustedOrigins = process.env.TRUSTED_ORIGINS || process.env.CORS_ORIGIN || "";
  return trustedOrigins.split(",").map(origin => origin.trim()).filter(Boolean);
};

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "sqlite"
  }),
  trustedOrigins: getTrustedOrigins(),
  emailAndPassword: {
    enabled: true,
  },
  // Add credentials provider for custom authentication
  advanced: {
    database: {
      // better-auth 1.4 moved this off advanced.generateId
      generateId: () => crypto.randomUUID(),
    },
    crossSubDomainCookies: {
      enabled: false
    },
    // Keeps the cookie name without the __Secure- prefix, so the same sign-in works over HTTPS
    // and plain HTTP on the home network. `Secure` is added per request over HTTPS (lib/auth-cookies.ts).
    useSecureCookies: false,
    defaultCookieAttributes: {
      sameSite: "lax",
      httpOnly: true,
    }
  },
});

// Export auth options for compatibility with next-auth patterns
export const authOptions = {
  adapter: prismaAdapter(prisma, { provider: "sqlite" }),
  providers: [],
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
  },
};



