import { useState } from 'react';

/** Shown while photos are being selected: how many, select all, delete, done. */
export function SelectionBar({
  count,
  selectableCount,
  onSelectAll,
  onClear,
  onDelete,
  onDone,
}: {
  count: number;
  selectableCount: number;
  onSelectAll: () => void;
  onClear: () => void;
  onDelete: () => Promise<void>;
  onDone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const photos = count === 1 ? '1 photo' : `${count} photos`;

  if (confirming && count > 0) {
    return (
      <div className="selection-bar" role="group" aria-label="Confirm delete">
        <span className="selection-count">
          Delete {photos}? They will be removed from your library.
        </span>
        <button
          className="danger"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onDelete().finally(() => {
              setBusy(false);
              setConfirming(false);
            });
          }}
        >
          {busy ? 'Deleting…' : `Delete ${photos}`}
        </button>
        <button className="quiet" disabled={busy} onClick={() => setConfirming(false)}>
          Keep them
        </button>
      </div>
    );
  }

  return (
    <div className="selection-bar" role="group" aria-label="Selected photos">
      <span className="selection-count">
        {count === 0 ? 'Tap photos to select them' : `${count} selected`}
      </span>
      {count < selectableCount ? (
        <button className="quiet" onClick={onSelectAll}>
          Select all {selectableCount}
        </button>
      ) : (
        <button className="quiet" onClick={onClear}>
          Clear
        </button>
      )}
      <button className="danger" disabled={count === 0} onClick={() => setConfirming(true)}>
        Delete
      </button>
      <button className="quiet" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
