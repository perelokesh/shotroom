import { readinessSchema, type MeResponse, type Readiness } from '@shotroom/shared';
import { PRODUCT_NAME } from '@shotroom/shared/brand';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Route, Routes } from 'react-router';
import { getMe, signOut } from './auth/api';
import { AuthForm } from './auth/AuthForm';
import { StudioForm } from './auth/StudioForm';
import { ActivityPage } from './activity/ActivityPage';
import { EnquiriesPage } from './crm/EnquiriesPage';
import { HomePage } from './home/HomePage';
import { EventForm } from './crm/EventForm';
import { EventPage } from './crm/EventPage';
import { ProjectPage } from './crm/ProjectPage';
import { ProjectsPage } from './crm/ProjectsPage';
import { TeamPage } from './crm/TeamPage';
import { ClientsPage } from './shares/ClientsPage';
import { LinksPage } from './shares/LinksPage';
import { SettingsPage } from './studio/SettingsPage';
import { PoweredBy, StudioMark, accentStyle } from './studio/StudioBrand';
import { SideNav, type SideNavItem } from './ui/SideNav';
import { UploadPanel } from './upload/UploadPanel';

/** The side bar: Home, the CRM, then the photo screens that were there before. */
const STUDIO_NAV: readonly SideNavItem[] = [
  {
    to: '/',
    label: 'Home',
    end: true,
    icon: <NavIcon d="M3 11l9-7 9 7M5 9.5V20h14V9.5M10 20v-6h4v6" />,
  },
  {
    to: '/enquiries',
    label: 'Enquiries',
    icon: <NavIcon d="M3 13h4l2 3h6l2-3h4M5 5h14l2 8v6H3v-6z" />,
  },
  { to: '/projects', label: 'Projects', icon: <NavIcon d="M3 6h6l2 2h10v11H3z" /> },
  {
    to: '/activity',
    label: 'Activity',
    icon: <NavIcon d="M3 12h4l3-8 4 16 3-8h4" />,
  },
  {
    to: '/team',
    label: 'Team',
    icon: (
      <NavIcon d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6" />
    ),
  },
  {
    to: '/photos',
    label: 'All photos',
    icon: <NavIcon d="M3 4h18v16H3zM21 16l-5-5-8 8M9 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" />,
  },
  {
    to: '/links',
    label: 'Share links',
    icon: (
      <NavIcon d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    ),
  },
  {
    to: '/clients',
    label: 'Clients',
    icon: <NavIcon d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" />,
  },
];

/** For the owner only: the studio's name, logo and colour. */
const SETTINGS_NAV: SideNavItem = {
  to: '/settings',
  label: 'Studio settings',
  icon: (
    <NavIcon d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  ),
};

function NavIcon({ d }: { d: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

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
  // After a settings change: ask who is signed in again, so the header shows the new name and logo.
  const refreshSessionQuietly = useCallback(() => setReloads((count) => count + 1), []);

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

  // The tab carries the studio's name while a studio is signed in, the product's otherwise.
  const studio = session.kind === 'signed-in' ? session.me.studio : null;
  useEffect(() => {
    document.title = studio ? studio.displayName : PRODUCT_NAME;
  }, [studio]);
  const nav = useMemo(
    () => (studio?.role === 'OWNER' ? [...STUDIO_NAV, SETTINGS_NAV] : STUDIO_NAV),
    [studio?.role],
  );

  async function leave() {
    await signOut().catch(() => {});
    setSession({ kind: 'signed-out' });
    refreshSession();
  }

  if (session.kind === 'signed-in' && session.me.studio) {
    const { me } = session;
    const myStudio = session.me.studio;
    return (
      <div className="studio-shell" style={accentStyle(myStudio.accentColor)}>
        <SideNav
          label="Studio"
          items={nav}
          header={
            <div className="sidenav-brand">
              <StudioMark name={myStudio.displayName} logoUrl={myStudio.logoUrl} />
            </div>
          }
          footer={
            <div className="sidenav-who">
              <span>{me.user.email}</span>
              <button className="quiet" onClick={() => void leave()}>
                Sign out
              </button>
              <PoweredBy />
            </div>
          }
        />
        <main className="studio-main">
          <Health state={health} />
          <Routes>
            <Route path="/" element={<HomePage onSessionEnded={endSession} />} />
            <Route path="/photos" element={<UploadPanel onSessionEnded={endSession} />} />
            <Route path="/links" element={<LinksPage onSessionEnded={endSession} />} />
            <Route path="/clients" element={<ClientsPage onSessionEnded={endSession} />} />
            <Route path="/enquiries" element={<EnquiriesPage onSessionEnded={endSession} />} />
            <Route path="/projects" element={<ProjectsPage onSessionEnded={endSession} />} />
            <Route
              path="/projects/:projectId"
              element={<ProjectPage onSessionEnded={endSession} />}
            />
            <Route
              path="/projects/:projectId/photos"
              element={<ProjectPage onSessionEnded={endSession} tab="photos" />}
            />
            <Route
              path="/projects/:projectId/events/new"
              element={<EventForm onSessionEnded={endSession} />}
            />
            <Route
              path="/projects/:projectId/events/:eventId"
              element={<EventPage onSessionEnded={endSession} />}
            />
            <Route path="/activity" element={<ActivityPage onSessionEnded={endSession} />} />
            <Route path="/team" element={<TeamPage onSessionEnded={endSession} />} />
            <Route
              path="/settings"
              element={
                <SettingsPage
                  isOwner={myStudio.role === 'OWNER'}
                  onSessionEnded={endSession}
                  onSaved={refreshSessionQuietly}
                />
              }
            />
            <Route path="*" element={<p className="muted">This page does not exist.</p>} />
          </Routes>
        </main>
      </div>
    );
  }

  return (
    <main className="page">
      <header className="top">
        <h1>{PRODUCT_NAME}</h1>
        {session.kind === 'signed-in' && (
          <div className="who">
            <span>
              {session.me.studio ? `${session.me.studio.displayName} · ` : ''}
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
              <li>RAW and JPEG files, up to 1 GB each</li>
              <li>Links that end on a date you choose, or whenever you turn them off</li>
              <li>Downloads as originals, full-size JPEGs or smaller web copies</li>
            </ul>
          </section>
          <AuthForm onDone={refreshSession} />
        </div>
      )}
      {session.kind === 'signed-in' && !session.me.studio && <StudioForm onDone={refreshSession} />}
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
