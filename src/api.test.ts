import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { handleApi } from "./api";
import * as core from "./core";
import { execute, queryOne } from "./db";
import { setGoogleBooksKey } from "./googlebooks";
import { createTestDb } from "./test/d1";

let db: D1Database;

async function call(cookie: string | undefined, method: string, path: string, body?: unknown) {
  const res = await handleApi(
    db,
    new Request(`http://test${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  // biome-ignore lint/suspicious/noExplicitAny: response bodies vary per route
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}

function as(cookie: string) {
  return {
    get: (path: string) => call(cookie, "GET", path),
    post: (path: string, body: unknown = {}) => call(cookie, "POST", path, body),
    patch: (path: string, body: unknown) => call(cookie, "PATCH", path, body),
    del: (path: string) => call(cookie, "DELETE", path),
  };
}

async function signup(username: string) {
  const r = await call(undefined, "POST", "/api/signup", {
    username,
    email: `${username}@test.dev`,
    password: "password123",
  });
  expect(r.status).toBe(200);
  return { ...as(r.cookie ?? ""), id: r.data.user.id as number };
}

async function befriend(a: Awaited<ReturnType<typeof signup>>, b: Awaited<ReturnType<typeof signup>>, bName: string) {
  await a.post("/api/friends/requests", { usernameOrEmail: bName });
  const { data } = await b.get("/api/friends/requests");
  await b.post(`/api/friends/requests/${data.incoming[0].id}/accept`);
}

const manual = (title: string) => ({ title, author: "Author", year: "2000", coverUrl: "", public: true });
const titles = (books: { title: string }[]) => books.map((b) => b.title);

beforeEach(() => {
  db = createTestDb();
});

describe("auth", () => {
  test("signup, me, login and logout return the same user shape", async () => {
    const alice = await signup("alice");
    const me = await alice.get("/api/me");
    expect(me.data.user).toMatchObject({ username: "alice", bookLimit: 25, discoverable: true });

    const bad = await call(undefined, "POST", "/api/login", { usernameOrEmail: "alice", password: "wrong-pass" });
    expect(bad.status).toBe(401);

    const login = await call(undefined, "POST", "/api/login", { usernameOrEmail: "alice", password: "password123" });
    expect(login.data.user).toMatchObject({ username: "alice", bookLimit: 25, discoverable: true });
    expect(login.cookie).toMatch(/^session=\w+/);

    await as(login.cookie ?? "").post("/api/logout");
    expect((await as(login.cookie ?? "").get("/api/me")).data.user).toBeNull();
  });

  test("the theme is saved to the account and returned with the user", async () => {
    const alice = await signup("alice");
    expect((await alice.get("/api/me")).data.user.theme).toBeNull();

    const theme = { preset: "gruvbox", font: "mono" };
    expect((await alice.post("/api/me/theme", { theme })).status).toBe(200);
    expect((await alice.get("/api/me")).data.user.theme).toEqual(theme);

    expect((await alice.post("/api/me/theme", { theme: "gruvbox" })).status).toBe(400);
    expect((await alice.post("/api/me/theme", { theme: { junk: "x".repeat(5000) } })).status).toBe(400);
  });

  test("the session cookie is Lax so other sites can't send it on POSTs", async () => {
    const res = await handleApi(
      db,
      new Request("http://test/api/signup", {
        method: "POST",
        body: JSON.stringify({ username: "alice", email: "a@test.dev", password: "password123" }),
      }),
    );
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Max-Age=2592000");
  });

  test("protected routes require a session", async () => {
    expect((await call(undefined, "GET", "/api/me/books")).status).toBe(401);
  });

  test("an API token authenticates as a bearer", async () => {
    const alice = await signup("alice");
    const { data } = await alice.post("/api/token");
    const res = await handleApi(
      db,
      new Request("http://test/api/me/books", { headers: { authorization: `Bearer ${data.token}` } }),
    );
    expect(res.status).toBe(200);
  });
});

describe("ranked lists", () => {
  test("adding, reordering, re-ranking and removing keeps ranks contiguous", async () => {
    const alice = await signup("alice");
    for (const t of ["A", "B", "C"]) await alice.post("/api/books/manual", manual(t));
    let books = (await alice.get("/api/me/books")).data.books;
    expect(titles(books)).toEqual(["A", "B", "C"]);

    const ids = Object.fromEntries(books.map((b: { title: string; book_id: number }) => [b.title, b.book_id]));
    await alice.post("/api/me/books/reorder", { ordered: [ids.C, ids.A, ids.B] });
    await alice.patch(`/api/me/books/${ids.B}`, { rank: 1 });
    books = (await alice.del(`/api/me/books/${ids.C}`)).data.books;
    expect(titles(books)).toEqual(["B", "A"]);
    expect(books.map((b: { rank: number }) => b.rank)).toEqual([1, 2]);
  });

  test("the book limit blocks adding more reads", async () => {
    const alice = await signup("alice");
    await db.prepare("UPDATE users SET book_limit = 1 WHERE id = ?").bind(alice.id).run();
    expect((await alice.post("/api/books/manual", manual("A"))).status).toBe(200);
    const r = await alice.post("/api/books/manual", manual("B"));
    expect(r.status).toBe(400);
    expect(r.data.error).toContain("maximum of 1");
  });

  test("wishlist -> reading -> back to wishlist restores rank and owned", async () => {
    const alice = await signup("alice");
    for (const t of ["W1", "W2", "W3"]) await alice.post("/api/me/wishlist/manual", manual(t));
    const wish = (await alice.get("/api/me/wishlist")).data.books;
    const w2 = wish[1].book_id;
    await alice.post(`/api/me/wishlist/${w2}/owned`, { owned: true });

    await alice.post("/api/me/reading/from-wishlist", { book_id: w2 });
    expect(titles((await alice.get("/api/me/wishlist")).data.books)).toEqual(["W1", "W3"]);
    expect(titles((await alice.get("/api/me/reading")).data.books)).toEqual(["W2"]);

    await alice.post(`/api/me/reading/${w2}/back-to-wishlist`);
    const restored = (await alice.get("/api/me/wishlist")).data.books;
    expect(titles(restored)).toEqual(["W1", "W2", "W3"]);
    expect(restored[1].owned).toBe(1);
  });

  test("finishing a book moves it to reads", async () => {
    const alice = await signup("alice");
    const { data } = await alice.post("/api/me/reading/manual", manual("R"));
    await alice.post(`/api/me/reading/${data.book.id}/finish`);
    expect(titles((await alice.get("/api/me/books")).data.books)).toEqual(["R"]);
    expect((await alice.get("/api/me/reading")).data.books).toEqual([]);
  });
});

describe("status", () => {
  test("setting a status moves a book between lists", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    const book_id = (await bob.post("/api/books/manual", manual("Dune"))).data.book.id;
    const set = (status: string) => alice.post("/api/me/status", { book_id, status });
    const lists = async () => {
      const { mine } = (await alice.get(`/api/books/${book_id}`)).data.book;
      return ["read", "wishlist", "reading"].filter((list) => mine[list]);
    };

    for (const [status, list] of [
      ["wish", "wishlist"],
      ["reading", "reading"],
      ["wish", "wishlist"],
      ["read", "read"],
    ]) {
      expect((await set(status)).data.mine).toBe(status);
      expect(await lists()).toEqual([list]);
    }
    expect((await set("wish")).status).toBe(400);
    expect((await set("reading")).data.mine).toBe("rereading");
    expect(await lists()).toEqual(["read", "reading"]);
    expect((await set("wish")).status).toBe(400);
    expect((await set("read")).data.mine).toBe("read");
    expect(await lists()).toEqual(["read"]);
    expect((await set("owned")).status).toBe(400);

    expect((await set("listened")).data.mine).toBe("listened");
    expect((await set("listening")).data.mine).toBe("relistening");
    expect((await set("reading")).data.mine).toBe("rereading");
    expect((await set("read")).data.mine).toBe("listened");
    expect((await set("read")).data.mine).toBe("read");
  });

  test("a book finished while listening is marked listened", async () => {
    const alice = await signup("alice");
    const book_id = (await alice.post("/api/me/reading/manual", manual("Dune"))).data.book.id;
    const set = (status: string) => alice.post("/api/me/status", { book_id, status });
    expect((await set("listening")).data.mine).toBe("listening");
    expect((await set("read")).data.mine).toBe("listened");
  });

  test("the book limit applies to books marked read", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    const book_id = (await bob.post("/api/books/manual", manual("Dune"))).data.book.id;
    for (let i = 0; i < 25; i++) await alice.post("/api/books/manual", manual(`B${i}`));
    expect((await alice.post("/api/me/status", { book_id, status: "read" })).status).toBe(400);
  });
});

describe("categories", () => {
  async function shelf() {
    const alice = await signup("alice");
    const ids: Record<string, number> = {};
    for (const t of ["Dune", "Emma", "Foundation", "Gatsby", "Hyperion"]) {
      ids[t] = (await alice.post("/api/books/manual", manual(t))).data.book.id;
    }
    const scifi = (await alice.post("/api/me/categories", { name: "Sci-fi" })).data.category.id;
    for (const t of ["Dune", "Foundation", "Hyperion"]) {
      await alice.post(`/api/me/books/${ids[t]}/categories`, { category_ids: [scifi] });
    }
    return { alice, ids, scifi };
  }

  test("a book's page lists only the viewer's categories for it", async () => {
    const { alice, ids, scifi } = await shelf();
    expect((await alice.get(`/api/books/${ids.Dune}`)).data.book.mine.category_ids).toEqual([scifi]);
    expect((await alice.get(`/api/books/${ids.Emma}`)).data.book.mine.category_ids).toEqual([]);
    const bob = await signup("bob");
    expect((await bob.get(`/api/books/${ids.Dune}`)).data.book.mine.category_ids).toEqual([]);
  });

  test("reordering a category moves only its books, within the slots they held", async () => {
    const { alice, ids, scifi } = await shelf();
    const { data } = await alice.post(`/api/me/categories/${scifi}/reorder`, { ordered: [ids.Hyperion] });
    expect(titles(data.books)).toEqual(["Hyperion", "Emma", "Dune", "Gatsby", "Foundation"]);
    expect(data.books.map((b: { rank: number }) => b.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  test("global reorder carries into the category; removing a read or deleting a category cleans up", async () => {
    const { alice, ids, scifi } = await shelf();
    await alice.post("/api/me/books/reorder", { ordered: [ids.Foundation] });
    let books = (await alice.get("/api/me/books")).data.books;
    const inScifi = (bs: { title: string; category_ids: number[] }[]) =>
      titles(bs.filter((b) => b.category_ids.includes(scifi)));
    expect(inScifi(books)).toEqual(["Foundation", "Dune", "Hyperion"]);

    books = (await alice.del(`/api/me/books/${ids.Dune}`)).data.books;
    expect(inScifi(books)).toEqual(["Foundation", "Hyperion"]);

    expect((await alice.del(`/api/me/categories/${scifi}`)).data.categories).toEqual([]);
    books = (await alice.get("/api/me/books")).data.books;
    expect(titles(books)).toEqual(["Foundation", "Emma", "Gatsby", "Hyperion"]);
    expect(books.every((b: { category_ids: number[] }) => b.category_ids.length === 0)).toBe(true);
  });

  test("names are unique per user ignoring case, and other users' categories are off limits", async () => {
    const { alice, ids, scifi } = await shelf();
    expect((await alice.post("/api/me/categories", { name: " sci-FI " })).status).toBe(400);
    expect((await alice.post("/api/me/categories", { name: "  " })).status).toBe(400);
    expect((await alice.patch(`/api/me/categories/${scifi}`, { name: "SCI-FI" })).status).toBe(200);

    const bob = await signup("bob");
    expect((await bob.post("/api/me/categories", { name: "Sci-fi" })).status).toBe(200);
    expect((await bob.del(`/api/me/categories/${scifi}`)).status).toBe(404);
    expect((await bob.post(`/api/me/categories/${scifi}/reorder`, { ordered: [] })).status).toBe(404);

    const { data } = await bob.post("/api/books/manual", { ...manual("Bob's"), category_ids: [scifi] });
    expect(data.books[0].category_ids).toEqual([]);
    expect((await bob.post(`/api/me/books/${ids.Dune}/categories`, { category_ids: [] })).status).toBe(404);
  });

  test("categories follow a book from wishlist to reading and back, and go once it is on no list", async () => {
    const { alice, ids, scifi } = await shelf();
    const id = ids.Dune;
    await alice.post("/api/me/reading", { book_id: id });
    await alice.del(`/api/me/books/${id}`);
    await alice.del(`/api/me/reading/${id}`);
    await alice.post("/api/me/wishlist", { book_id: id });
    const on = async (list: string) => (await alice.get(`/api/me/${list}`)).data.books[0]?.category_ids;
    expect(await on("wishlist")).toEqual([]);

    await alice.post(`/api/me/books/${id}/categories`, { category_ids: [scifi] });
    expect(await on("wishlist")).toEqual([scifi]);
    await alice.post("/api/me/reading/from-wishlist", { book_id: id });
    expect(await on("reading")).toEqual([scifi]);
    await alice.post(`/api/me/reading/${id}/back-to-wishlist`);
    expect(await on("wishlist")).toEqual([scifi]);
    await alice.post("/api/me/reading/from-wishlist", { book_id: id });
    await alice.del(`/api/me/reading/${id}`);
    expect(await on("wishlist")).toEqual([scifi]);
    await alice.post("/api/me/reading/from-wishlist", { book_id: id });
    await alice.post(`/api/me/reading/${id}/finish`);
    const { books } = (await alice.get("/api/me/books")).data;
    expect(books.find((b: { book_id: number }) => b.book_id === id).category_ids).toEqual([scifi]);
  });

  test("starting a wishlist book takes it off the wishlist, keeping its categories and place", async () => {
    const { alice, ids, scifi } = await shelf();
    for (const t of ["Dune", "Emma"]) {
      await alice.del(`/api/me/books/${ids[t]}`);
      await alice.post("/api/me/wishlist", { book_id: ids[t] });
    }
    await alice.post(`/api/me/books/${ids.Dune}/categories`, { category_ids: [scifi] });

    const { data } = await alice.post("/api/me/reading", { book_id: ids.Dune });
    expect(data.books[0].category_ids).toEqual([scifi]);
    expect(titles((await alice.get("/api/me/wishlist")).data.books)).toEqual(["Emma"]);
    await alice.post(`/api/me/reading/${ids.Dune}/back-to-wishlist`);
    expect(titles((await alice.get("/api/me/wishlist")).data.books)).toEqual(["Dune", "Emma"]);
  });

  test("friends see categories used only on a public wishlist item", async () => {
    const { alice, ids } = await shelf();
    const later = (await alice.post("/api/me/categories", { name: "Later" })).data.category.id;
    await alice.del(`/api/me/books/${ids.Emma}`);
    await alice.post("/api/me/wishlist", { book_id: ids.Emma, public: false });
    await alice.post(`/api/me/books/${ids.Emma}/categories`, { category_ids: [later] });

    const bob = await signup("bob");
    await befriend(alice, bob, "bob");
    const names = async () =>
      (await bob.get("/api/friends/alice/books")).data.categories.map((c: { name: string }) => c.name);
    expect(await names()).toEqual(["Sci-fi"]);
    await alice.post(`/api/me/wishlist/${ids.Emma}/public`, { public: true });
    expect(await names()).toEqual(["Later", "Sci-fi"]);
  });

  test("friends see categories with public books, holding only public books", async () => {
    const { alice, ids, scifi } = await shelf();
    const hidden = (await alice.post("/api/me/categories", { name: "Hidden" })).data.category.id;
    await alice.post(`/api/me/books/${ids.Emma}/categories`, { category_ids: [hidden] });
    await alice.post(`/api/me/books/${ids.Emma}/public`, { public: false });
    await alice.post(`/api/me/books/${ids.Dune}/public`, { public: false });

    const bob = await signup("bob");
    await befriend(alice, bob, "bob");
    const { data } = await bob.get("/api/friends/alice/books");
    expect(data.categories).toEqual([{ id: scifi, name: "Sci-fi" }]);
    expect(titles(data.books.filter((b: { category_ids: number[] }) => b.category_ids.includes(scifi)))).toEqual([
      "Foundation",
      "Hyperion",
    ]);
  });
});

describe("listened", () => {
  test("a read can be marked listened, and friends see the flag", async () => {
    const alice = await signup("alice");
    const id = (await alice.post("/api/books/manual", manual("Dune"))).data.book.id;
    expect((await alice.get("/api/me/books")).data.books[0].listened).toBe(0);

    const { data } = await alice.post(`/api/me/books/${id}/listened`, { listened: true });
    expect(data.books[0].listened).toBe(1);

    const bob = await signup("bob");
    expect((await bob.post(`/api/me/books/${id}/listened`, { listened: true })).status).toBe(404);
    await befriend(alice, bob, "bob");
    expect((await bob.get("/api/friends/alice/books")).data.books[0].listened).toBe(1);
  });

  test("a book being listened to is finished as listened", async () => {
    const alice = await signup("alice");
    const id = (await alice.post("/api/me/reading/manual", manual("Dune"))).data.book.id;
    expect((await alice.post("/api/me/reading/999/listening", { listening: true })).status).toBe(404);
    const { data } = await alice.post(`/api/me/reading/${id}/listening`, { listening: true });
    expect(data.books[0].listening).toBe(1);

    await alice.post(`/api/me/reading/${id}/finish`);
    expect((await alice.get("/api/me/books")).data.books[0].listened).toBe(1);
  });
});

describe("friends", () => {
  test("friends see each other's public books; strangers get 403", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    const carol = await signup("carol");
    await alice.post("/api/books/manual", manual("Public"));
    await alice.post("/api/books/manual", { ...manual("Private"), public: false });
    await befriend(alice, bob, "bob");

    expect(titles((await bob.get("/api/friends/alice/books")).data.books)).toEqual(["Public"]);
    expect((await carol.get("/api/friends/alice/books")).status).toBe(403);
    expect((await carol.get("/api/friends/nobody/books")).status).toBe(404);
  });

  test("book detail lists friend activity", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    await befriend(alice, bob, "bob");
    const { data } = await alice.post("/api/books/manual", manual("Shared"));
    await bob.post("/api/me/wishlist", { book_id: data.book.id, public: true });
    const detail = (await alice.get(`/api/books/${data.book.id}`)).data.book;
    expect(detail.friends).toEqual([expect.objectContaining({ username: "bob", status: "wishlist" })]);
  });

  test("wishlist items are public unless marked private", async () => {
    const alice = await signup("alice");
    const a = (await alice.post("/api/books/manual", manual("A"))).data.book.id;
    const b = (await alice.post("/api/books/manual", manual("B"))).data.book.id;
    await alice.del(`/api/me/books/${a}`);
    await alice.del(`/api/me/books/${b}`);
    await alice.post("/api/me/wishlist", { book_id: a });
    const { data } = await alice.post("/api/me/wishlist", { book_id: b, public: false });
    expect(data.books.map((w: { public: number }) => w.public)).toEqual([1, 0]);
  });

  test("book detail shows which of my lists the book is on", async () => {
    const alice = await signup("alice");
    const { data } = await alice.post("/api/books/manual", { ...manual("Mine"), review: "Loved it" });
    await alice.post("/api/me/reading", { book_id: data.book.id });
    const { mine } = (await alice.get(`/api/books/${data.book.id}`)).data.book;
    expect(mine).toEqual({
      read: { rank: 1, review: "Loved it", listened: 0, public: 1 },
      wishlist: null,
      reading: { listening: 0 },
      category_ids: [],
    });
  });
});

describe("clubs", () => {
  async function clubWithMembers() {
    const alice = await signup("alice");
    const bob = await signup("bob");
    const carol = await signup("carol");
    await befriend(alice, bob, "bob");
    await befriend(alice, carol, "carol");
    const { data } = await alice.post("/api/clubs", { name: "Club", usernames: ["bob", "carol"] });
    const clubId = data.club.id as number;
    await bob.post(`/api/clubs/${clubId}/respond`, { accept: true });
    await carol.post(`/api/clubs/${clubId}/respond`, { accept: true });
    const books: number[] = [];
    for (const t of ["X", "Y", "Z"]) books.push((await alice.post("/api/books/manual", manual(t))).data.book.id);
    return { alice, bob, carol, clubId, books };
  }

  async function nominations(user: ReturnType<typeof as>, clubId: number) {
    return (await user.get(`/api/clubs/${clubId}`)).data.club.nominations as { id: number; title: string }[];
  }

  const vote = (user: ReturnType<typeof as>, clubId: number, ...ballot: number[]) =>
    user.post(`/api/clubs/${clubId}/vote`, { ballot });

  test("ranked ballots score 3-2-1, hidden until the vote closes", async () => {
    const { alice, bob, carol, clubId, books } = await clubWithMembers();
    for (const id of books) await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [x, y, z] = (await nominations(alice, clubId)).map((n) => n.id);
    // X gets two firsts (6) but Y collects 2 + 2 + 3 = 7.
    await vote(alice, clubId, z);
    await vote(alice, clubId, x, y);
    await vote(bob, clubId, x, y, z);
    await vote(carol, clubId, y);

    const open = (await bob.get(`/api/clubs/${clubId}`)).data.club;
    expect(open).toMatchObject({ myBallot: [x, y, z], votedCount: 3 });
    expect(Object.keys(open.nominations[0])).not.toContain("points");

    expect((await carol.post(`/api/clubs/${clubId}/close-vote`)).status).toBe(403);
    expect((await alice.post(`/api/clubs/${clubId}/close-vote`)).status).toBe(200);
    const club = (await bob.get(`/api/clubs/${clubId}`)).data.club;
    expect(club).toMatchObject({ stage: "closed", nominations: [], currentPick: { title: "Y", mine: null } });

    await bob.post("/api/me/status", { book_id: books[2], status: "wish" });
    const path = `/api/clubs/${clubId}/results/${club.currentPick.id}`;
    const { results } = (await bob.get(path)).data;
    expect(results.voters).toBe(3);
    expect(results.nominations).toMatchObject([
      { title: "Y", points: 7, firsts: 1, seconds: 2, thirds: 0, mine: null },
      { title: "X", points: 6, firsts: 2, mine: null },
      { title: "Z", points: 1, thirds: 1, mine: "wish" },
    ]);

    // The next round starts clean, may repeat a book, and leaves the results alone.
    await alice.post(`/api/clubs/${clubId}/open-nominations`);
    expect((await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: books[0] })).status).toBe(200);
    expect(titles(await nominations(alice, clubId))).toEqual(["X"]);
    expect((await bob.get(path)).data.results.nominations).toHaveLength(3);
    const dave = await signup("dave");
    expect((await dave.get(path)).status).toBe(403);
  });

  test("ballots hold up to three different books", async () => {
    const { alice, clubId, books } = await clubWithMembers();
    for (const id of books) await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [x] = await nominations(alice, clubId);
    expect((await vote(alice, clubId, x.id, x.id)).status).toBe(400);
    expect((await vote(alice, clubId, 1, 2, 3, 4)).status).toBe(400);
    expect((await vote(alice, clubId, 999)).status).toBe(404);
    expect((await vote(alice, clubId)).data.club.myBallot).toEqual([]);
  });

  test("members nominate up to three and can withdraw only their own", async () => {
    const { alice, bob, clubId, books } = await clubWithMembers();
    const extra = (await alice.post("/api/books/manual", manual("W"))).data.book.id;
    for (const id of books) await bob.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    expect((await bob.post(`/api/clubs/${clubId}/nominate`, { book_id: extra })).status).toBe(400);
    await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: extra });

    const [x, , , w] = await nominations(bob, clubId);
    expect((await bob.del(`/api/clubs/${clubId}/nominations/${w.id}`)).status).toBe(403);
    expect((await bob.del(`/api/clubs/${clubId}/nominations/${x.id}`)).status).toBe(200);
    expect((await bob.post(`/api/clubs/${clubId}/nominate`, { book_id: books[0] })).status).toBe(200);
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [y] = await nominations(bob, clubId);
    expect((await bob.del(`/api/clubs/${clubId}/nominations/${y.id}`)).status).toBe(403);
  });

  test("equal points go to the most first choices", async () => {
    const { alice, bob, carol, clubId, books } = await clubWithMembers();
    for (const id of books) await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [x, y, z] = (await nominations(alice, clubId)).map((n) => n.id);
    // X: 2 + 2 = 4. Z: 3 + 1 = 4, with a first choice. Y: 3.
    await vote(alice, clubId, z, x);
    await vote(bob, clubId, y, x, z);
    expect((await vote(carol, clubId)).status).toBe(200);
    expect((await alice.post(`/api/clubs/${clubId}/close-vote`)).status).toBe(200);
    expect((await alice.get(`/api/clubs/${clubId}`)).data.club.currentPick.title).toBe("Z");
  });

  test("a full tie needs a runoff, which keeps the dropped books in the results", async () => {
    const { alice, bob, carol, clubId, books } = await clubWithMembers();
    for (const id of books) await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [x, y, z] = (await nominations(alice, clubId)).map((n) => n.id);
    await vote(alice, clubId, x, y);
    await vote(bob, clubId, y, x, z);

    const tie = await alice.post(`/api/clubs/${clubId}/close-vote`);
    expect(tie.status).toBe(400);
    expect(tie.data).toMatchObject({ runoffNeeded: true, runoffTitles: ["X", "Y"] });

    const runoff = (await alice.post(`/api/clubs/${clubId}/runoff`)).data.club;
    expect(runoff).toMatchObject({ stage: "runoff", myBallot: [], votedCount: 0 });
    expect(runoff.nominations.map((n: { eliminated: number }) => n.eliminated)).toEqual([0, 0, 1]);
    expect((await vote(carol, clubId, z)).status).toBe(404);
    for (const u of [alice, carol]) await vote(u, clubId, y);
    const { club } = (await alice.post(`/api/clubs/${clubId}/close-vote`)).data;
    expect(club.currentPick.title).toBe("Y");
    const { results } = (await alice.get(`/api/clubs/${clubId}/results/${club.currentPick.id}`)).data;
    expect(results.nominations).toMatchObject([
      { title: "Y", points: 6 },
      { title: "X", points: 0 },
      { title: "Z", points: 1, eliminated: 1 },
    ]);
  });

  test("stages gate nominating and voting", async () => {
    const { alice, bob, clubId, books } = await clubWithMembers();
    await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: books[0] });
    const [x] = await nominations(alice, clubId);
    expect((await vote(bob, clubId, x.id)).status).toBe(400);
    expect((await bob.post(`/api/clubs/${clubId}/start-voting`)).status).toBe(403);
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    expect((await bob.post(`/api/clubs/${clubId}/nominate`, { book_id: books[1] })).status).toBe(400);
  });

  test("vetoes release votes and are one per member", async () => {
    const { alice, bob, clubId, books } = await clubWithMembers();
    for (const id of books.slice(0, 2)) await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [x, y] = await nominations(alice, clubId);
    await vote(alice, clubId, x.id, y.id);
    expect((await bob.post(`/api/clubs/${clubId}/veto`, { nominationId: x.id })).status).toBe(200);
    expect((await bob.post(`/api/clubs/${clubId}/veto`, { nominationId: y.id })).status).toBe(400);
    expect((await alice.get(`/api/clubs/${clubId}`)).data.club.myBallot).toEqual([y.id]);

    // Y moved up to first choice.
    const { club } = (await alice.post(`/api/clubs/${clubId}/close-vote`)).data;
    const { results } = (await alice.get(`/api/clubs/${clubId}/results/${club.currentPick.id}`)).data;
    expect(results.nominations).toMatchObject([
      { title: "Y", points: 3 },
      { title: "X", vetoedBy: "bob" },
    ]);
  });

  test("the club moves on by itself 30s after everyone has fully taken part", async () => {
    const { alice, bob, carol, clubId } = await clubWithMembers();
    const expire = () => execute(db, "UPDATE clubs SET advance_at = advance_at - 30 WHERE id = ?", clubId);
    const club = async () => (await alice.get(`/api/clubs/${clubId}`)).data.club;
    let n = 0;
    for (const u of [alice, bob, carol]) {
      for (let i = 0; i < 3; i++) {
        const id = (await alice.post("/api/books/manual", manual(`B${n++}`))).data.book.id;
        await u.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
      }
    }
    expect((await club()).advanceIn).toBeGreaterThan(25);

    // Withdrawing cancels the countdown; nominating again restarts it.
    const mine = (await nominations(bob, clubId)).find((x) => x.title === "B3");
    await bob.del(`/api/clubs/${clubId}/nominations/${mine?.id}`);
    expect((await club()).advanceIn).toBeNull();
    const again = (await alice.post("/api/books/manual", manual("B3"))).data.book.id;
    await bob.post(`/api/clubs/${clubId}/nominate`, { book_id: again });
    await expire();
    expect(await club()).toMatchObject({ stage: "voting", advanceIn: null });
    const { data } = await bob.get("/api/notifications");
    expect(JSON.stringify(data)).toContain("Voting is open");

    const [a, b, c] = (await nominations(alice, clubId)).map((x) => x.id);
    await vote(alice, clubId, a, b, c);
    await vote(bob, clubId, b, a, c);
    await vote(carol, clubId, a, b);
    expect((await club()).advanceIn).toBeNull();
    await vote(carol, clubId, a, b, c);
    await expire();
    expect((await club()).currentPick.title).toBe("B0");
  });

  test("resetting to nominations holds a full slate until something is removed", async () => {
    const { alice, bob, carol, clubId } = await clubWithMembers();
    const club = async () => (await alice.get(`/api/clubs/${clubId}`)).data.club;
    let n = 0;
    for (const u of [alice, bob, carol]) {
      for (let i = 0; i < 3; i++) {
        const id = (await alice.post("/api/books/manual", manual(`B${n++}`))).data.book.id;
        await u.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
      }
    }
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    await alice.post(`/api/clubs/${clubId}/back-to-nominations`);
    expect(await club()).toMatchObject({ stage: "nominating", advanceIn: null });

    const [first] = await nominations(alice, clubId);
    await alice.del(`/api/clubs/${clubId}/nominations/${first.id}`);
    expect((await club()).advanceIn).toBeNull();
    const again = (await alice.post("/api/books/manual", manual("B0"))).data.book.id;
    await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: again });
    expect((await club()).advanceIn).toBeGreaterThan(25);
  });

  test("a tie when everyone has voted goes to a runoff by itself", async () => {
    const { alice, bob, carol, clubId, books } = await clubWithMembers();
    for (const id of books.slice(0, 2)) await alice.post(`/api/clubs/${clubId}/nominate`, { book_id: id });
    await alice.post(`/api/clubs/${clubId}/start-voting`);
    const [x, y] = (await nominations(alice, clubId)).map((n) => n.id);
    await bob.post(`/api/clubs/${clubId}/leave`);
    await vote(alice, clubId, x, y);
    await vote(carol, clubId, y, x);
    await execute(db, "UPDATE clubs SET advance_at = advance_at - 30 WHERE id = ?", clubId);
    expect((await alice.get(`/api/clubs/${clubId}`)).data.club).toMatchObject({ stage: "runoff", votedCount: 0 });
  });

  test("non-members can't see a club; a missing club is 404", async () => {
    const { clubId } = await clubWithMembers();
    const dave = await signup("dave");
    expect((await dave.get(`/api/clubs/${clubId}`)).status).toBe(403);
    expect((await dave.get("/api/clubs/999")).status).toBe(404);
  });
});

describe("notifications", () => {
  test("club activity groups, and opening the panel leaves only pending actions unread", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    const carol = await signup("carol");
    await befriend(alice, bob, "bob");
    const { data } = await alice.post("/api/clubs", { name: "Club", usernames: ["bob"] });
    await bob.post(`/api/clubs/${data.club.id}/respond`, { accept: true });
    for (const t of ["N1", "N2"]) {
      const book = (await bob.post("/api/books/manual", manual(t))).data.book;
      await bob.post(`/api/clubs/${data.club.id}/nominate`, { book_id: book.id });
    }
    await carol.post("/api/friends/requests", { usernameOrEmail: "alice" });

    const before = (await alice.get("/api/notifications")).data;
    const nominationGroup = before.notifications.find((n: { type: string }) => n.type === "club_nominations");
    expect(nominationGroup.ids).toHaveLength(2);

    const after = (await alice.post("/api/notifications/seen")).data;
    expect(after.unreadCount).toBe(1);
    expect(after.notifications[0]).toMatchObject({ type: "friend_request", actionable: true });
  });

  test("opening the panel clears more unread notifications than D1 allows bound variables", async () => {
    const alice = await signup("alice");
    for (let i = 0; i < 150; i++) await core.createNotification(db, alice.id, "friend_accepted", `user${i} accepted`);
    expect((await alice.post("/api/notifications/seen")).data.unreadCount).toBe(0);
  });
});

describe("email", () => {
  const tokenFor = async (userId: number) =>
    (await queryOne<{ token: string }>(db, "SELECT token FROM email_verifications WHERE user_id = ?", userId))?.token;

  test("signup sends a confirmation link that verifies the email once", async () => {
    const alice = await signup("alice");
    expect((await alice.get("/api/me")).data.user).toMatchObject({ emailVerified: false, digest: true });
    expect((await alice.post("/api/me/verify-email")).status).toBe(400);

    const res = await handleApi(db, new Request(`http://test/api/verify-email?token=${await tokenFor(alice.id)}`));
    expect(res.status).toBe(302);
    expect((await alice.get("/api/me")).data.user.emailVerified).toBe(true);
    expect(await tokenFor(alice.id)).toBeUndefined();
  });

  test("unsubscribe only acts on POST", async () => {
    const alice = await signup("alice");
    const row = await queryOne<{ unsubscribe_token: string }>(
      db,
      "SELECT unsubscribe_token FROM users WHERE id = ?",
      alice.id,
    );
    const url = `http://test/api/unsubscribe?token=${row?.unsubscribe_token}`;

    await handleApi(db, new Request(url));
    expect((await alice.get("/api/me")).data.user.digest).toBe(true);
    await handleApi(db, new Request(url, { method: "POST" }));
    expect((await alice.get("/api/me")).data.user.digest).toBe(false);

    await alice.post("/api/me/digest", { enabled: true });
    expect((await alice.get("/api/me")).data.user.digest).toBe(true);
  });

  test("digests go to confirmed, opted-in users with something new since the last one", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    await execute(db, "UPDATE users SET email_verified_at = 1");
    await bob.post("/api/friends/requests", { usernameOrEmail: "alice" });
    const recipients = async () => (await core.digestRecipients(db)).map((r) => r.username);

    expect(await recipients()).toEqual(["alice"]);
    expect(await core.unreadNotifications(db, alice.id)).toHaveLength(1);

    await execute(db, "UPDATE notifications SET created_at = created_at - 60");
    await execute(db, "UPDATE users SET last_digest_at = unixepoch() - 30");
    expect(await recipients()).toEqual([]);

    await core.createNotification(db, alice.id, "friend_accepted", "x accepted");
    expect(await recipients()).toEqual(["alice"]);

    await alice.post("/api/me/digest", { enabled: false });
    expect(await recipients()).toEqual([]);
  });
});

