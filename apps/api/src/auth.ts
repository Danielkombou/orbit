import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { db } from "@orbit/database";

function createAuth() {
  return betterAuth({
    baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3001",
    database: drizzleAdapter(db, {
      provider: "pg",
    }),
    emailAndPassword: {
      enabled: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // 1 day
    },
    trustedOrigins: [
      process.env.CLIENT_ORIGIN || "http://localhost:3002",
      process.env.BETTER_AUTH_URL || "http://localhost:3001",
    ],
  });
}

// `ReturnType<typeof betterAuth>` is `Auth<BetterAuthOptions>`. Auth is
// invariant in its options, so the instance inferred from this config is not
// assignable to that default. Capture the concrete return type instead.
type AuthInstance = ReturnType<typeof createAuth>;

let _auth: AuthInstance | null = null;

function getAuth() {
  if (!_auth) {
    _auth = createAuth();
  }
  return _auth;
}

// Proxy so `auth` can be used like a direct export. Creation stays lazy so
// env vars loaded after this module is imported are visible on first use.
export const auth = new Proxy({} as AuthInstance, {
  get(_target, prop) {
    const instance = getAuth();
    return instance[prop as keyof AuthInstance];
  },
});

export type Session = typeof auth.$Infer.Session;
