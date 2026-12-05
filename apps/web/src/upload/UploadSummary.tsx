import type { UploadTotals } from '../photos/photos';

export interface SkippedFile {
  name: string;
  reason: string;
}

/**
 * One line for the whole batch, kept at the bottom of the screen while it runs, instead of a row per file.
 * Files the page refused (wrong type, too large) are listed here, since they never get a tile.
 */
export function UploadSummary({
  totals,
  skipped,
  onRetryFailed,
  onRemoveFailed,
  onCancelAll,
  onDismiss,
}: {
  totals: UploadTotals;
  skipped: SkippedFile[];
  onRetryFailed: () => void;
  onRemoveFailed: () => void;
  onCancelAll: () => void;
  onDismiss: () => void;
}) {
  const { total, done, failed, active, percent } = totals;
  if (total === 0 && skipped.length === 0) return null;
  const finished = total > 0 && active === 0;

  return (
    <div className="upload-summary">
      {total > 0 && (
        <div className="upload-summary-line">
          {/* Counts change a few times per batch; the percentage changes all the time, so it is not announced. */}
          <span role="status">
            {finished
              ? failed === 0
                ? `All ${total} uploaded.`
                : `${done} of ${total} uploaded. ${failed} failed.`
              : `Uploading ${done} of ${total}${failed > 0 ? ` · ${failed} failed` : ''}`}
          </span>
          {!finished && <span className="upload-summary-percent">{percent}%</span>}
          <span className="upload-summary-actions">
            {failed > 0 && <button onClick={onRetryFailed}>Retry failed</button>}
            {finished && failed > 0 && (
              <button className="quiet" onClick={onRemoveFailed}>
                Remove failed
              </button>
            )}
            {!finished && (
              <button className="quiet" onClick={onCancelAll}>
                Cancel remaining
              </button>
            )}
            {finished && failed === 0 && (
              <button className="quiet" onClick={onDismiss}>
                Close
              </button>
            )}
          </span>
        </div>
      )}
      {!finished && total > 0 && (
        <progress max={100} value={percent} aria-label="Upload progress of this batch" />
      )}
      {skipped.length > 0 && (
        <div className="upload-skipped">
          <p>
            {skipped.length === 1
              ? '1 file was not uploaded:'
              : `${skipped.length} files were not uploaded:`}
          </p>
          <ul>
            {skipped.slice(0, 5).map((file, index) => (
              <li key={index}>
                {file.name}: {file.reason}
              </li>
            ))}
            {skipped.length > 5 && <li>and {skipped.length - 5} more.</li>}
          </ul>
          {total === 0 && (
            <button className="quiet" onClick={onDismiss}>
              Close
            </button>
          )}
        </div>
      )}
    </div>
  );
}
