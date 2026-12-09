import { DEFAULT_THEME, FONTS, isDark, onAccent, paletteOf, parseTheme } from "../web/src/palette";
import type { NotificationItem } from "./core/notification-groups";

const FROM = "BookRecs <notifications@mail.bookrecs.dev>";
// Hosted PNGs because Gmail and Outlook don't render SVG.
const ICONS = "https://bookrecs.dev/email";
const LINKS = {
  x: "https://x.com/JonathanDa46256",
  linkedin: "https://www.linkedin.com/in/davis-jonathan/",
};

let apiKey: string | undefined;

export function setResendKey(key: string | undefined) {
  apiKey = key;
}

interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  idempotencyKey: string;
}

// Without a key (tests, local dev) nothing is sent.
export async function sendEmail(email: Email): Promise<void> {
  if (!apiKey) return;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "idempotency-key": email.idempotencyKey,
    },
    body: JSON.stringify({
      from: FROM,
      to: [email.to],
      subject: email.subject,
      html: email.html,
      text: email.text,
      headers: email.headers,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

// ---------- Templates ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function themeOf(stored: string | null) {
  let setting = DEFAULT_THEME;
  try {
    setting = parseTheme(stored ? JSON.parse(stored) : null) ?? DEFAULT_THEME;
  } catch {
    // Unreadable theme: fall back to the default.
  }
  const c = paletteOf(setting);
  const font = (FONTS.find((f) => f.id === setting.font) ?? FONTS[0]).stack.replace(/"/g, "'");
  return { c, font, onAccent: onAccent(c) };
}

type Theme = ReturnType<typeof themeOf>;

function button(t: Theme, href: string, label: string): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:${t.c.accent};color:${t.onAccent};padding:11px 20px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">${esc(label)}</a>`;
}

function layout(t: Theme, opts: { preheader: string; body: string; footer?: string }): string {
  const { c, font } = t;
  // A light glyph on dark themes and a dark one on light themes; both are translucent so they pick up the background's tint.
  const variant = isDark(c) ? "light" : "dark";
  const icon = (href: string, name: string, label: string) =>
    `<a href="${href}" style="text-decoration:none"><img src="${ICONS}/${name}-${variant}.png" width="20" height="20" alt="${label}" style="display:inline-block;border:0;vertical-align:middle"></a>`;
  // Declaring only the theme's own scheme keeps clients that honour it from recoloring the email.
  const scheme = isDark(c) ? "dark" : "light";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="${scheme} only">
<meta name="supported-color-schemes" content="${scheme} only">
</head>
<body style="margin:0;padding:0;background:${c.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.bg}" style="background:${c.bg}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 16px;font-family:${font};font-size:20px;font-weight:700;letter-spacing:-0.3px;color:${c.text}">BookRecs</td></tr>
<tr><td bgcolor="${c.card}" style="background:${c.card};border:1px solid ${c.border};border-radius:12px;padding:28px;font-family:${font};font-size:15px;line-height:1.55;color:${c.text}">
${opts.body}
</td></tr>
<tr><td style="padding:20px 4px 0;font-family:${font};font-size:13px;line-height:1.6;color:${c.muted}">
<p style="margin:0 0 12px">${icon(LINKS.x, "x", "X")}&nbsp;&nbsp;&nbsp;&nbsp;${icon(LINKS.linkedin, "linkedin", "LinkedIn")}</p>
${opts.footer ?? ""}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

const TEXT_FOOTER = `Follow along on X (${LINKS.x}) and LinkedIn (${LINKS.linkedin}).`;

export function verifyEmail(user: { username: string; theme: string | null }, url: string) {
  const t = themeOf(user.theme);
  const html = layout(t, {
    preheader: "One click to confirm your email.",
    body: `<p style="margin:0 0 16px">Hi ${esc(user.username)},</p>
<p style="margin:0 0 24px">Thanks for joining BookRecs. Confirm this is your email address so we can send you a daily summary when friends and clubs need you.</p>
<p style="margin:0 0 24px">${button(t, url, "Confirm email")}</p>
<p style="margin:0;font-size:13px;color:${t.c.muted}">The link works for 48 hours. If you didn't sign up for BookRecs, you can ignore this email.</p>`,
  });
  const text = `Hi ${user.username},

Thanks for joining BookRecs. Confirm this is your email address so we can send you a daily summary when friends and clubs need you:

${url}

The link works for 48 hours. If you didn't sign up for BookRecs, you can ignore this email.

${TEXT_FOOTER}`;
  return { subject: "Confirm your email for BookRecs", html, text };
}

const MAX_ITEMS = 10;
const MAX_DETAILS = 3;

export function digestEmail(
  user: { username: string; theme: string | null },
  items: NotificationItem[],
  urls: { site: string; unsubscribe: string },
) {
  const t = themeOf(user.theme);
  const { c } = t;
  const shown = items.slice(0, MAX_ITEMS);
  const more = items.length - shown.length;
  const needsResponse = shown.filter((n) => n.actionable);
  const updates = shown.filter((n) => !n.actionable);

  const htmlSection = (title: string, list: NotificationItem[]) =>
    list.length === 0
      ? ""
      : `<p style="margin:24px 0 8px;font-size:12px;font-weight:600;letter-spacing:0.5px;text-transform:uppercase;color:${c.muted}">${title}</p>
${list
  .map((n) => {
    const details = n.details.slice(0, MAX_DETAILS);
    const extra = n.details.length - details.length;
    const sub = [...details.map(esc), ...(extra > 0 ? [`and ${extra} more`] : [])]
      .map((d) => `<div style="font-size:13px;color:${c.muted}">${d}</div>`)
      .join("");
    return `<div style="padding:10px 0;border-top:1px solid ${c.border}">${esc(n.message)}${sub}</div>`;
  })
  .join("\n")}`;

  const textSection = (title: string, list: NotificationItem[]) =>
    list.length === 0
      ? ""
      : `${title.toUpperCase()}\n${list
          .map((n) => {
            const extra = n.details.length - MAX_DETAILS;
            const details = [...n.details.slice(0, MAX_DETAILS), ...(extra > 0 ? [`and ${extra} more`] : [])];
            return [`- ${n.message}`, ...details.map((d) => `    ${d}`)].join("\n");
          })
          .join("\n")}\n\n`;

  const count = items.length;
  const inbox = `${urls.site}/#/notifications`;
  const subject = `${count} unread ${count === 1 ? "notification" : "notifications"} on BookRecs`;
  const moreLine = more > 0 ? `and ${more} more` : "";

  const html = layout(t, {
    preheader:
      needsResponse.length > 0 ? `${needsResponse.length} waiting on your response.` : "Here's what you missed.",
    body: `<p style="margin:0 0 8px">Hi ${esc(user.username)},</p>
<p style="margin:0">Here's what's waiting for you on BookRecs.</p>
${htmlSection("Needs your response", needsResponse)}
${htmlSection("Updates", updates)}
${moreLine ? `<p style="margin:12px 0 0;font-size:13px;color:${c.muted}">${moreLine}</p>` : ""}
<p style="margin:28px 0 0">${button(t, inbox, "View notifications")}</p>`,
    footer: `<p style="margin:0">You get this when you have unread notifications. <a href="${esc(urls.unsubscribe)}" style="color:${c.muted};text-decoration:underline">Unsubscribe from daily summaries</a></p>`,
  });

  const text = `Hi ${user.username},

Here's what's waiting for you on BookRecs.

${textSection("Needs your response", needsResponse)}${textSection("Updates", updates)}${moreLine ? `${moreLine}\n\n` : ""}View notifications: ${inbox}

${TEXT_FOOTER}

You get this when you have unread notifications. Unsubscribe: ${urls.unsubscribe}`;

  return { subject, html, text };
}
