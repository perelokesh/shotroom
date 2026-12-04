import { PASSWORD_MIN_LENGTH } from '@shotroom/shared';
import { useState, type FormEvent } from 'react';
import { signIn, signUp } from './api';

/** Sign in, or create an account. Calls `onDone` once the browser holds a login cookie. */
export function AuthForm({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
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
    try {
      if (creating) await signUp({ name: name.trim(), email: email.trim(), password });
      else await signIn({ email: email.trim(), password });
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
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
      </div>
    </form>
  );
}
