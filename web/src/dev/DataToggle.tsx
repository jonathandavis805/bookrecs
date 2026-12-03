import { useEffect } from "react";
import { api } from "../api";

// Dev only: swaps the session between seeded accounts so every screen can be
// checked against worst-case data. Seed them with scripts/seed-worst-case.ts.
const ACCOUNTS = [
  ["demo", "Demo", "alice"],
  ["worst", "Worst case", "aleksandra_wisniewska_kowalczyk"],
  ["one", "One", "one_of_everything"],
  ["empty", "Empty", "brand_new_reader"],
] as const;

type Key = (typeof ACCOUNTS)[number][0];

const PASSWORD = "bookclub123";

async function switchTo(key: Key) {
  const account = ACCOUNTS.find(([k]) => k === key);
  if (!account) return;
  const url = new URL(window.location.href);
  url.searchParams.set("data", key);
  history.replaceState(history.state, "", url);
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ usernameOrEmail: account[2], password: PASSWORD }),
    });
    window.location.reload();
  } catch (e) {
    console.warn(`Couldn't sign in as ${account[2]} — run scripts/seed-worst-case.ts`, e);
  }
}

export default function DataToggle({ username }: { username: string | null }) {
  const wanted = new URLSearchParams(window.location.search).get("data");
  const current = ACCOUNTS.find(([, , name]) => name === username)?.[0] ?? null;

  // A reload keeps the selection: sign back in as the account the URL names.
  useEffect(() => {
    const key = ACCOUNTS.find(([k]) => k === wanted)?.[0];
    if (key && key !== current) switchTo(key);
  }, [wanted, current]);

  return (
    <div className="dev-data-toggle">
      {ACCOUNTS.map(([key, label]) => (
        <button
          key={key}
          type="button"
          className={key === current ? "active" : ""}
          aria-pressed={key === current}
          onClick={() => switchTo(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
