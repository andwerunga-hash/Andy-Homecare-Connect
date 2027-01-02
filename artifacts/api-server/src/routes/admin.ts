import { Router, type IRouter } from "express";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, usersTable, paymentsTable } from "@workspace/db";
import {
  CreateAdminSessionBody,
  AdminApproveUserParams,
  AdminRejectUserParams,
} from "@workspace/api-zod";
import { publicUser } from "../lib/public-user";
import { requireStrictSameOrigin } from "../middlewares/auth";
import {
  adminLoginRateLimit,
  clearAdminLoginRateLimit,
  clearAdminSessionCookie,
  requireAdminSession,
  setAdminSessionCookie,
  verifyAdminPin,
} from "../middlewares/admin-auth";
const router: IRouter = Router();

router.post(
  "/admin/session",
  requireStrictSameOrigin,
  adminLoginRateLimit,
  async (req, res): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");

    if (!process.env.ADMIN_PIN || !process.env.ADMIN_SESSION_SECRET) {
      res.status(503).json({ error: "Administrator authentication is not configured." });
      return;
    }

    const parsed = CreateAdminSessionBody.safeParse(req.body);
    if (!parsed.success || !verifyAdminPin(parsed.data.pin)) {
      res.status(401).json({ error: "Invalid administrator PIN." });
      return;
    }

    await clearAdminLoginRateLimit(req);

    if (!setAdminSessionCookie(res)) {
      res.status(503).json({ error: "Administrator sessions are not configured." });
      return;
    }

    res.json({ authenticated: true });
  },
);

router.get("/admin/session", requireAdminSession, (_req, res): void => {
  res.json({ authenticated: true });
});

router.delete("/admin/session", requireStrictSameOrigin, (_req, res): void => {
  res.setHeader("Cache-Control", "no-store");
  clearAdminSessionCookie(res);
  res.status(204).end();
});

// GET /admin/dashboard — all users joined with their payment info
router.get("/admin/dashboard", requireAdminSession, async (_req, res): Promise<void> => {
  const users = await db
    .select()
    .from(usersTable)
    .orderBy(usersTable.registeredAt);

  const payments = await db
    .select()
    .from(paymentsTable)
    .orderBy(desc(paymentsTable.submittedAt));
  const paymentMap = new Map<number, (typeof payments)[number]>();
  for (const payment of payments) {
    if (!paymentMap.has(payment.userId)) paymentMap.set(payment.userId, payment);
  }

  const result = users.map((u) => {
    const payment = paymentMap.get(u.id);
    return {
      ...publicUser(u),
      needsAccountClaim:
        u.registrationFlow === "legacy" &&
        u.accountStatus === "active" &&
        u.passwordHash === null,
      paymentId: payment?.id ?? null,
      mpesaCode: payment?.mpesaReceiptNumber ?? payment?.mpesaCode ?? null,
      paymentAmount: payment?.amount ?? null,
      paymentStatus: payment?.status ?? null,
      paymentSubmittedAt: payment?.submittedAt?.toISOString() ?? null,
    };
  });

  res.json(result);
});

router.post("/admin/claim/:userId", requireStrictSameOrigin, requireAdminSession, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.userId)
    ? req.params.userId[0]
    : req.params.userId;
  const params = AdminApproveUserParams.safeParse({ userId: parseInt(rawId, 10) });

  if (!params.success) {
    res.status(400).json({ error: "Invalid user ID." });
    return;
  }

  const [user] = await db
    .select({
      id: usersTable.id,
      fullName: usersTable.fullName,
      passwordHash: usersTable.passwordHash,
      registrationFlow: usersTable.registrationFlow,
      accountStatus: usersTable.accountStatus,
    })
    .from(usersTable)
    .where(eq(usersTable.id, params.data.userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (
    user.registrationFlow !== "legacy" ||
    user.accountStatus !== "active" ||
    user.passwordHash !== null
  ) {
    res.status(409).json({ error: "This account is not eligible for a legacy account claim." });
    return;
  }

  const claimToken = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const [updated] = await db
    .update(usersTable)
    .set({
      accountClaimTokenHash: createHash("sha256").update(claimToken).digest("hex"),
      accountClaimExpiresAt: expiresAt,
    })
    .where(and(
      eq(usersTable.id, user.id),
      eq(usersTable.registrationFlow, "legacy"),
      eq(usersTable.accountStatus, "active"),
      isNull(usersTable.passwordHash),
    ))
    .returning({ id: usersTable.id });

  if (!updated) {
    res.status(409).json({ error: "This account is no longer eligible for a claim." });
    return;
  }

  res.json({
    userId: user.id,
    fullName: user.fullName,
    claimToken,
    expiresAt: expiresAt.toISOString(),
  });
});

