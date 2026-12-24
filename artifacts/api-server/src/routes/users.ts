import { Router, type IRouter } from "express";
import { eq, and, gte, lte } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  ListUsersQueryParams,
  CreateUserBody,
  GetUserParams,
  UpdateUserParams,
  UpdateUserBody,
  GetFeaturedUsersQueryParams,
} from "@workspace/api-zod";
import { publicUser } from "../lib/public-user";
import { requireAuth, requireSameOrigin } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/users/featured", async (req, res): Promise<void> => {
  const parsed = GetFeaturedUsersQueryParams.safeParse(req.query);
  const role = parsed.success ? parsed.data.role : undefined;

  let query = db.select().from(usersTable).$dynamic();
  if (role) {
    query = query.where(
      and(
        eq(usersTable.accountStatus, "active"),
        eq(usersTable.role, role),
      ),
    );
  } else {
    query = query.where(eq(usersTable.accountStatus, "active"));
  }

  const users = await query.limit(6).orderBy(usersTable.registeredAt);
  res.json(users.map(publicUser));
});

router.get("/users", async (req, res): Promise<void> => {
  const parsed = ListUsersQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { role, county, minSalary, maxSalary, skill } = parsed.data;

  const conditions = [eq(usersTable.accountStatus, "active")];
  if (role) conditions.push(eq(usersTable.role, role));
  if (county) conditions.push(eq(usersTable.county, county));
  if (minSalary != null) conditions.push(gte(usersTable.salaryExpectation, minSalary));
  if (maxSalary != null) conditions.push(lte(usersTable.salaryExpectation, maxSalary));

  let users = await db
    .select()
    .from(usersTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(usersTable.registeredAt);

  if (skill) {
    const s = skill.toLowerCase();
    users = users.filter((u) => u.skills?.toLowerCase().includes(s));
  }

  res.json(users.map(publicUser));
});

router.post("/users/me/profile", requireSameOrigin, requireAuth, async (req, res): Promise<void> => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  if (
    authUser.registrationFlow !== "payment_first" ||
    authUser.accountStatus !== "pending_profile" ||
    !authUser.paymentVerified ||
    authUser.profileCompleted
  ) {
    res.status(403).json({ error: "Payment approval is required to complete this profile." });
    return;
  }

  const parsed = CreateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.role !== authUser.role) {
    res.status(400).json({ error: "The account role cannot be changed." });
    return;
  }
  if (
    parsed.data.role === "employer" &&
    (!parsed.data.skills?.trim() || !parsed.data.experience?.trim())
  ) {
    res.status(400).json({ error: "Employer skills and experience are required." });
    return;
  }

  const [user] = await db
    .update(usersTable)
    .set({
      fullName: parsed.data.fullName,
      county: parsed.data.county,
      constituency: parsed.data.constituency,
      ward: parsed.data.ward,
      phone: parsed.data.phone,
      bio: parsed.data.bio ?? null,
      photoUrl: parsed.data.photoUrl ?? null,
      salaryExpectation: parsed.data.salaryExpectation,
      skills: parsed.data.skills ?? null,
      experience: parsed.data.experience ?? null,
      languages: parsed.data.languages ?? null,
      availability: parsed.data.availability ?? null,
      profileCompleted: true,
      accountStatus: "active",
    })
    .where(and(
      eq(usersTable.id, authUser.id),
      eq(usersTable.registrationFlow, "payment_first"),
      eq(usersTable.accountStatus, "pending_profile"),
      eq(usersTable.paymentVerified, true),
      eq(usersTable.profileCompleted, false),
    ))
    .returning();

  if (!user) {
    res.status(403).json({ error: "Payment approval is required to complete this profile." });
    return;
  }
  res.json(publicUser(user));
});

router.post("/users", async (_req, res): Promise<void> => {
  res.status(410).json({ error: "Use authenticated account registration." });
});

router.get("/users/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetUserParams.safeParse({ id: parseInt(raw, 10) });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, params.data.id));
  if (!user || (user.registrationFlow === "payment_first" && user.accountStatus !== "active")) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json(publicUser(user));
});

router.patch("/users/:id", requireSameOrigin, requireAuth, async (req, res): Promise<void> => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateUserParams.safeParse({ id: parseInt(raw, 10) });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (params.data.id !== authUser.id) {
    res.status(403).json({ error: "You can only update your own profile." });
    return;
  }
  if (
    authUser.registrationFlow === "payment_first" &&
    (authUser.accountStatus !== "active" || !authUser.profileCompleted || !authUser.paymentVerified)
  ) {
    res.status(403).json({ error: "Complete payment approval and profile registration first." });
    return;
  }

  const parsed = UpdateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.fullName != null) updates.fullName = parsed.data.fullName;
  if (parsed.data.county != null) updates.county = parsed.data.county;
  if (parsed.data.phone != null) updates.phone = parsed.data.phone;
  if (parsed.data.email?.trim()) updates.email = parsed.data.email.trim().toLowerCase();
  if (parsed.data.bio != null) updates.bio = parsed.data.bio;
  if (parsed.data.photoUrl != null) updates.photoUrl = parsed.data.photoUrl;
  if (parsed.data.salaryExpectation != null) updates.salaryExpectation = parsed.data.salaryExpectation;
  if (parsed.data.skills != null) updates.skills = parsed.data.skills;
  if (parsed.data.experience != null) updates.experience = parsed.data.experience;
  if (parsed.data.languages != null) updates.languages = parsed.data.languages;
  if (parsed.data.availability != null) updates.availability = parsed.data.availability;

  const profileWhere =
    authUser.registrationFlow === "payment_first"
      ? and(
          eq(usersTable.id, params.data.id),
          eq(usersTable.accountStatus, "active"),
          eq(usersTable.profileCompleted, true),
          eq(usersTable.paymentVerified, true),
        )
      : eq(usersTable.id, params.data.id);

  const [user] = await db
    .update(usersTable)
    .set(updates)
    .where(profileWhere)
    .returning();

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json(publicUser(user));
});

export default router;
