import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { publicUser } from "../lib/public-user";
import { requireAuth, requireSameOrigin, TOKEN_COOKIE } from "../middlewares/auth";

const router = Router();

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.warn("JWT_SECRET is not configured. Authentication tokens will not work.");
}

function createToken(userId: number) {
  if (!JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: "7d" });
}

router.post("/auth/register", requireSameOrigin, async (req: Request, res: Response) => {
  try {
    const {
      fullName, email, phone, password, role, county, constituency, ward,
      bio, salaryExpectation, skills, experience, languages, availability,
    } = req.body ?? {};

    if (!JWT_SECRET) {
      return res.status(503).json({
        message: "Authentication is not configured.",
      });
    }

    if (
      typeof fullName !== "string" ||
      typeof email !== "string" ||
      typeof phone !== "string" ||
      typeof password !== "string" ||
      typeof role !== "string" ||
      typeof county !== "string" ||
      !fullName.trim() ||
      !email.trim() ||
      !phone.trim() ||
      !county.trim() ||
      fullName.trim().length < 2 ||
      county.trim().length < 2 ||
      phone.trim().length < 10 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof constituency !== "string" || constituency.trim().length < 2 ||
      typeof ward !== "string" || ward.trim().length < 2 ||
      !Number.isInteger(Number(salaryExpectation)) || Number(salaryExpectation) < 1 ||
      (role === "employer" && (
        typeof skills !== "string" || !skills.trim() ||
        typeof experience !== "string" || !experience.trim()
      ))
    ) {
      return res.status(400).json({
        message: "Full name, email, phone, password, role and county are required.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        message: "Password must be at least 8 characters.",
      });
    }

    const allowedRoles = ["employer", "housekeeper"];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({
        message: "Role must be employer or housekeeper.",
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    const existing = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(sql`lower(${usersTable.email}) = ${normalizedEmail}`)
      .limit(1);

    if (existing.length > 0) {
      return res.status(409).json({
        message: "An account with this email already exists.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const [user] = await db
      .insert(usersTable)
      .values({
        fullName: String(fullName).trim(),
        email: normalizedEmail,
        phone: String(phone).trim(),
        passwordHash,
        role,
        county: String(county).trim(),
        constituency: String(constituency).trim(),
        ward: String(ward).trim(),
        bio: typeof bio === "string" ? bio.trim() || null : null,
        salaryExpectation: Number(salaryExpectation),
        skills: typeof skills === "string" ? skills.trim() || null : null,
        experience: typeof experience === "string" ? experience.trim() || null : null,
        languages: typeof languages === "string" ? languages.trim() || null : null,
        availability: typeof availability === "string" ? availability.trim() || null : null,
        accountStatus: "pending_payment",
        registrationFlow: "payment_first",
        profileCompleted: true,
        paymentVerified: false,
      })
      .returning();

    const token = createToken(user.id);

    res.cookie(TOKEN_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.status(201).json({
      user: publicUser(user),
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return res.status(409).json({
        message: "An account with this email already exists.",
      });
    }
    console.error("Registration error:", error);
    return res.status(500).json({
      message: "Unable to create account.",
    });
  }
});

router.post("/auth/claim", requireSameOrigin, async (req: Request, res: Response) => {
  const { userId, claimToken, password } = req.body ?? {};
  if (
    !Number.isInteger(userId) ||
    userId <= 0 ||
    typeof claimToken !== "string" ||
    !/^[a-f0-9]{64}$/i.test(claimToken) ||
    typeof password !== "string" ||
    password.length < 8
  ) {
    res.status(400).json({
      message: "A valid user ID, claim code, and password of at least 8 characters are required.",
    });
    return;
  }

  const claimTokenHash = createHash("sha256")
    .update(claimToken.toLowerCase())
    .digest("hex");
  const claimValid = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(
      eq(usersTable.id, userId),
      eq(usersTable.registrationFlow, "legacy"),
      isNull(usersTable.passwordHash),
      eq(usersTable.accountClaimTokenHash, claimTokenHash),
      gt(usersTable.accountClaimExpiresAt, new Date()),
    ))
    .limit(1);

  if (claimValid.length === 0) {
    res.status(400).json({ message: "The account claim code is invalid or expired." });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const [user] = await db
    .update(usersTable)
    .set({
      passwordHash,
      accountClaimTokenHash: null,
      accountClaimExpiresAt: null,
    })
    .where(and(
      eq(usersTable.id, userId),
      eq(usersTable.registrationFlow, "legacy"),
      isNull(usersTable.passwordHash),
      eq(usersTable.accountClaimTokenHash, claimTokenHash),
      gt(usersTable.accountClaimExpiresAt, new Date()),
    ))
    .returning({ id: usersTable.id });

  if (!user) {
    res.status(400).json({ message: "The account claim code is invalid or expired." });
    return;
  }

  res.json({ message: "Account claimed. You can now sign in with your new password." });
});

router.post("/auth/login", requireSameOrigin, async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body ?? {};

    if (!email || !password) {
      return res.status(400).json({
        message: "Email and password are required.",
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, normalizedEmail))
      .limit(1);

    if (!user?.passwordHash) {
      return res.status(401).json({
        message: "Invalid email or password.",
      });
    }

    const canContinueOnboarding =
      user.registrationFlow === "payment_first" &&
      (user.accountStatus === "pending_payment" ||
        user.accountStatus === "pending_profile");
    if (user.accountStatus !== "active" && !canContinueOnboarding) {
      return res.status(403).json({
        message: "This account is not active.",
      });
    }

    const validPassword = await bcrypt.compare(
      String(password),
      user.passwordHash,
    );

    if (!validPassword) {
      return res.status(401).json({
        message: "Invalid email or password.",
      });
    }

    const token = createToken(user.id);

    res.cookie(TOKEN_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({
      user: publicUser(user),
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({
      message: "Unable to log in.",
    });
  }
});

router.post("/auth/logout", requireSameOrigin, (_req: Request, res: Response) => {
  res.clearCookie(TOKEN_COOKIE);
  return res.json({ message: "Logged out successfully." });
});

router.get("/auth/me", requireAuth, async (req: Request, res: Response) => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ message: "Not authenticated." });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, authUser.id))
    .limit(1);

  if (!user) {
    res.status(401).json({ message: "User account not found." });
    return;
  }

  res.json({ user: publicUser(user) });
});

export default router;
