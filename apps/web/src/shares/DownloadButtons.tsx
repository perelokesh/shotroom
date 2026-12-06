import type { DownloadQuality } from '@shotroom/shared';
import { useEffect, useRef, useState } from 'react';
import { QUALITY_LABELS, saveFile, whenReady, type AskForDownload } from './api';

/**
 * One button per quality the viewer may download. A copy that is made the first time says so while
 * it waits; the browser's own download starts when the file is ready.
 */
export function DownloadButtons({
  ask,
  qualities,
}: {
  ask: AskForDownload;
  qualities: readonly DownloadQuality[];
}) {
  const [working, setWorking] = useState<DownloadQuality | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  // Moving to another photo or closing the view stops a wait that is still running.
  useEffect(() => () => controller.current?.abort(), [ask]);

  async function start(quality: DownloadQuality) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setWorking(quality);
    setError(null);
    try {
      const { url } = await whenReady(ask, quality, { signal: current.signal });
      if (!current.signal.aborted) saveFile(url);
    } catch (failure) {
      if (!current.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'The download did not start.');
      }
    } finally {
      if (!current.signal.aborted) setWorking(null);
    }
  }

  if (qualities.length === 0) return null;
  return (
    <div className="downloads">
      <div className="download-buttons" role="group" aria-label="Download">
        {qualities.map((quality) => (
          <button
            key={quality}
            className={quality === qualities[0] ? undefined : 'quiet'}
            disabled={working !== null}
            onClick={() => void start(quality)}
          >
            {working === quality
              ? quality === 'ORIGINAL'
                ? 'Starting…'
                : 'Preparing…'
              : QUALITY_LABELS[quality]}
          </button>
        ))}
      </div>
      <p className="download-status" role="status">
        {working && working !== 'ORIGINAL'
          ? 'The first download of a copy takes a few seconds.'
          : error}
      </p>
    </div>
  );
}
