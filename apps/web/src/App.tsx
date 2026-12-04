import { readinessSchema, type Readiness } from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { UploadPanel } from './upload/UploadPanel';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; readiness: Readiness }
  | { kind: 'error'; message: string };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health/ready', { signal: controller.signal })
      .then(async (response) => {
        // 503 still carries a readable body that says which check failed.
        const readiness = readinessSchema.parse(await response.json());
        setState({ kind: 'ready', readiness });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Could not reach the API',
        });
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="page">
      <h1>Shotroom</h1>
      <p className="lede">Upload photos straight to storage. Originals are never changed.</p>
      <Health state={state} />
      <UploadPanel />
    </main>
  );
}

function Health({ state }: { state: State }) {
  if (state.kind === 'loading') return <p className="muted">Checking the API…</p>;
  if (state.kind === 'error') {
    return (
      <p role="alert" className="bad">
        The API is not reachable: {state.message}. Is `pnpm dev` running?
      </p>
    );
  }
  const { database, storage } = state.readiness.checks;
  return (
    <p className="muted">
      Database: <Status ok={database.ok} /> · Storage: <Status ok={storage.ok} />
    </p>
  );
}

function Status({ ok }: { ok: boolean }) {
  return <strong className={ok ? 'good' : 'bad'}>{ok ? 'OK' : 'Not reachable'}</strong>;
}