// GET /admin/revenue — verified payment revenue summary
router.get("/admin/revenue", requireAdminSession, async (_req, res): Promise<void> => {
  const verifiedPayments = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.status, "verified"));

  const approvedProfiles = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.paymentVerified, true));

  const totalRevenue = verifiedPayments.reduce(
    (total, payment) => total + (payment.amount ?? 0),
    0,
  );

  res.json({
    totalRevenue,
    approvedProfiles: approvedProfiles.length,
    verifiedPayments: verifiedPayments.length,
  });
});

// POST /admin/approve/:userId
router.post("/admin/approve/:userId", requireStrictSameOrigin, requireAdminSession, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.userId)
    ? req.params.userId[0]
    : req.params.userId;
  const params = AdminApproveUserParams.safeParse({ userId: parseInt(rawId, 10) });

  if (!params.success) {
    res.status(400).json({ error: "Invalid user ID." });
    return;
  }

  const [existingUser] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, params.data.userId))
    .limit(1);

  if (!existingUser) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.userId, params.data.userId))
    .orderBy(desc(paymentsTable.submittedAt))
    .limit(1);

  if (
    existingUser.registrationFlow === "payment_first" &&
    (payment?.status !== "pending" || (payment.paymentMethod === "stk" && !payment.paymentConfirmed))
  ) {
    res.status(400).json({ error: "A pending payment is required before approval." });
    return;
  }

  const user = await db.transaction(async (tx) => {
    if (payment) {
      const [verifiedPayment] = await tx
        .update(paymentsTable)
        .set({ status: "verified" })
        .where(
          existingUser.registrationFlow === "payment_first"
            ? and(
                eq(paymentsTable.id, payment.id),
                eq(paymentsTable.status, "pending"),
              )
            : eq(paymentsTable.id, payment.id),
        )
        .returning({ id: paymentsTable.id });
      if (!verifiedPayment) {
        throw new Error("Payment changed while it was being approved.");
      }
    }

    const [updatedUser] = await tx
      .update(usersTable)
      .set({
        paymentVerified: true,
        accountStatus:
          existingUser.registrationFlow === "payment_first" &&
          !existingUser.profileCompleted
            ? "pending_profile"
            : "active",
      })
      .where(eq(usersTable.id, params.data.userId))
      .returning();

    return updatedUser;
  });

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  // Notify user via WhatsApp (fire & forget)

  res.json(publicUser(user));
});

// DELETE /admin/user/:userId
router.delete("/admin/user/:userId", requireStrictSameOrigin, requireAdminSession, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.userId)
    ? req.params.userId[0]
    : req.params.userId;
  const userId = parseInt(rawId, 10);

  if (Number.isNaN(userId)) {
    res.status(400).json({ error: "Invalid user ID." });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId));

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  if (user.role !== "housekeeper" && user.role !== "employer") {
    res.status(403).json({ error: "This account cannot be deleted here" });
    return;
  }

  await db
    .delete(paymentsTable)
    .where(eq(paymentsTable.userId, userId));

  const deletedUsers = await db
    .delete(usersTable)
    .where(eq(usersTable.id, userId))
    .returning({ id: usersTable.id });

  res.json({ success: deletedUsers.length > 0, deletedUserId: userId });
});

// POST /admin/reject/:userId
router.post("/admin/reject/:userId", requireStrictSameOrigin, requireAdminSession, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.userId)
    ? req.params.userId[0]
    : req.params.userId;
  const params = AdminRejectUserParams.safeParse({ userId: parseInt(rawId, 10) });

  if (!params.success) {
    res.status(400).json({ error: "Invalid user ID." });
    return;
  }

  const [existingUser] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, params.data.userId))
    .limit(1);

  if (!existingUser) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.userId, params.data.userId))
    .orderBy(desc(paymentsTable.submittedAt))
    .limit(1);

  if (existingUser.registrationFlow === "payment_first" && payment?.status !== "pending") {
    res.status(400).json({ error: "A pending payment is required before rejection." });
    return;
  }

  const user = await db.transaction(async (tx) => {
    if (payment) {
      const [rejectedPayment] = await tx
        .update(paymentsTable)
        .set({ status: "rejected" })
        .where(
          existingUser.registrationFlow === "payment_first"
            ? and(
                eq(paymentsTable.id, payment.id),
                eq(paymentsTable.status, "pending"),
              )
            : eq(paymentsTable.id, payment.id),
        )
        .returning({ id: paymentsTable.id });
      if (!rejectedPayment) {
        throw new Error("Payment changed while it was being rejected.");
      }
    }

    const [updatedUser] = await tx
      .update(usersTable)
      .set({
        paymentVerified: false,
        ...(existingUser.registrationFlow === "payment_first"
          ? { accountStatus: "pending_payment" }
          : {}),
      })
      .where(eq(usersTable.id, params.data.userId))
      .returning();

    return updatedUser;
  });

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  // Notify user via WhatsApp (fire & forget)

  res.json(publicUser(user));
});

export default router;
