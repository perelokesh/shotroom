// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormField, SelectField } from './FormField';

afterEach(cleanup);

describe('FormField', () => {
  it('ties the label to the input', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FormField label="Full name" value="" onChange={onChange} />);
    const input = screen.getByLabelText('Full name');
    expect(input.tagName).toBe('INPUT');
    await user.click(screen.getByText('Full name'));
    expect(document.activeElement).toBe(input);
    await user.keyboard('P');
    expect(onChange).toHaveBeenCalled();
  });

  it('has no error text and is not marked invalid without an error', () => {
    render(<FormField label="Email" defaultValue="" />);
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
  });

  it('writes the error out as text and points the input at it', () => {
    render(<FormField label="Email" defaultValue="x" error="Enter an email address." />);
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const message = screen.getByText('Enter an email address.');
    expect(input.getAttribute('aria-describedby')).toBe(message.id);
    expect(screen.getByRole('textbox', { description: 'Enter an email address.' })).toBe(input);
  });

  it('describes the input with the hint and the error together', () => {
    render(
      <FormField label="Place" defaultValue="" hint="Shown to your team." error="Too long." />,
    );
    expect(
      screen.getByRole('textbox', { name: 'Place', description: 'Shown to your team. Too long.' }),
    ).toBeTruthy();
  });

  it('passes input attributes through', () => {
    render(<FormField label="Date" type="date" defaultValue="2027-02-14" required />);
    const input = screen.getByLabelText<HTMLInputElement>('Date');
    expect(input.type).toBe('date');
    expect(input.required).toBe(true);
    expect(input.value).toBe('2027-02-14');
  });

  it('gives each field its own id', () => {
    render(
      <>
        <FormField label="First" defaultValue="" />
        <FormField label="Second" defaultValue="" />
      </>,
    );
    expect(screen.getByLabelText('First').id).not.toBe(screen.getByLabelText('Second').id);
  });

  it('labels a select the same way', () => {
    render(
      <SelectField label="Send reminder" defaultValue="week" error="Pick one.">
        <option value="week">1 week before</option>
      </SelectField>,
    );
    const select = screen.getByRole('combobox', {
      name: 'Send reminder',
      description: 'Pick one.',
    });
    expect(select.tagName).toBe('SELECT');
  });
});
