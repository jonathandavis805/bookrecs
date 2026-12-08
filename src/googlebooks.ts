import { sameBook } from "./match";
import type { OLHit, OLWork } from "./ol";

// Primary search provider, with Open Library as the fallback. Books from here are stored under
// "gb:<volumeId>" keys so they can be told apart from Open Library works.

const API = "https://www.googleapis.com/books/v1/volumes";
const TIMEOUT_MS = 6000;
export const GB_PREFIX = "gb:";

let apiKey: string | undefined;

export function setGoogleBooksKey(key: string | undefined) {
  apiKey = key;
}

interface VolumeJson {
  id: string;
  volumeInfo?: {
    title?: string;
    authors?: string[];
    publishedDate?: string;
    description?: string;
    imageLinks?: { thumbnail?: string };
  };
}

async function getJson<T>(url: string): Promise<T> {
  if (!apiKey) throw new Error("Google Books is not configured");
  const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}key=${apiKey}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google Books responded ${res.status}`);
  return (await res.json()) as T;
}

// Thumbnails come as http with a page-curl overlay.
const coverOf = (v: VolumeJson) =>
  v.volumeInfo?.imageLinks?.thumbnail?.replace(/^http:/, "https:").replace("&edge=curl", "");

const yearOf = (v: VolumeJson) => {
  const y = Number(v.volumeInfo?.publishedDate?.slice(0, 4));
  return Number.isFinite(y) && y > 0 ? y : undefined;
};

// Descriptions are HTML.
function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function searchVolumes(query: string): Promise<OLHit[]> {
  const { items = [] } = await getJson<{ items?: VolumeJson[] }>(
    `${API}?q=${encodeURIComponent(query)}&printType=books&maxResults=20` +
      "&fields=items(id,volumeInfo(title,authors,publishedDate,imageLinks/thumbnail))",
  );
  // Google Books lists every edition; show each book once.
  const hits: OLHit[] = [];
  for (const v of items) {
    const title = v.volumeInfo?.title;
    const author = v.volumeInfo?.authors?.[0] ?? "";
    if (!title || hits.some((h) => sameBook(h, { title, author }))) continue;
    hits.push({ key: `${GB_PREFIX}${v.id}`, title, author, coverUrl: coverOf(v), year: yearOf(v) });
  }
  return hits;
}

export async function fetchVolume(key: string): Promise<OLWork | null> {
  try {
    const v = await getJson<VolumeJson>(`${API}/${encodeURIComponent(key.slice(GB_PREFIX.length))}`);
    const info = v.volumeInfo;
    if (!info?.title) return null;
    return {
      key,
      title: info.title,
      author: (info.authors ?? []).slice(0, 3).join(", "),
      coverUrl: coverOf(v),
      year: yearOf(v),
      synopsis: info.description ? plainText(info.description) : undefined,
    };
  } catch {
    return null;
  }
}
