import { normalizeTitle } from "./ol";

// Loose identity for books from different sources: "The Brothers Karamazov:
// A Novel" by "Fyodor Dostoyevsky" is the same book as "Brothers Karamazov"
// by "Fyodor Dostoevsky".

export function titleKey(title: string): string {
  // Subtitles, and sellers' "Title by Author" listings.
  const main = title.split(/[:(]|\s+by\s+/i)[0] || title;
  return normalizeTitle(main.normalize("NFKD").replace(/[̀-ͯ]/g, ""))
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function surname(author: string): string {
  const first = author
    .split(",")[0]
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z ]/g, "");
  return first.trim().split(/\s+/).pop() ?? "";
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Transliterations differ by a letter or two: Dostoevsky / Dostoyevsky, Tolstoy / Tolstoi.
function sameAuthor(a: string, b: string): boolean {
  const [x, y] = [surname(a), surname(b)];
  if (!x || !y) return !x && !y;
  return x === y || (Math.min(x.length, y.length) >= 5 && editDistance(x, y) <= 2);
}

export function sameBook(a: { title: string; author: string }, b: { title: string; author: string }): boolean {
  const t = titleKey(a.title);
  return t !== "" && t === titleKey(b.title) && sameAuthor(a.author, b.author);
}
