import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "../i18n";
import { useFocusTrap } from "./useFocusTrap";

type Confirmation = {
  title: string;
  description: string;
  confirm: string;
  cancel: () => void;
  accept: () => void;
  disabled?: boolean;
  danger?: boolean;
  children?: ReactNode;
};

/** Présente la portée exacte d'une décision et place le focus sur l'option réversible. */
export function ConfirmDialog({ title, description, confirm, cancel, accept, disabled, danger, children }: Confirmation) {
  const { t } = useT();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const detailsId = useId();
  const committed = useRef(false);
  useFocusTrap(panel, { active: true, onEscape: cancel });

  /** Empêche une activation redoublée avant le prochain rendu. */
  const submit = () => {
    if (disabled || committed.current) return;
    committed.current = true;
    accept();
  };

  return createPortal(
    <div className="palette-backdrop confirm-backdrop" onClick={(event) => {
      event.stopPropagation();
      if (event.target === event.currentTarget) cancel();
    }}>
      <div className="palette palette-confirm confirm-dialog" ref={panel} role="alertdialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={detailsId} tabIndex={-1}
        onKeyDown={(event) => { if (event.repeat && ["Enter", " "].includes(event.key)) event.preventDefault(); }}>
        <h2 id={titleId}>{title}</h2>
        <p id={detailsId} className="hint">{description}</p>
        <div className="confirm-content">{children}</div>
        <div className="row">
          <button type="button" className="btn" onClick={cancel}>{t("common.cancel")}</button>
          <button type="button" className={danger ? "btn btn-danger" : "btn btn-primary"} disabled={disabled} onClick={submit}>
            {confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
