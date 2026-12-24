import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { eq, lte, sql } from "drizzle-orm";
import jwt from "jsonwebtoken";

export const ADMIN_SESSION_COOKIE = "andy_homecare_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 15 * 60;

const ADMIN_SESSION_PATH = "/api";
const ADMIN_SESSION_ISSUER = "andy-homecare-connect";
const ADMIN_SESSION_AUDIENCE = "andy-homecare-admin";
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;
const ADMIN_LOGIN_MAX_KEYS = 5000;

type LoginAttemptWindow = {
  attempts: number;
  expiresAt: number;
};

export type AdminLoginAttemptStore = {
  increment(
    key: string,
    now: Date,
    windowMs: number,
    maxAttempts: number,
    maxKeys: number,
  ): Promise<LoginAttemptWindow>;
  clear(key: string): Promise<void>;
};

function sessionSecret(): string | undefined {
  const secret = process.env.ADMIN_SESSION_SECRET;
  return secret && Buffer.byteLength(secret, "utf8") >= 32 ? secret : undefined;
}

function rateLimitKey(req: Request): string | undefined {
  const secret = sessionSecret();
  if (!secret) return undefined;

  const address = req.ip || req.socket.remoteAddress || "unknown";
  return createHmac("sha256", secret).update(address).digest("hex");
}

const postgresAdminLoginAttemptStore: AdminLoginAttemptStore = {
  async increment(key, now, windowMs, maxAttempts, maxKeys) {
    const { adminLoginAttemptsTable, db } = await import("@workspace/db");
    return db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE admin_login_attempts IN SHARE ROW EXCLUSIVE MODE`);
      await tx
        .delete(adminLoginAttemptsTable)
        .where(lte(adminLoginAttemptsTable.windowExpiresAt, now));

      const [existing] = await tx
        .select({ ipHash: adminLoginAttemptsTable.ipHash })
        .from(adminLoginAttemptsTable)
        .where(eq(adminLoginAttemptsTable.ipHash, key))
        .limit(1);

      if (!existing) {
        const [countRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(adminLoginAttemptsTable);
        if (countRow.count >= maxKeys) {
          return {
            attempts: maxAttempts + 1,
            expiresAt: now.getTime() + windowMs,
          };
        }
      }

      const expiresAt = new Date(now.getTime() + windowMs);
      const [attempt] = await tx
        .insert(adminLoginAttemptsTable)
        .values({
          ipHash: key,
          attempts: 1,
          windowExpiresAt: expiresAt,
        })
        .onConflictDoUpdate({
          target: adminLoginAttemptsTable.ipHash,
          set: {
            attempts: sql`CASE
              WHEN ${adminLoginAttemptsTable.windowExpiresAt} <= ${now} THEN 1
              WHEN ${adminLoginAttemptsTable.attempts} <= ${maxAttempts}
                THEN ${adminLoginAttemptsTable.attempts} + 1
              ELSE ${adminLoginAttemptsTable.attempts}
            END`,
            windowExpiresAt: sql`CASE
              WHEN ${adminLoginAttemptsTable.windowExpiresAt} <= ${now} THEN ${expiresAt}
              ELSE ${adminLoginAttemptsTable.windowExpiresAt}
            END`,
          },
        })
        .returning({
          attempts: adminLoginAttemptsTable.attempts,
          windowExpiresAt: adminLoginAttemptsTable.windowExpiresAt,
        });

      if (!attempt) {
        throw new Error("Failed to record administrator sign-in attempt.");
      }

      return {
        attempts: attempt.attempts,
        expiresAt: attempt.windowExpiresAt.getTime(),
      };
    });
  },
  async clear(key) {
    const { adminLoginAttemptsTable, db } = await import("@workspace/db");
    await db
      .delete(adminLoginAttemptsTable)
      .where(eq(adminLoginAttemptsTable.ipHash, key));
  },
};

export function createAdminLoginRateLimiter(store: AdminLoginAttemptStore) {
  const keyForRequest = (req: Request): string | undefined => rateLimitKey(req);

  const middleware: RequestHandler = async (req, res, next) => {
    const key = keyForRequest(req);
    if (!key) {
      res.status(503).json({ error: "Administrator sessions are not configured." });
      return;
    }

    const now = new Date();
    const attemptWindow = await store.increment(
      key,
      now,
      ADMIN_LOGIN_WINDOW_MS,
      ADMIN_LOGIN_MAX_ATTEMPTS,
      ADMIN_LOGIN_MAX_KEYS,
    );

    if (attemptWindow.attempts > ADMIN_LOGIN_MAX_ATTEMPTS) {
      res.setHeader(
        "Retry-After",
        String(Math.max(1, Math.ceil((attemptWindow.expiresAt - now.getTime()) / 1000))),
      );
      res.status(429).json({ error: "Too many administrator sign-in attempts." });
      return;
    }

    next();
  };

  const clear = async (req: Request): Promise<void> => {
    const key = keyForRequest(req);
    if (!key) {
      throw new Error("Administrator sessions are not configured.");
    }
    await store.clear(key);
  };

  return { middleware, clear };
}

const postgresAdminLoginRateLimiter = createAdminLoginRateLimiter(
  postgresAdminLoginAttemptStore,
);
export const adminLoginRateLimit = postgresAdminLoginRateLimiter.middleware;
export const clearAdminLoginRateLimit = postgresAdminLoginRateLimiter.clear;

function sessionCookieAttributes() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "strict" as const,
    path: ADMIN_SESSION_PATH,
  };
}

export function verifyAdminPin(pin: string): boolean {
  const configuredPin = process.env.ADMIN_PIN;
  if (!configuredPin) return false;

  const expected = Buffer.from(configuredPin, "utf8");
  const supplied = Buffer.from(pin, "utf8");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function setAdminSessionCookie(res: Response): boolean {
  const secret = sessionSecret();
  if (!secret) return false;

  const token = jwt.sign(
    { scope: "admin" },
    secret,
    {
      algorithm: "HS256",
      audience: ADMIN_SESSION_AUDIENCE,
      expiresIn: ADMIN_SESSION_TTL_SECONDS,
      issuer: ADMIN_SESSION_ISSUER,
      subject: "admin",
    },
  );

  res.cookie(ADMIN_SESSION_COOKIE, token, {
    ...sessionCookieAttributes(),
    maxAge: ADMIN_SESSION_TTL_SECONDS * 1000,
  });
  return true;
}

export function clearAdminSessionCookie(res: Response): void {
  res.clearCookie(ADMIN_SESSION_COOKIE, sessionCookieAttributes());
}

export const requireAdminSession: RequestHandler = (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");

  const secret = sessionSecret();
  if (!secret) {
    res.status(503).json({ error: "Administrator sessions are not configured." });
    return;
  }

  const token = req.cookies?.[ADMIN_SESSION_COOKIE];
  if (!token) {
    res.status(401).json({ error: "Administrator authentication required." });
    return;
  }

  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      audience: ADMIN_SESSION_AUDIENCE,
      issuer: ADMIN_SESSION_ISSUER,
    });
    if (
      typeof payload !== "object" ||
      payload.sub !== "admin" ||
      payload.scope !== "admin"
    ) {
      res.status(401).json({ error: "Invalid administrator session." });
      return;
    }
  } catch {
    res.status(401).json({ error: "Invalid or expired administrator session." });
    return;
  }

  next();
};

