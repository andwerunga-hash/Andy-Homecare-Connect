import type { Request, RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
export { requireSameOrigin, requireStrictSameOrigin } from "./origin";

export const TOKEN_COOKIE = "andy_homecare_token";

type AuthenticatedUser = {
  id: number;
  role: string;
  accountStatus: string;
  registrationFlow: string;
  profileCompleted: boolean;
  paymentVerified: boolean;
};

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(503).json({ message: "Authentication is not configured." });
    return;
  }

  const token = req.cookies?.[TOKEN_COOKIE];
  if (!token) {
    res.status(401).json({ message: "Not authenticated." });
    return;
  }

  let userId: number;
  try {
    const payload = jwt.verify(token, secret);
    if (
      typeof payload !== "object" ||
      !Number.isInteger(payload.userId) ||
      payload.userId <= 0
    ) {
      res.status(401).json({ message: "Invalid authentication token." });
      return;
    }
    userId = payload.userId;
  } catch {
    res.status(401).json({ message: "Invalid or expired authentication token." });
    return;
  }

  const [user] = await db
    .select({
      id: usersTable.id,
      role: usersTable.role,
      accountStatus: usersTable.accountStatus,
      registrationFlow: usersTable.registrationFlow,
      profileCompleted: usersTable.profileCompleted,
      paymentVerified: usersTable.paymentVerified,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(401).json({ message: "User account not found." });
    return;
  }

  const onboardingStatusAllowed =
    user.registrationFlow === "payment_first" &&
    (user.accountStatus === "pending_payment" ||
      user.accountStatus === "pending_profile");

  if (user.accountStatus !== "active" && !onboardingStatusAllowed) {
    res.status(403).json({ message: "This account is not active." });
    return;
  }

  req.authUser = user;
  next();
};

