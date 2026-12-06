import { useState, type FormEvent } from 'react';
import { createStudio } from './api';

/** Shown once, right after the first sign-up: the new studio the photos will belong to. */
export function StudioForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createStudio(name.trim());
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="card"
      aria-labelledby="studio-heading"
    >
      <h2 id="studio-heading">Name your studio</h2>
      <p className="muted">
        Photos you upload belong to your studio. Clients see this name on their galleries.
      </p>
      <label className="field">
        Studio name
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          minLength={2}
          maxLength={80}
          required
        />
      </label>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Please wait…' : 'Create studio'}
        </button>
      </div>
    </form>
  );
}