describe("Google Books search", () => {
  const realFetch = globalThis.fetch;
  const volume = (id: string, title: string, author: string) => ({
    id,
    volumeInfo: { title, authors: [author], publishedDate: "2003-11-04" },
  });
  const work = {
    title: "A Psalm for the Wild-Built",
    authors: [{ author: { key: "/authors/OL1A" } }],
    first_publish_date: "2021",
  };

  function stubFetch({ google, openLibrary }: { google: "ok" | "quota"; openLibrary: boolean }) {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://www.googleapis.com/")) {
        if (google === "quota") return new Response("Quota exceeded", { status: 429 });
        if (url.includes("/volumes/")) {
          return Response.json(volume("XgT6DwAAQBAJ", "A Psalm for the Wild-Built", "Becky Chambers"));
        }
        return Response.json({
          items: [
            volume("BZvXZ1au0VcC", "Brothers Karamazov", "Fyodor Dostoevsky"),
            volume("LNyEDwAAQBAJ", "The Brothers Karamazov: A Novel", "Fyodor Dostoyevsky"),
            volume("XgT6DwAAQBAJ", "A Psalm for the Wild-Built", "Becky Chambers"),
            volume("SUMMARY0001", "Summary of The Brothers Karamazov", "Quick Reads"),
            volume("BIBLE000001", "Holy Bible", "Various"),
          ],
        });
      }
      if (!openLibrary) return new Response("Bad gateway", { status: 502 });
      if (url.includes("/search.json")) {
        return Response.json({ docs: [{ key: "/works/OL166894W", title: "The Brothers Karamazov" }] });
      }
      if (url.includes("/authors/")) return Response.json({ name: "Becky Chambers" });
      return Response.json(work);
    }) as typeof fetch;
  }

  beforeEach(() => setGoogleBooksKey("test-key"));
  afterEach(() => {
    globalThis.fetch = realFetch;
    setGoogleBooksKey(undefined);
  });

  test("search uses Google Books, shows each book once and drops unrelated or derivative titles", async () => {
    stubFetch({ google: "ok", openLibrary: false });
    const alice = await signup("alice");
    const { status, data } = await alice.get("/api/books/search?q=karamazov");
    expect(status).toBe(200);
    expect(data.results.map((r: { key: string }) => r.key)).toEqual(["gb:BZvXZ1au0VcC"]);
  });

  test("search falls back to Open Library when the Google quota is spent", async () => {
    stubFetch({ google: "quota", openLibrary: true });
    const alice = await signup("alice");
    const { data } = await alice.get("/api/books/search?q=karamazov");
    expect(data.results).toMatchObject([{ key: "/works/OL166894W", title: "The Brothers Karamazov" }]);
  });

  test("a Google Books result for a saved book carries the saved book's key", async () => {
    const alice = await signup("alice");
    stubFetch({ google: "quota", openLibrary: true });
    const saved = await alice.post("/api/me/status", { ol_key: "/works/OL22561871W", status: "wish" });

    stubFetch({ google: "ok", openLibrary: false });
    const { data } = await alice.get("/api/books/search?q=psalm");
    expect(data.results.find((r: { title: string }) => r.title === "A Psalm for the Wild-Built")).toMatchObject({
      key: saved.data.book.ol_key,
      added: true,
      mine: "wish",
    });
  });

  test("a Google Books book becomes the Open Library work when that is added later", async () => {
    const alice = await signup("alice");
    const bob = await signup("bob");
    stubFetch({ google: "ok", openLibrary: false });
    const gb = await alice.post("/api/me/status", { ol_key: "gb:XgT6DwAAQBAJ", status: "wish" });
    expect(gb.data.book.ol_key).toBe("gb:XgT6DwAAQBAJ");

    stubFetch({ google: "quota", openLibrary: true });
    const ol = await bob.post("/api/me/status", { ol_key: "/works/OL22561871W", status: "wish" });
    expect(ol.data.book).toMatchObject({
      id: gb.data.book.id,
      ol_key: "/works/OL22561871W",
      title: "A Psalm for the Wild-Built",
      first_publish_year: 2021,
    });
  });
});
