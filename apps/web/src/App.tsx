import { readinessSchema, type Readiness } from '@shotroom/shared';
import { useEffect, useState } from 'react';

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
      <p className="lede">Setup check. Everything below should say OK.</p>
      {state.kind === 'loading' && <p>Checking the API…</p>}
      {state.kind === 'error' && (
        <p role="alert" className="bad">
          The API is not reachable: {state.message}. Is `pnpm dev` running?
        </p>
      )}
      {state.kind === 'ready' && (
        <ul className="checks">
          <li>
            Database: <Status ok={state.readiness.checks.database.ok} />
          </li>
          <li>
            Storage: <Status ok={state.readiness.checks.storage.ok} />
          </li>
        </ul>
      )}
    </main>
  );
}

function Status({ ok }: { ok: boolean }) {
  return <strong className={ok ? 'good' : 'bad'}>{ok ? 'OK' : 'Not reachable'}</strong>;
}
