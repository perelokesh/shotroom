// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DataTable } from './DataTable';

afterEach(cleanup);

const rows = [{ id: '1', name: 'Ananya Mehta', phone: '+919820014471', email: 'a@example.com' }];

describe('DataTable on a phone', () => {
  it('labels each cell with its column, for the stacked card, and marks columns left out', () => {
    render(
      <DataTable
        caption="Clients"
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          { key: 'name', header: 'Name', cell: (row) => row.name },
          { key: 'phone', header: 'Phone', cell: (row) => row.phone },
          { key: 'email', header: 'Email', phone: false, cell: (row) => row.email },
        ]}
      />,
    );
    const phone = screen.getByRole('cell', { name: '+919820014471' });
    expect(phone.getAttribute('data-label')).toBe('Phone');
    expect(phone.className).not.toContain('ui-not-phone');
    const email = screen.getByRole('cell', { name: 'a@example.com' });
    expect(email.className).toContain('ui-not-phone');
    expect(screen.getByRole('columnheader', { name: 'Email' }).className).toContain('ui-not-phone');
    // The first cell is the card's title, so it needs no label.
    expect(screen.getByRole('rowheader', { name: 'Ananya Mehta' }).hasAttribute('data-label')).toBe(
      false,
    );
  });
});
