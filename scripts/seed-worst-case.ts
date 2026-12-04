/**
 * Seeds worst-case accounts for the dev-only data toggle (web/src/dev/DataToggle.tsx)
 * by talking to the running API, so the data takes the same path real data does.
 *
 *   worst — the longest and oddest values the API accepts, 120 books, 30 friends, busy clubs
 *   one   — exactly one of everything, for plurals
 *   empty — a brand-new account
 *
 * Usage (local preview server on :8788):  bun scripts/seed-worst-case.ts
 * Re-running starts the worst/one accounts' lists over; demo data comes from seed:preview.
 */
import { $ } from "bun";

const BASE = process.env.BOOKRECS_URL ?? "http://localhost:8788";
const PASSWORD = "bookclub123";

// Usernames are 3-32 of [A-Za-z0-9_]: no spaces, so the long ones can't wrap.
const WORST = "aleksandra_wisniewska_kowalczyk";
const ONE = "one_of_everything";
const EMPTY = "brand_new_reader";
const FRIENDS = [
  "jo_",
  "christopher_montgomery_iii_1984",
  "Bartholomew_Fitzgerald_Northwnd",
  "konstantin_oberhauser_wettstein",
  "dana",
  ...Array.from({ length: 25 }, (_, i) => `reader_${String(i + 1).padStart(2, "0")}_with_a_long_handle`),
];

const LONG_REVIEW = `${"I picked this up on a friend's recommendation and couldn't put it down. ".repeat(6)}

The middle third drags — <b>especially</b> the chapters at sea — but the ending more than makes up for it. Notes &amp; quotes below.

${"Every character feels like someone you've met, and the prose is precise without ever being showy. ".repeat(10)}`.slice(
  0,
  2000,
);

interface ManualBook {
  title: string;
  author?: string;
  year?: number;
  coverUrl?: string;
}

// Real titles at their longest and oddest, spread so the first rows each break something different.
const HEAD: ManualBook[] = [
  {
    title:
      "The Life and Strange Surprizing Adventures of Robinson Crusoe, of York, Mariner: Who lived Eight and Twenty Years, all alone in an un-inhabited Island on the Coast of America",
    author: "Daniel Defoe",
    year: 1719,
  },
  { title: "It", author: "Stephen King", year: 1986 },
  {
    title: "Donaudampfschifffahrtsgesellschaftskapitänswitwenrentenversicherung",
    author: "Konstantin Oberhauser-Wettstein",
  },
  {
    title: "Good Omens: The Nice and Accurate Prophecies of Agnes Nutter, Witch",
    author: "Neil Gaiman, Terry Pratchett, Stephen Briggs (Narrator), Martin Jarvis (Narrator)",
    year: 1990,
  },
  { title: "Truyện Kiều", author: "Nguyễn Du", year: 1820, coverUrl: "https://covers.example.com/missing.jpg" },
  { title: "موسم الهجرة إلى الشمال", author: "الطيب صالح", year: 1966 },
  { title: "三体", author: "刘慈欣", year: 2008 },
  { title: "<script>alert(1)</script> & **bold** &amp;", author: "" },
  { title: "The Odyssey", author: "Homer", year: -700 },
  { title: "Untitled draft\nsecond line", year: 2026 },
];

async function call(path: string, init: RequestInit = {}, cookie?: string) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  const setCookie = res.headers.get("set-cookie");
  return { ok: res.ok, status: res.status, data, cookie: setCookie?.split(";")[0] };
}

async function account(username: string): Promise<string> {
  const email = `${username}@northwind-industries-holdings.example.com`;
  const signup = await call("/api/signup", {
    method: "POST",
    body: JSON.stringify({ username, email, password: PASSWORD }),
  });
  if (signup.ok && signup.cookie) return signup.cookie;
  const login = await call("/api/login", {
    method: "POST",
    body: JSON.stringify({ usernameOrEmail: username, password: PASSWORD }),
  });
  if (!login.cookie) throw new Error(`can't sign in as ${username}: ${login.data.error}`);
  return login.cookie;
}

async function post(cookie: string, path: string, body: unknown = {}, method = "POST") {
  const r = await call(path, { method, body: JSON.stringify(body) }, cookie);
  if (!r.ok && !/already/i.test(r.data.error ?? "")) console.log(`  ! ${method} ${path}: ${r.data.error}`);
  return r.data;
}

