import { readinessSchema, type MeResponse, type Readiness } from '@shotroom/shared';
import { useCallback, useEffect, useState } from 'react';
import { getMe, signOut } from './auth/api';
import { AuthForm } from './auth/AuthForm';
import { StudioForm } from './auth/StudioForm';
import { UploadPanel } from './upload/UploadPanel';

type HealthState =
  | { kind: 'loading' }
  | { kind: 'ready'; readiness: Readiness }
  | { kind: 'error'; message: string };

type SessionState =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; me: MeResponse }
  | { kind: 'error'; message: string };

export function App() {
  const [health, setHealth] = useState<HealthState>({ kind: 'loading' });
  const [session, setSession] = useState<SessionState>({ kind: 'loading' });
  // Bumping this number asks the server again who is signed in.
  const [reloads, setReloads] = useState(0);
  const refreshSession = () => setReloads((count) => count + 1);
  const endSession = useCallback(() => setSession({ kind: 'signed-out' }), []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health/ready', { signal: controller.signal })
      .then(async (response) => {
        // 503 still carries a readable body that says which check failed.
        const readiness = readinessSchema.parse(await response.json());
        setHealth({ kind: 'ready', readiness });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setHealth({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Could not reach the API',
        });
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getMe(controller.signal)
      .then((me) => setSession(me ? { kind: 'signed-in', me } : { kind: 'signed-out' }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSession({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Could not reach the API',
        });
      });
    return () => controller.abort();
  }, [reloads]);

  async function leave() {
    await signOut().catch(() => {});
    setSession({ kind: 'signed-out' });
    refreshSession();
  }

  return (
    <main className="page">
      <header className="top">
        <h1>Shotroom</h1>
        {session.kind === 'signed-in' && (
          <div className="who">
            <span>
              {session.me.studio ? `${session.me.studio.name} · ` : ''}
              {session.me.user.email}
            </span>
            <button className="quiet" onClick={() => void leave()}>
              Sign out
            </button>
          </div>
        )}
      </header>
      <p className="lede">Upload photos straight to storage. Originals are never changed.</p>
      <Health state={health} />
      {session.kind === 'loading' && <p className="muted">Checking your sign-in…</p>}
      {session.kind === 'error' && (
        <p role="alert" className="bad">
          {session.message}
        </p>
      )}
      {session.kind === 'signed-out' && <AuthForm onDone={refreshSession} />}
      {session.kind === 'signed-in' && !session.me.studio && <StudioForm onDone={refreshSession} />}
      {session.kind === 'signed-in' && session.me.studio && (
        <UploadPanel onSessionEnded={endSession} />
      )}
    </main>
  );
}

function Health({ state }: { state: HealthState }) {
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
