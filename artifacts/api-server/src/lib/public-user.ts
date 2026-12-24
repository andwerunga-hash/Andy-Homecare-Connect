import { usersTable } from "@workspace/db";

export function publicUser(user: typeof usersTable.$inferSelect) {
  const {
    passwordHash: _passwordHash,
    accountClaimTokenHash: _accountClaimTokenHash,
    accountClaimExpiresAt: _accountClaimExpiresAt,
    ...safeUser
  } = user;
  return safeUser;
}
