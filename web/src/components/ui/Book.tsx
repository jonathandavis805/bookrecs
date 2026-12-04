import { useState } from "react";
import { IconBook } from "./icons";

export function Cover({ url, size }: { url?: string | null; size?: "sm" | "lg" }) {
  const [failed, setFailed] = useState<string | null>(null);
  const className = `cover${size ? ` ${size}` : ""}`;
  if (url && failed !== url) {
    return (
      <img className={className} src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(url)} />
    );
  }
  return (
    <span className={`${className} no-cover`}>
      <IconBook size={size === "sm" ? 14 : size === "lg" ? 32 : 18} />
    </span>
  );
}

const yearLabel = (year: number) => (year < 0 ? `${-year} BC` : String(year));

// <bdi> keeps a right-to-left author from swapping places with the year.
export function Byline({ author, year, extra }: { author?: string | null; year?: number | null; extra?: string }) {
  return (
    <div className="author">
      <bdi>{author || "Unknown author"}</bdi>
      {year ? ` · ${yearLabel(year)}` : ""}
      {extra ? ` · ${extra}` : ""}
    </div>
  );
}
