import { SignJWT, jwtVerify } from "jose";
import type { RequestHandler } from "express";
import type { AppConfigEnv } from "../env.js";
import { forbiddenError, unauthenticatedError } from "./errors.js";

export interface SessionClaims {
  sub: string; // user id
  username: string;
  displayName: string;
  roles: string[];
}

export const SESSION_COOKIE = "ipa_session";
const SESSION_TTL_HOURS = 12;

export function sessionCookieOptions(env: AppConfigEnv, isHttps = false) {
  return {
    httpOnly: true,
    sameSite: "lax",
    // Secure follows the actual request scheme (trust proxy + X-Forwarded-Proto):
    // the LAN/compose deployment runs plain HTTP, so a hard-coded Secure flag
    // would make browsers silently drop the session cookie. A TLS-terminating
    // proxy flips it on automatically.
    secure: isHttps,
    maxAge: SESSION_TTL_HOURS * 60 * 60 * 1000,
    path: "/",
  } as const;
}

export function createSessionToken(claims: SessionClaims, sessionSecret: string): Promise<string> {
  return new SignJWT({
    username: claims.username,
    displayName: claims.displayName,
    roles: claims.roles,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_HOURS}h`)
    .sign(new TextEncoder().encode(sessionSecret));
}

export async function verifySessionToken(
  token: string,
  sessionSecret: string,
): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(sessionSecret));
    if (typeof payload.sub !== "string") {
      return null;
    }
    const { username, displayName, roles } = payload;
    if (
      typeof username !== "string" ||
      typeof displayName !== "string" ||
      !Array.isArray(roles) ||
      roles.length === 0 ||
      !roles.every((role): role is string => typeof role === "string")
    ) {
      return null;
    }
    return { sub: payload.sub, username, displayName, roles };
  } catch {
    return null;
  }
}

export function requireAuth(env: AppConfigEnv): RequestHandler {
  return async (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE];
    const claims =
      typeof token === "string" ? await verifySessionToken(token, env.SESSION_SECRET) : null;
    if (!claims) {
      next(unauthenticatedError());
      return;
    }
    req.session = claims;
    next();
  };
}

/** Role check from session claims; 403 is identical whether the resource exists or not. */
export function requireRole(role: string): RequestHandler {
  return (req, _res, next) => {
    if (!req.session?.roles.includes(role)) {
      next(forbiddenError());
      return;
    }
    next();
  };
}

/** Narrow req.session after requireAuth ran (keeps the type checker honest). */
export function requireSession(req: { session?: SessionClaims }): SessionClaims {
  if (!req.session) {
    throw unauthenticatedError();
  }
  return req.session;
}
