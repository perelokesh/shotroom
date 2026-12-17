import { useId, useState } from 'react';

/**
 * Shown while photos are being selected: how many, select all, tag, move, share, delete, done. In
 * Recently deleted, the only action is Restore. Share is left out when there is no `onShare` (a link
 * belongs to one project, so it needs one).
 */
export function SelectionBar({
  count,
  selectableCount,
  restoring = false,
  onSelectAll,
  onClear,
  onDelete,
  onRestore,
  onShare,
  onMove,
  onDone,
  tags = [],
  activeTag = null,
  onTag,
}: {
  count: number;
  /** Every photo of this filter, including pages not loaded yet. */
  selectableCount: number;
  restoring?: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDelete: () => Promise<void>;
  onRestore: () => Promise<void>;
  onShare?: () => void;
  onMove?: () => void;
  onDone: () => void;
  /** The studio's tags, offered while typing. */
  tags?: string[];
  /** The tag the library is filtered by, which can be taken off the selected photos. */
  activeTag?: string | null;
  onTag?: (action: 'tag' | 'untag', name: string) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [tagging, setTagging] = useState(false);
  const [tagName, setTagName] = useState('');
  const listId = useId();
  const [busy, setBusy] = useState(false);
  const photos = count === 1 ? '1 photo' : `${count} photos`;

  if (confirming && count > 0) {
    return (
      <div className="selection-bar" role="group" aria-label="Confirm delete">
        <span className="selection-count">
          Delete {photos}? They stay in Recently deleted for 30 days.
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

  if (tagging && count > 0 && onTag) {
    const run = (action: 'tag' | 'untag', name: string) => {
      setBusy(true);
      void onTag(action, name).finally(() => {
        setBusy(false);
        setTagging(false);
        setTagName('');
      });
    };
    return (
      <form
        className="selection-bar"
        aria-label="Tag photos"
        onSubmit={(event) => {
          event.preventDefault();
          if (tagName.trim()) run('tag', tagName.trim());
        }}
      >
        <label className="selection-count" htmlFor={`${listId}-input`}>
          Tag {photos}
        </label>
        <input
          id={`${listId}-input`}
          className="tag-input"
          list={listId}
          value={tagName}
          maxLength={40}
          placeholder="ceremony"
          autoFocus
          onChange={(event) => setTagName(event.target.value)}
        />
        <datalist id={listId}>
          {tags.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
        <button type="submit" disabled={busy || !tagName.trim()}>
          Add tag
        </button>
        {activeTag && (
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => run('untag', activeTag)}
          >
            Remove {activeTag}
          </button>
        )}
        <button type="button" className="quiet" disabled={busy} onClick={() => setTagging(false)}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className="selection-bar" role="group" aria-label="Selected photos">
      <span className="selection-count">
        {count === 0 ? 'Nothing selected' : `${count} selected`}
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
      {restoring ? (
        <button
          disabled={count === 0 || busy}
          onClick={() => {
            setBusy(true);
            void onRestore().finally(() => setBusy(false));
          }}
        >
          {busy ? 'Restoring…' : 'Restore'}
        </button>
      ) : (
        <>
          {onTag && (
            <button className="quiet" disabled={count === 0} onClick={() => setTagging(true)}>
              Tag
            </button>
          )}
          {onMove && (
            <button className="quiet" disabled={count === 0} onClick={onMove}>
              Move
            </button>
          )}
          {onShare && (
            <button disabled={count === 0} onClick={onShare}>
              Share
            </button>
          )}
          <button className="danger" disabled={count === 0} onClick={() => setConfirming(true)}>
            Delete
          </button>
        </>
      )}
      <button className="quiet" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
