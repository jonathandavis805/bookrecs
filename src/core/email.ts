import { randomToken } from "../auth";
import { execute, now, queryAll, queryOne } from "../db";
import { getNotifications } from "./notifications";
import { fail, notFound, type Result } from "./result";

const VERIFICATION_TTL = 2 * 86400;
const RESEND_COOLDOWN = 60;

// Replaces any earlier link, so only the newest confirmation email works.
export async function createVerificationToken(db: D1Database, userId: number): Promise<Result<{ token: string }>> {
  const last = await queryOne<{ created_at: number }>(
    db,
    "SELECT created_at FROM email_verifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
    userId,
  );
  if (last && last.created_at > now() - RESEND_COOLDOWN) return fail("A link was just sent. Try again in a minute.");
  const token = randomToken(24);
  await execute(db, "DELETE FROM email_verifications WHERE user_id = ?", userId);
  await execute(db, "INSERT INTO email_verifications (token, user_id) VALUES (?, ?)", token, userId);
  return { ok: true, token };
}

export async function verifyEmail(db: D1Database, token: string): Promise<Result<{ userId: number }>> {
  const row = await queryOne<{ user_id: number }>(
    db,
    "SELECT user_id FROM email_verifications WHERE token = ? AND created_at > ?",
    token,
    now() - VERIFICATION_TTL,
  );
  if (!row) return notFound("This link has expired or was already used");
  await execute(db, "UPDATE users SET email_verified_at = ? WHERE id = ?", now(), row.user_id);
  await execute(db, "DELETE FROM email_verifications WHERE user_id = ?", row.user_id);
  return { ok: true, userId: row.user_id };
}

export async function setDigest(db: D1Database, userId: number, enabled: boolean): Promise<void> {
  await execute(db, "UPDATE users SET digest = ? WHERE id = ?", enabled ? 1 : 0, userId);
}

export async function unsubscribeDigest(db: D1Database, token: string): Promise<boolean> {
  const result = await execute(db, "UPDATE users SET digest = 0 WHERE unsubscribe_token = ?", token);
  return (result.meta.changes ?? 0) > 0;
}

export interface DigestRecipient {
  id: number;
  username: string;
  email: string;
  theme: string | null;
  unsubscribe_token: string;
}

// Confirmed, opted-in users with something unread that arrived since their last summary,
// so an ignored backlog isn't re-sent every day.
export async function digestRecipients(db: D1Database): Promise<DigestRecipient[]> {
  return await queryAll<DigestRecipient>(
    db,
    `SELECT id, username, email, theme, unsubscribe_token FROM users u
     WHERE email_verified_at IS NOT NULL AND digest = 1 AND status != 'rejected'
       AND EXISTS (SELECT 1 FROM notifications n
                   WHERE n.user_id = u.id AND n.read = 0 AND n.created_at > COALESCE(u.last_digest_at, 0))`,
  );
}

export async function unreadNotifications(db: D1Database, userId: number) {
  return (await getNotifications(db, userId)).notifications.filter((n) => !n.read);
}

export async function markDigestSent(db: D1Database, userId: number): Promise<void> {
  await execute(db, "UPDATE users SET last_digest_at = ? WHERE id = ?", now(), userId);
}
