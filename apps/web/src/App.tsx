import { readinessSchema, type MeResponse, type Readiness } from '@shotroom/shared';
import { useCallback, useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import { getMe, signOut } from './auth/api';
import { AuthForm } from './auth/AuthForm';
import { StudioForm } from './auth/StudioForm';
import { ClientsPage } from './shares/ClientsPage';
import { LinksPage } from './shares/LinksPage';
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
      <Health state={health} />
      {session.kind === 'loading' && <p className="muted">Checking your sign-in…</p>}
      {session.kind === 'error' && (
        <p role="alert" className="bad">
          {session.message}
        </p>
      )}
      {session.kind === 'signed-out' && (
        <div className="landing">
          <section className="landing-text" aria-labelledby="landing-heading">
            <h2 id="landing-heading">
              Deliver every shoot as a private gallery, and see which photos your clients love
            </h2>
            <p className="lede">
              Upload straight from the browser. Send each client a link of their own. They like and
              download without an account, and you see who chose what.
            </p>
            <ul className="landing-facts">
              <li>RAW, JPEG and iPhone HEIC files, up to 1 GB each</li>
              <li>Links that end on a date you choose, or whenever you turn them off</li>
              <li>Downloads as originals, full-size JPEGs or smaller web copies</li>
            </ul>
          </section>
          <AuthForm onDone={refreshSession} />
        </div>
      )}
      {session.kind === 'signed-in' && !session.me.studio && <StudioForm onDone={refreshSession} />}
      {session.kind === 'signed-in' && session.me.studio && (
        <>
          <nav className="tabs" aria-label="Studio">
            <NavLink to="/" end>
              Photos
            </NavLink>
            <NavLink to="/links">Links</NavLink>
            <NavLink to="/clients">Clients</NavLink>
          </nav>
          <Routes>
            <Route path="/" element={<UploadPanel onSessionEnded={endSession} />} />
            <Route path="/links" element={<LinksPage onSessionEnded={endSession} />} />
            <Route path="/clients" element={<ClientsPage onSessionEnded={endSession} />} />
            <Route path="*" element={<p className="muted">This page does not exist.</p>} />
          </Routes>
        </>
      )}
    </main>
  );
}

/** Says nothing while everything works. Only a missing database or storage is worth a line. */
function Health({ state }: { state: HealthState }) {
  if (state.kind === 'loading') return null;
  if (state.kind === 'error') {
    return (
      <p role="alert" className="bad">
        The API is not reachable: {state.message}. Is `pnpm dev` running?
      </p>
    );
  }
  const { database, storage } = state.readiness.checks;
  if (database.ok && storage.ok) return null;
  return (
    <p className="muted">
      Database: <Status ok={database.ok} /> · Storage: <Status ok={storage.ok} />
    </p>
  );
}

function Status({ ok }: { ok: boolean }) {
  return <strong className={ok ? 'good' : 'bad'}>{ok ? 'OK' : 'Not reachable'}</strong>;
}
