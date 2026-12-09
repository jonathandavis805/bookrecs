import { sendDailyDigests } from "../../src/digest";
import { setResendKey } from "../../src/email";

interface Env {
  DB: D1Database;
  RESEND_API_KEY?: string;
  SITE_URL: string;
}

// Pages Functions can't run on a schedule, so the daily summary lives in its own Worker on the same D1.
export default {
  async scheduled(_event, env) {
    setResendKey(env.RESEND_API_KEY);
    console.log("Daily digests:", await sendDailyDigests(env.DB, env.SITE_URL));
  },
} satisfies ExportedHandler<Env>;