async function befriend(a: { name: string; cookie: string }, b: { name: string; cookie: string }) {
  await post(a.cookie, "/api/friends/requests", { usernameOrEmail: b.name });
  await post(b.cookie, "/api/friends/requests", { usernameOrEmail: a.name });
}

// Empties every list so a re-run doesn't pile up duplicates.
async function clearLists(cookie: string) {
  for (const list of ["books", "wishlist", "reading"]) {
    const d = (await call(`/api/me/${list}`, {}, cookie)).data as { books?: { book_id: number }[] };
    for (const b of d.books ?? []) await call(`/api/me/${list}/${b.book_id}`, { method: "DELETE" }, cookie);
  }
}

async function addRead(cookie: string, b: ManualBook, extra: object = {}) {
  const d = (await post(cookie, "/api/books/manual", { ...b, ...extra })) as { book?: { id: number } };
  return d.book?.id ?? 0;
}

async function createClub(cookie: string, name: string, description: string, usernames: string[]) {
  const list = (await call("/api/clubs", {}, cookie)).data as { clubs?: { id: number; name: string }[] };
  const existing = list.clubs?.find((c) => c.name === name);
  if (existing) await call(`/api/clubs/${existing.id}`, { method: "DELETE" }, cookie);
  const d = (await post(cookie, "/api/clubs", { name, description, usernames })) as { club?: { id: number } };
  return d.club?.id ?? 0;
}

