import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, paymentsTable, usersTable } from "@workspace/db";
import {
  CreatePaymentBody,
  GetUserPaymentParams,
} from "@workspace/api-zod";
import { requireAuth, requireSameOrigin } from "../middlewares/auth";
import { requireAdminSession } from "../middlewares/admin-auth";


type DarajaTokenResponse = { access_token?: string; expires_in?: string };
type DarajaStkResponse = {
  ResponseCode?: string;
  ResponseDescription?: string;
  CustomerMessage?: string;
  CheckoutRequestID?: string;
  MerchantRequestID?: string;
  errorMessage?: string;
};

function normalizeKenyanPhone(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  let digits = String(value).replace(/[\s+()-]/g, "");
  if (/^0[17]\d{8}$/.test(digits)) digits = `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) digits = `254${digits}`;
  return /^254[17]\d{8}$/.test(digits) ? digits : null;
}

function darajaConfig() {
  const environment = process.env.MPESA_ENV || "sandbox";
  const baseUrl = environment === "production"
    ? "https://api.safaricom.co.ke"
    : "https://sandbox.safaricom.co.ke";
  // For production Buy Goods STK, Safaricom requires the Go-Live
  // head-office/store shortcode in BusinessShortCode and the actual Till
  // number in PartyB. Sandbox continues to use its single test shortcode.
  const shortcode = process.env.MPESA_SHORTCODE;
  const tillNumber = environment === "production" ? process.env.MPESA_TILL_NUMBER : shortcode;
  const passkey = process.env.MPESA_PASSKEY;
  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
  const callbackUrl = process.env.MPESA_CALLBACK_URL;
  if (!["sandbox", "production"].includes(environment) ||
      !shortcode || !tillNumber || !passkey || !consumerKey || !consumerSecret || !callbackUrl) {
    return null;
  }
  try {
    const parsed = new URL(callbackUrl);
    if (parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { baseUrl, shortcode, tillNumber, passkey, consumerKey, consumerSecret, callbackUrl };
}

async function getDarajaAccessToken(config: NonNullable<ReturnType<typeof darajaConfig>>) {
  const credentials = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64");
  const response = await fetch(
    `${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${credentials}` } },
  );
  const responseText = await response.text();
  let data: DarajaTokenResponse = {};
  try {
    data = responseText ? JSON.parse(responseText) as DarajaTokenResponse : {};
  } catch {
    throw new Error(`Daraja authentication returned an invalid response (HTTP ${response.status}).`);
  }
  if (!response.ok || !data.access_token) {
    throw new Error("Unable to authenticate with M-PESA. Check Daraja credentials and environment.");
  }
  return data.access_token;
}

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


/**
 * Safaricom calls this public endpoint after an STK request. The checkout ID
 * is the correlation key; a callback never activates an account by itself.
 */
router.post("/payments/mpesa/callback", async (req, res): Promise<void> => {
  const callback = req.body?.Body?.stkCallback;
  const checkoutRequestId = callback?.CheckoutRequestID;
  if (typeof checkoutRequestId !== "string" || !checkoutRequestId) {
    res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received." });
    return;
  }

  const resultCode = Number(callback?.ResultCode);
  const resultDescription = typeof callback?.ResultDesc === "string"
    ? callback.ResultDesc.slice(0, 500)
    : "M-PESA callback received.";
  const metadataItems = Array.isArray(callback?.CallbackMetadata?.Item)
    ? callback.CallbackMetadata.Item as Array<{ Name?: string; Value?: unknown }>
    : [];
  const metadata = new Map(metadataItems.map((item) => [item.Name, item.Value]));
  const receipt = metadata.get("MpesaReceiptNumber");
  const amount = Number(metadata.get("Amount"));
  const phone = normalizeKenyanPhone(metadata.get("PhoneNumber"));

  const [payment] = await db.select().from(paymentsTable)
    .where(eq(paymentsTable.checkoutRequestId, checkoutRequestId))
    .limit(1);

  if (!payment || payment.status !== "pending" || payment.paymentConfirmed) {
    res.status(200).json({ ResultCode: 0, ResultDesc: "Callback already processed or not matched." });
    return;
  }

  if (resultCode === 0) {
    const validReceipt = typeof receipt === "string" && /^[A-Z0-9]{8,20}$/i.test(receipt);
    const validAmount = Number.isFinite(amount) && amount === payment.amount;
    const validPhone = !!phone && phone === normalizeKenyanPhone(payment.phoneNumber);
    if (!validReceipt || !validAmount || !validPhone) {
      await db.update(paymentsTable).set({
        status: "rejected",
        resultCode,
        resultDescription: "Callback details did not match the pending payment.",
      }).where(and(eq(paymentsTable.id, payment.id), eq(paymentsTable.status, "pending")));
      res.status(200).json({ ResultCode: 0, ResultDesc: "Callback details did not match." });
      return;
    }

    await db.update(paymentsTable).set({
      mpesaCode: receipt.toUpperCase(),
      mpesaReceiptNumber: receipt.toUpperCase(),
      paymentConfirmed: true,
      resultCode,
      resultDescription,
      status: "pending",
    }).where(and(eq(paymentsTable.id, payment.id), eq(paymentsTable.status, "pending")));
  } else {
    await db.update(paymentsTable).set({
      status: "rejected",
      resultCode: Number.isFinite(resultCode) ? resultCode : null,
      resultDescription,
    }).where(and(eq(paymentsTable.id, payment.id), eq(paymentsTable.status, "pending")));
  }

  res.status(200).json({ ResultCode: 0, ResultDesc: "Callback processed." });
});

/** Initiate a server-priced STK push for the authenticated onboarding account. */
router.post("/payments/stk", requireSameOrigin, requireAuth, async (req, res): Promise<void> => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const config = darajaConfig();
  if (!config) {
    res.status(503).json({ error: "M-PESA STK Push is not configured. Please contact support." });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [user] = await tx.select({
      role: usersTable.role,
      phone: usersTable.phone,
      registrationFlow: usersTable.registrationFlow,
      accountStatus: usersTable.accountStatus,
      paymentVerified: usersTable.paymentVerified,
    }).from(usersTable).where(eq(usersTable.id, authUser.id)).for("update").limit(1);

    if (!user) return { error: "User not found.", status: 404 as const };
    if (user.registrationFlow !== "payment_first" ||
        user.accountStatus !== "pending_payment" || user.paymentVerified) {
      return { error: "This account is not eligible to make a registration payment.", status: 403 as const };
    }

    const amount = user.role === "housekeeper" ? 100 : user.role === "employer" ? 500 : null;
    if (!amount) return { error: "Unsupported account role.", status: 400 as const };

    const [existing] = await tx.select({
      id: paymentsTable.id,
      status: paymentsTable.status,
    }).from(paymentsTable).where(eq(paymentsTable.userId, authUser.id))
      .orderBy(desc(paymentsTable.submittedAt)).limit(1);
    if (existing && existing.status !== "rejected") {
      return { error: "A payment is already awaiting confirmation or approval.", status: 409 as const };
    }

    const phone = normalizeKenyanPhone(req.body?.phoneNumber) || normalizeKenyanPhone(user.phone);
    if (!phone) return { error: "Enter a valid Kenyan M-PESA phone number.", status: 400 as const };

    const placeholder = `STK-PENDING-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
    const [payment] = await tx.insert(paymentsTable).values({
      userId: authUser.id,
      mpesaCode: placeholder,
      amount,
      status: "pending",
      paymentMethod: "stk",
      phoneNumber: phone,
    }).returning();
    return { payment, phone, amount };
  });

  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  try {
    const token = await getDarajaAccessToken(config);
    const timestampParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Nairobi",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const timestampValues = Object.fromEntries(timestampParts.map((part) => [part.type, part.value]));
    const timestamp = `${timestampValues.year}${timestampValues.month}${timestampValues.day}${timestampValues.hour}${timestampValues.minute}${timestampValues.second}`;
    const password = Buffer.from(`${config.shortcode}${config.passkey}${timestamp}`).toString("base64");
    const response = await fetch(`${config.baseUrl}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: config.shortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: config.baseUrl.includes("sandbox") ? "CustomerPayBillOnline" : "CustomerBuyGoodsOnline",
        Amount: result.amount,
        PartyA: result.phone,
        PartyB: config.tillNumber,
        PhoneNumber: result.phone,
        CallBackURL: config.callbackUrl,
        AccountReference: "AndyHomecare",
        TransactionDesc: "Andy Homecare registration",
      }),
    });
    const responseText = await response.text();
    let data: DarajaStkResponse = {};
    try {
      data = responseText ? JSON.parse(responseText) as DarajaStkResponse : {};
    } catch {
      const description = `Safaricom returned an invalid response (HTTP ${response.status}).`;
      await db.update(paymentsTable).set({
        status: "rejected",
        resultDescription: description,
      }).where(eq(paymentsTable.id, result.payment.id));
      res.status(502).json({ error: description });
      return;
    }
    if (!response.ok || data.ResponseCode !== "0" ||
        !data.CheckoutRequestID || !data.MerchantRequestID) {
      const description = (data.errorMessage || data.ResponseDescription ||
        `Safaricom did not accept the STK request (HTTP ${response.status}).`).slice(0, 500);
      await db.update(paymentsTable).set({
        status: "rejected",
        resultDescription: description,
      }).where(eq(paymentsTable.id, result.payment.id));
      res.status(502).json({ error: description });
      return;
    }

    const [updated] = await db.update(paymentsTable).set({
      checkoutRequestId: data.CheckoutRequestID,
      merchantRequestId: data.MerchantRequestID,
      resultDescription: data.CustomerMessage || data.ResponseDescription || "STK push sent.",
    }).where(eq(paymentsTable.id, result.payment.id)).returning({
      id: paymentsTable.id,
      amount: paymentsTable.amount,
      status: paymentsTable.status,
      phoneNumber: paymentsTable.phoneNumber,
      submittedAt: paymentsTable.submittedAt,
    });

    res.status(202).json({
      payment: updated,
      message: data.CustomerMessage || "Check your phone and enter your M-PESA PIN to complete payment.",
    });
  } catch (error) {
    await db.update(paymentsTable).set({
      status: "rejected",
      resultDescription: error instanceof Error ? error.message.slice(0, 500) : "Unable to initiate STK request.",
    }).where(eq(paymentsTable.id, result.payment.id));
    res.status(502).json({ error: "Unable to initiate M-PESA STK Push. Please try again." });
  }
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
