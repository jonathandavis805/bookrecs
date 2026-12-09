import * as core from "./core";
import { digestEmail, sendEmail } from "./email";

// Resend allows 2 requests a second.
const SEND_GAP_MS = 600;

export async function sendDailyDigests(db: D1Database, site: string): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const user of await core.digestRecipients(db)) {
    const items = await core.unreadNotifications(db, user.id);
    if (items.length === 0) continue;
    const unsubscribe = `${site}/api/unsubscribe?token=${user.unsubscribe_token}`;
    const email = digestEmail(user, items, { site, unsubscribe });
    const newest = Math.max(...items.flatMap((n) => n.ids));
    try {
      await sendEmail({
        to: user.email,
        ...email,
        headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        // Keyed on the newest notification, so a retried run can't send the same summary twice.
        idempotencyKey: `digest/${user.id}/${newest}`,
      });
      // Only after a successful send, so a failure is retried by tomorrow's run.
      await core.markDigestSent(db, user.id);
      sent++;
    } catch (err) {
      console.error(`Digest for user ${user.id} failed:`, err);
      failed++;
    }
    await new Promise((r) => setTimeout(r, SEND_GAP_MS));
  }
  return { sent, failed };
}
