import { Router, type IRouter } from "express";
import { desc, eq, sql } from "drizzle-orm";
import { db, paymentsTable, usersTable } from "@workspace/db";
import {
  CreatePaymentBody,
  GetUserPaymentParams,
} from "@workspace/api-zod";
import { requireAuth, requireSameOrigin } from "../middlewares/auth";
import { requireAdminSession } from "../middlewares/admin-auth";

const router: IRouter = Router();

router.get("/payments", requireAdminSession, async (_req, res): Promise<void> => {
  const payments = await db.select().from(paymentsTable).orderBy(paymentsTable.submittedAt);
  res.json(payments);
});

router.post("/payments", requireSameOrigin, requireAuth, async (req, res): Promise<void> => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const parsed = CreatePaymentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  if (!/^[A-Z0-9]{5,}$/i.test(parsed.data.mpesaCode)) {
    res.status(400).json({ error: "Invalid M-PESA transaction code." });
    return;
  }

  const mpesaCode = parsed.data.mpesaCode.toUpperCase();

  let payment: typeof paymentsTable.$inferSelect | undefined;
  try {
    const result = await db.transaction(async (tx) => {
      const [user] = await tx
        .select({
          role: usersTable.role,
          registrationFlow: usersTable.registrationFlow,
          accountStatus: usersTable.accountStatus,
          paymentVerified: usersTable.paymentVerified,
        })
        .from(usersTable)
        .where(eq(usersTable.id, authUser.id))
        .for("update")
        .limit(1);

      if (!user) {
        return { kind: "error" as const, error: "User not found", status: 404 };
      }
      if (
        user.registrationFlow !== "payment_first" ||
        user.accountStatus !== "pending_payment" ||
        user.paymentVerified
      ) {
        return {
          kind: "error" as const,
          error: "This account is not eligible to submit a registration payment.",
          status: 403,
        };
      }

      const requiredAmount =
        user.role === "housekeeper" ? 100 :
        user.role === "employer" ? 500 : null;
      if (requiredAmount === null) {
        return {
          kind: "error" as const,
          error: "Unsupported account role.",
          status: 400,
        };
      }

      const [existing] = await tx
        .select({ id: paymentsTable.id, status: paymentsTable.status })
        .from(paymentsTable)
        .where(eq(paymentsTable.userId, authUser.id))
        .orderBy(desc(paymentsTable.submittedAt))
        .limit(1);

      if (existing && existing.status !== "rejected") {
        return {
          kind: "error" as const,
          error: "Payment already submitted for this user",
          status: 400,
        };
      }

      const [duplicateCode] = await tx
        .select({ id: paymentsTable.id })
        .from(paymentsTable)
        .where(sql`upper(${paymentsTable.mpesaCode}) = ${mpesaCode}`)
        .limit(1);

      if (duplicateCode) {
        return {
          kind: "error" as const,
          error: "This M-PESA transaction code has already been submitted.",
          status: 409,
        };
      }

      const [submittedPayment] = await tx
        .insert(paymentsTable)
        .values({
          userId: authUser.id,
          mpesaCode,
          amount: requiredAmount,
          status: "pending",
        })
        .returning();

      return { kind: "payment" as const, payment: submittedPayment };
    });

    if (result.kind === "error") {
      res.status(result.status).json({ error: result.error });
      return;
    }
    payment = result.payment;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      res.status(409).json({ error: "This M-PESA transaction code has already been submitted." });
      return;
    }
    throw error;
  }

  if (!payment) {
    res.status(500).json({ error: "Unable to record payment." });
    return;
  }

  res.status(201).json(payment);
});

router.get("/payments/me", requireAuth, async (req, res): Promise<void> => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.userId, authUser.id))
    .orderBy(desc(paymentsTable.submittedAt))
    .limit(1);

  if (!payment) {
    res.status(404).json({ error: "No payment found for this user" });
    return;
  }

  res.json(payment);
});

router.get("/payments/:userId", requireAuth, async (req, res): Promise<void> => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const raw = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
  const params = GetUserPaymentParams.safeParse({ userId: parseInt(raw, 10) });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  if (params.data.userId !== authUser.id) {
    res.status(403).json({ error: "You can only view your own payment." });
    return;
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.userId, params.data.userId))
    .orderBy(desc(paymentsTable.submittedAt))
    .limit(1);

  if (!payment) {
    res.status(404).json({ error: "No payment found for this user" });
    return;
  }

  res.json(payment);
});

export default router;