async function main() {
  console.log(`Seeding worst-case data at ${BASE}`);
  const worst = { name: WORST, cookie: await account(WORST) };
  const one = { name: ONE, cookie: await account(ONE) };
  await account(EMPTY);
  const friends = [];
  for (const name of FRIENDS) friends.push({ name, cookie: await account(name) });
  // New accounts can log 25 books; the worst case needs more than a page of them.
  await $`bunx wrangler d1 execute bookrecs-db --local --command ${`UPDATE users SET status = 'approved', book_limit = 0 WHERE username IN ('${WORST}', '${ONE}')`}`.quiet();

  console.log("Worst case: lists");
  await clearLists(worst.cookie);
  for (const name of [
    "Books my book club made me read and secretly loved",
    "Science fiction",
    "Re-reads",
    "Nonfiction about the history of everyday objects",
    "Gifts",
    "Translated",
    "Audiobooks for long drives across the country",
    "Lent out — ask Jo",
    "Philosophy",
    "Poetry",
    "Kids",
    "Benachrichtigungseinstellungen",
  ]) {
    await post(worst.cookie, "/api/me/categories", { name });
  }
  const { categories: cats = [] } = (await call("/api/me/categories", {}, worst.cookie)).data as {
    categories?: { id: number }[];
  };
  const readIds: number[] = [];
  for (const [i, b] of HEAD.entries()) {
    readIds.push(await addRead(worst.cookie, b, { review: i === 0 ? LONG_REVIEW : i === 3 ? "Fine." : undefined }));
  }
  for (let i = 1; i <= 110; i++) {
    readIds.push(
      await addRead(worst.cookie, {
        title: `Book ${i} of the Wheel of Time, Expanded Edition`,
        author: "Robert Jordan",
        year: 1990 + (i % 30),
      }),
    );
  }
  await post(worst.cookie, `/api/me/books/${readIds[0]}/categories`, { category_ids: cats.map((c) => c.id) });
  await post(worst.cookie, `/api/me/books/${readIds[3]}/categories`, {
    category_ids: cats.slice(0, 3).map((c) => c.id),
  });
  await post(worst.cookie, `/api/me/books/${readIds[2]}/public`, { public: false });
  await post(worst.cookie, "/api/me/status", { book_id: readIds[3], status: "listened" });

  for (const b of HEAD.slice(0, 6)) {
    await post(worst.cookie, "/api/me/wishlist/manual", {
      ...b,
      title: `${b.title} (Annotated)`,
      owned: true,
      public: false,
    });
  }
  for (const b of [HEAD[0], HEAD[2], HEAD[5], HEAD[1]]) {
    const d = (await post(worst.cookie, "/api/me/reading/manual", {
      ...b,
      title: `${b.title}: A Reader's Companion`,
    })) as {
      book?: { id: number };
    };
    if (b === HEAD[2] && d.book)
      await post(worst.cookie, "/api/me/status", { book_id: d.book.id, status: "listening" });
  }

  console.log("Worst case: friends");
  for (const f of friends) await befriend(worst, f);
  for (const f of friends.slice(1, 4)) {
    await clearLists(f.cookie);
    for (const b of HEAD.slice(0, 6)) await post(f.cookie, "/api/me/reading/manual", b);
    for (const b of HEAD.slice(0, 4)) await addRead(f.cookie, b, { review: LONG_REVIEW.slice(0, 400) });
  }
  // Requests waiting on the worst-case user, from people who aren't friends yet.
  for (let i = 1; i <= 12; i++) {
    const stranger = { name: `pending_request_${String(i).padStart(2, "0")}`, cookie: "" };
    stranger.cookie = await account(stranger.name);
    await post(stranger.cookie, "/api/friends/requests", { usernameOrEmail: WORST });
  }

  console.log("Worst case: clubs");
  const name80 = "The Thursday Night Long-Form Literary Fiction, Translated Works & Wine Book Club";
  const desc500 =
    `${"We read one long book a month, mostly translated literary fiction, and meet on the last Thursday at whoever's turn it is to host. ".repeat(4)}`.slice(
      0,
      500,
    );
  const big = await createClub(worst.cookie, name80.slice(0, 80), desc500, FRIENDS);
  for (const f of friends.slice(0, 26)) await post(f.cookie, `/api/clubs/${big}/respond`, { accept: true });
  for (const [i, f] of friends.slice(1, 4).entries()) {
    for (const b of HEAD.slice(i * 3, i * 3 + 3)) {
      const id = await addRead(f.cookie, { ...b, title: `${b.title} ` });
      await post(f.cookie, `/api/clubs/${big}/nominate`, { book_id: id });
    }
  }
  for (const b of HEAD.slice(0, 3)) {
    await post(worst.cookie, `/api/clubs/${big}/nominate`, {
      book_id: await addRead(worst.cookie, { ...b, title: `${b.title}  ` }),
    });
  }

  // A club that's been through a few rounds, ending in a voted pick with results.
  const veteran = await createClub(worst.cookie, "Bartholomew's Club", "", FRIENDS.slice(0, 4));
  for (const f of friends.slice(0, 4)) await post(f.cookie, `/api/clubs/${veteran}/respond`, { accept: true });
  for (let round = 0; round < 3; round++) {
    const noms: number[] = [];
    for (const [i, f] of friends.slice(0, 3).entries()) {
      const b = HEAD[(round * 3 + i) % HEAD.length];
      const id = await addRead(f.cookie, { ...b, title: `${b.title} (round ${round + 1})` });
      await post(f.cookie, `/api/clubs/${veteran}/nominate`, { book_id: id });
      noms.push(id);
    }
    await post(worst.cookie, `/api/clubs/${veteran}/start-voting`);
    const club = (await call(`/api/clubs/${veteran}`, {}, worst.cookie)).data as {
      club?: { nominations: { id: number }[] };
    };
    const ids = club.club?.nominations.map((n) => n.id) ?? [];
    for (const [i, f] of [worst, ...friends.slice(0, 4)].entries()) {
      await post(f.cookie, `/api/clubs/${veteran}/vote`, { ballot: [ids[i % ids.length], ids[(i + 1) % ids.length]] });
    }
    await post(worst.cookie, `/api/clubs/${veteran}/close-vote`);
    await post(worst.cookie, `/api/clubs/${veteran}/open-nominations`);
  }
  // Invites waiting on the worst-case user.
  for (const f of friends.slice(4, 9)) {
    await createClub(f.cookie, `${f.name}'s club for people with strong opinions about endings`.slice(0, 80), "", [
      WORST,
    ]);
  }

  console.log("One of everything");
  await clearLists(one.cookie);
  await befriend(one, friends[0]);
  await addRead(one.cookie, { title: "Piranesi", author: "Susanna Clarke", year: 2020 });
  await post(one.cookie, "/api/me/wishlist/manual", {
    title: "Klara and the Sun",
    author: "Kazuo Ishiguro",
    year: 2021,
  });
  await post(one.cookie, "/api/me/reading/manual", { title: "Middlemarch", author: "George Eliot", year: 1871 });
  await post(one.cookie, "/api/me/categories", { name: "Favorites" });
  const solo = await createClub(one.cookie, "Solo", "Just me for now.", []);
  await post(one.cookie, `/api/clubs/${solo}/nominate`, {
    book_id: await addRead(one.cookie, { title: "Piranesi ", author: "Susanna Clarke" }),
  });

  console.log(`Done. Accounts (password ${PASSWORD}): ${WORST}, ${ONE}, ${EMPTY}`);
}

main().catch((e) => {
  console.error("Seed failed:", e.message);
  process.exit(1);
});
