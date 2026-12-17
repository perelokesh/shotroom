import { PRODUCT_NAME } from '@shotroom/shared/brand';
import { PASSWORD_MIN_LENGTH } from '@shotroom/shared';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { resetPassword } from './api';

/**
 * Where the link in the password email leads. The API has checked the token on the way here; a link
 * that has expired arrives with ?error=INVALID_TOKEN instead.
 */
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page">
      <header className="top">
        <h1>{PRODUCT_NAME}</h1>
      </header>
      {!token || params.get('error') ? (
        <section className="card">
          <h2>This link no longer works</h2>
          <p>Links to choose a new password work once, for one hour. Ask for a new one.</p>
          <Link to="/">Back to sign in</Link>
        </section>
      ) : done ? (
        <section className="card">
          <h2>Password changed</h2>
          <p>Sign in with your new password. Other devices were signed out.</p>
          <Link to="/">Sign in</Link>
        </section>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          className="card"
          aria-labelledby="reset-heading"
        >
          <h2 id="reset-heading">Choose a new password</h2>
          <label className="field">
            New password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              required
            />
            <span className="hint">At least {PASSWORD_MIN_LENGTH} characters.</span>
          </label>
          {error && (
            <p role="alert" className="bad">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Please wait…' : 'Save password'}
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
