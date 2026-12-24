import assert from "node:assert/strict";
import cookieParser from "cookie-parser";
import express from "express";
import { createServer } from "node:http";

const {
  ADMIN_SESSION_COOKIE,
  createAdminLoginRateLimiter,
  clearAdminSessionCookie,
  requireAdminSession,
  setAdminSessionCookie,
  verifyAdminPin,
} = await import("../src/middlewares/admin-auth.ts");
import { requireStrictSameOrigin } from "../src/middlewares/origin.ts";

const testPin = "preview-test-pin";
const testSessionSecret = "test-only-admin-session-secret-that-is-not-for-deployment";
const previousPin = process.env.ADMIN_PIN;
const previousSessionSecret = process.env.ADMIN_SESSION_SECRET;
const rateLimitEntries = new Map();
const testRateLimitStore = {
  async increment(key, now, windowMs, maxAttempts, maxKeys) {
    let entry = rateLimitEntries.get(key);
    if (!entry && rateLimitEntries.size >= maxKeys) {
      return { attempts: maxAttempts + 1, expiresAt: now.getTime() + windowMs };
    }
    if (!entry || entry.expiresAt <= now.getTime()) {
      entry = { attempts: 1, expiresAt: now.getTime() + windowMs };
    } else {
      entry.attempts = Math.min(entry.attempts + 1, maxAttempts + 1);
    }
    rateLimitEntries.set(key, entry);
    return { ...entry };
  },
  async clear(key) {
    rateLimitEntries.delete(key);
  },
};
const testRateLimiter = createAdminLoginRateLimiter(testRateLimitStore);
const replicaRateLimiter = createAdminLoginRateLimiter(testRateLimitStore);
const app = express();
app.use(express.json());
app.use(cookieParser());

function registerAdminSessionRoute(path, rateLimiter) {
  app.post(
    path,
    requireStrictSameOrigin,
    rateLimiter.middleware,
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!verifyAdminPin(req.body?.pin ?? "")) {
        res.status(401).json({ error: "Invalid administrator PIN." });
        return;
      }
      await rateLimiter.clear(req);
      setAdminSessionCookie(res);
      res.json({ authenticated: true });
    },
  );
}

registerAdminSessionRoute("/api/admin/session", testRateLimiter);
registerAdminSessionRoute("/api/admin/session-replica", replicaRateLimiter);
app.get("/api/admin/protected", requireAdminSession, (_req, res) => {
  res.status(204).end();
});
app.post(
  "/api/admin/protected",
  requireStrictSameOrigin,
  requireAdminSession,
  (_req, res) => {
    res.status(204).end();
  },
);
app.delete("/api/admin/session", requireStrictSameOrigin, (_req, res) => {
  clearAdminSessionCookie(res);
  res.status(204).end();
});

const server = createServer(app);

async function runSecurityChecks() {
  process.env.ADMIN_PIN = testPin;
  process.env.ADMIN_SESSION_SECRET = testSessionSecret;

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;

  assert.equal(verifyAdminPin(testPin), true);
  assert.equal(verifyAdminPin(`${testPin}x`), false);

  const unauthenticated = await fetch(`${origin}/api/admin/protected`);
  assert.equal(unauthenticated.status, 401);

  const noOrigin = await fetch(`${origin}/api/admin/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: testPin }),
  });
  assert.equal(noOrigin.status, 403);

  const crossOrigin = await fetch(`${origin}/api/admin/session`, {
    method: "POST",
    headers: {
      Origin: "https://untrusted.example",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ pin: testPin }),
  });
  assert.equal(crossOrigin.status, 403);

  const login = await fetch(`${origin}/api/admin/session`, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ pin: testPin }),
  });
  assert.equal(login.status, 200);
  assert.equal(login.headers.get("cache-control"), "no-store");

  const setCookie = login.headers.get("set-cookie");
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.match(setCookie, /Path=\/api/i);
  assert.match(setCookie, /Max-Age=900/i);

  const cookie = setCookie.split(";", 1)[0];
  assert.ok(cookie.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  const authorized = await fetch(`${origin}/api/admin/protected`, {
    headers: { Cookie: cookie },
  });
  assert.equal(authorized.status, 204);

  const mutationWithoutSession = await fetch(`${origin}/api/admin/protected`, {
    method: "POST",
    headers: { Origin: origin },
  });
  assert.equal(mutationWithoutSession.status, 401);

  const crossOriginMutation = await fetch(`${origin}/api/admin/protected`, {
    method: "POST",
    headers: {
      Origin: "https://untrusted.example",
      Cookie: cookie,
    },
  });
  assert.equal(crossOriginMutation.status, 403);

  const sameOriginMutation = await fetch(`${origin}/api/admin/protected`, {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: cookie,
    },
  });
  assert.equal(sameOriginMutation.status, 204);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const sessionPath =
      attempt % 2 === 0 ? "/api/admin/session" : "/api/admin/session-replica";
    const response = await fetch(`${origin}${sessionPath}`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pin: "wrong-preview-test-pin" }),
    });
    assert.equal(response.status, 401);
  }

  const limited = await fetch(`${origin}/api/admin/session`, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ pin: testPin }),
  });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);

  const logout = await fetch(`${origin}/api/admin/session`, {
    method: "DELETE",
    headers: { Origin: origin },
  });
  assert.equal(logout.status, 204);
  const clearedCookie = logout.headers.get("set-cookie") ?? "";
  assert.match(clearedCookie, new RegExp(`^${ADMIN_SESSION_COOKIE}=;`));
  assert.match(clearedCookie, /Expires=/i);

  const oldSecret = process.env.ADMIN_SESSION_SECRET;
  delete process.env.ADMIN_SESSION_SECRET;
  try {
    const unavailable = await fetch(`${origin}/api/admin/protected`);
    assert.equal(unavailable.status, 503);
  } finally {
    process.env.ADMIN_SESSION_SECRET = oldSecret;
  }
}

try {
  await runSecurityChecks();
  console.log("Administrator session security checks passed.");
} catch (error) {
  console.error("Administrator session security checks failed:", error);
  process.exitCode = 1;
} finally {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  if (previousPin === undefined) delete process.env.ADMIN_PIN;
  else process.env.ADMIN_PIN = previousPin;
  if (previousSessionSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
  else process.env.ADMIN_SESSION_SECRET = previousSessionSecret;
}
