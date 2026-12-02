import { IconBook } from "./icons";

export function Cover({ url, size }: { url?: string | null; size?: "sm" | "lg" }) {
  const className = `cover${size ? ` ${size}` : ""}`;
  if (url) return <img className={className} src={url} alt="" loading="lazy" decoding="async" />;
  return (
    <span className={`${className} no-cover`}>
      <IconBook size={size === "sm" ? 14 : size === "lg" ? 32 : 18} />
    </span>
  );
}

export function Byline({ author, year, extra }: { author?: string | null; year?: number | null; extra?: string }) {
  return (
    <div className="author">
      {author || "Unknown author"}
      {year ? ` · ${year}` : ""}
      {extra ? ` · ${extra}` : ""}
    </div>
  );
}
