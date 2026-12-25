import { useEffect, useRef } from "react";

/** The same compact confirmation used by destructive sidebar actions. */
export default function InlineDeleteConfirm({
  label,
  detail,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
}: {
  label: string;
  detail?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const action = confirmLabel.toLowerCase();
  useEffect(() => {
    // Move focus from a menu that just closed to the non-destructive choice.
    cancel.current?.focus();
  }, []);

  return (
    <span
      role="group"
      aria-label={`Confirm ${confirmLabel === "Delete" ? "deletion of" : action} ${label}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      className="flex shrink-0 items-center gap-1 text-xs"
    >
      {detail && <span className="text-[10px] text-muted">{detail}</span>}
      <button
        type="button"
        aria-label={`Confirm ${action} ${label}`}
        onClick={onConfirm}
        className="rounded bg-rose-600 px-1.5 py-0.5 text-white"
      >
        {confirmLabel}
      </button>
      <button
        ref={cancel}
        type="button"
        aria-label={`Cancel ${action} ${label}`}
        onClick={onCancel}
        className="px-1 text-muted"
      >
        Cancel
      </button>
    </span>
  );
}
