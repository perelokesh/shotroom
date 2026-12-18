import type { FormEvent, ReactNode, RefObject } from 'react';
import { Button } from './Button';

/**
 * The one form layout for adding or changing a record: New project, Log or edit an enquiry, Add or
 * edit a person. A card over the list on a desktop, a sheet on a phone or tablet (wrap it in
 * Sheet). The title and Close sit on top, the fields in two columns (one on a phone), and the
 * footer has the save button first and Cancel next to it.
 */
export function FormPanel({
  headingId,
  title,
  intro,
  onSubmit,
  onCancel,
  submitLabel,
  busy = false,
  error,
  status,
  footerNote,
  formRef,
  children,
}: {
  headingId: string;
  title: string;
  intro?: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  /** A short line after a save, such as "Priya Rao is on the team." */
  status?: string | null;
  /** Fine print above the buttons. */
  footerNote?: ReactNode;
  formRef?: RefObject<HTMLFormElement | null>;
  /** The fields. Give a field `className="full"` to span both columns. */
  children: ReactNode;
}) {
  return (
    <form
      ref={formRef}
      className="crm-card crm-form crm-form-panel ui-sheet"
      aria-labelledby={headingId}
      noValidate
      onSubmit={onSubmit}
    >
      <div className="crm-panel-top">
        <h2 id={headingId} className="crm-form-title">
          {title}
        </h2>
        <button type="button" className="crm-close" onClick={onCancel}>
          Close <span aria-hidden="true">(Esc)</span>
        </button>
      </div>
      {intro && <p className="crm-k">{intro}</p>}
      <div className="crm-grid-2">{children}</div>
      {footerNote && <p className="crm-note">{footerNote}</p>}
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="crm-note">
          {status}
        </p>
      )}
      <div className="crm-actions crm-form-panel-actions">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
