import type { ClientSummary } from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { SessionEndedError } from '../photos/api';
import { fetchClients, formatDay } from './api';

/**
 * The people the studio shared photos with. Clients have no account: they appear here once they give
 * their name in a gallery, after their first like or download.
 */
export function ClientsPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [clients, setClients] = useState<ClientSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchClients(controller.signal)
      .then(setClients)
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(failure instanceof Error ? failure.message : 'Could not load your clients.');
      });
    return () => controller.abort();
  }, [onSessionEnded]);

  return (
    <section aria-labelledby="clients-heading" className="clients">
      <h2 id="clients-heading">Clients</h2>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      {clients === null && !error && <p className="muted">Loading your clients…</p>}
      {clients?.length === 0 && (
        <p className="muted">
          No clients yet. When someone likes or downloads a photo from one of your links, the
          gallery asks for their name, and they appear here.
        </p>
      )}
      {clients && clients.length > 0 && (
        <table className="client-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Links</th>
              <th scope="col" className="number">
                Likes
              </th>
              <th scope="col" className="number">
                Downloads
              </th>
              <th scope="col">First seen</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((client) => (
              <tr key={client.id}>
                <td>{client.name}</td>
                <td>{client.email ?? <span className="muted">None given</span>}</td>
                <td>{client.links.map((link) => link.name).join(', ') || '–'}</td>
                <td className="number">{client.likes}</td>
                <td className="number">{client.downloads}</td>
                <td>{formatDay(client.firstSeenAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
