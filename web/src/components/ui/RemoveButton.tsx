import { IconX } from "./icons";

export function RemoveButton({ title, onClick, disabled }: { title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="icon-btn remove"
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
    >
      <IconX size={14} />
    </button>
  );
}
