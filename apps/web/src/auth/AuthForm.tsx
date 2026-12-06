import { PASSWORD_MIN_LENGTH } from '@shotroom/shared';
import { useState, type FormEvent } from 'react';
import { requestPasswordReset, signIn, signUp } from './api';

/** Sign in, or create an account. Calls `onDone` once the browser holds a login cookie. */
export function AuthForm({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up' | 'forgot'>('sign-in');
  const [sent, setSent] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = mode === 'sign-up';

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    if (mode === 'forgot') {
      try {
        await requestPasswordReset(email.trim());
        setSent(true);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      if (creating) await signUp({ name: name.trim(), email: email.trim(), password });
      else await signIn({ email: email.trim(), password });
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  const back = (
    <button
      type="button"
      className="quiet"
      onClick={() => {
        setMode('sign-in');
        setSent(false);
        setError(null);
      }}
    >
      Back to sign in
    </button>
  );

  if (mode === 'forgot') {
    return (
      <form
        onSubmit={(event) => void submit(event)}
        className="card"
        aria-labelledby="auth-heading"
      >
        <h2 id="auth-heading">Choose a new password</h2>
        {sent ? (
          <p role="status">
            If there is an account for {email.trim()}, an email with a link is on its way. The link
            works for one hour.
          </p>
        ) : (
          <label className="field">
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </label>
        )}
        {error && (
          <p role="alert" className="bad">
            {error}
          </p>
        )}
        <div className="actions">
          {!sent && (
            <button type="submit" disabled={busy}>
              {busy ? 'Please wait…' : 'Email me a link'}
            </button>
          )}
          {back}
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="card" aria-labelledby="auth-heading">
      <h2 id="auth-heading">{creating ? 'Create your account' : 'Sign in'}</h2>
      {creating && (
        <label className="field">
          Your name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            required
          />
        </label>
      )}
      <label className="field">
        Email
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
        />
      </label>
      <label className="field">
        Password
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete={creating ? 'new-password' : 'current-password'}
          minLength={creating ? PASSWORD_MIN_LENGTH : undefined}
          required
        />
        {creating && <span className="hint">At least {PASSWORD_MIN_LENGTH} characters.</span>}
      </label>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Please wait…' : creating ? 'Create account' : 'Sign in'}
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => {
            setMode(creating ? 'sign-in' : 'sign-up');
            setError(null);
          }}
        >
          {creating ? 'I already have an account' : 'Create an account'}
        </button>
        {!creating && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setMode('forgot');
              setError(null);
            }}
          >
            Forgot password
          </button>
        )}
      </div>
    </form>
  );
}
