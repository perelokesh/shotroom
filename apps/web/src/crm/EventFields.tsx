// The parts of an event form that the event page and "Confirm deal" share: the day and place, who
// shoots it and as what, and the warning when someone would be on two events at once.
import {
  EVENT_MAX_DAYS,
  type CreateEventRequest,
  type EventClash,
  type Photographer,
} from '@shotroom/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../ui/Button';
import { ChipToggle } from '../ui/ChipToggle';
import { FormField } from '../ui/FormField';
import { PROFESSION_LABELS, formatEventDays } from './format';

export const EVENT_FIELD_ERRORS = {
  name: 'Enter a name for the event, up to 120 characters.',
  date: 'Pick a date, or leave it empty.',
  startTime: 'Enter a time such as 16:30, or leave it empty.',
  days: `Enter a number of days from 1 to ${EVENT_MAX_DAYS}.`,
  location: 'Use up to 200 characters for the place.',
  photographers: 'Choose up to 20 photographers, and keep each role under 60 characters.',
};
export type EventFieldErrors = Partial<Record<keyof typeof EVENT_FIELD_ERRORS, string>>;

/** What the studio types for an event, as text, before it is checked. */
export interface EventDraft {
  name: string;
  date: string;
  startTime: string;
  days: string;
  location: string;
  /** Who shoots it, and the role they have on this event ('' for none). */
  crew: ReadonlyMap<string, string>;
}

export const emptyEventDraft = (start: Partial<EventDraft> = {}): EventDraft => ({
  name: '',
  date: '',
  startTime: '',
  days: '1',
  location: '',
  crew: new Map(),
  ...start,
});

/** The draft as a request, with the crew in the order the team list shows them. */
export function eventRequest(draft: EventDraft, team: readonly Photographer[]): CreateEventRequest {
  return {
    name: draft.name,
    date: draft.date || null,
    startTime: draft.startTime,
    days: draft.days.trim() === '' ? Number.NaN : Number(draft.days),
    location: draft.location,
    photographers: team
      .filter((person) => draft.crew.has(person.id))
      .map((person) => ({ photographerId: person.id, role: draft.crew.get(person.id) ?? '' })),
  };
}

/** The role someone usually has, from what they do: a videographer shoots video. */
function usualRole(person: Photographer): string {
  const first = person.professions[0];
  return first ? PROFESSION_LABELS[first] : '';
}

/** Name, date, start time, days and place. */
export function EventFieldset({
  draft,
  onChange,
  errors,
  legend = 'When and where',
  nameAutoFocus,
}: {
  draft: EventDraft;
  onChange: (change: Partial<EventDraft>) => void;
  errors: EventFieldErrors;
  legend?: string;
  nameAutoFocus?: boolean;
}) {
  return (
    <fieldset className="crm-fieldset crm-grid-2">
      <legend>{legend}</legend>
      <FormField
        className="full"
        label="Event name"
        value={draft.name}
        onChange={(change) => onChange({ name: change.target.value })}
        error={errors.name}
        placeholder="Sangeet"
        required
        autoFocus={nameAutoFocus}
      />
      <FormField
        label="Date"
        type="date"
        value={draft.date}
        onChange={(change) => onChange({ date: change.target.value })}
        error={errors.date}
      />
      <FormField
        label="Start time"
        type="time"
        value={draft.startTime}
        onChange={(change) => onChange({ startTime: change.target.value })}
        error={errors.startTime}
      />
      <FormField
        label="Days"
        type="number"
        inputMode="numeric"
        min={1}
        max={EVENT_MAX_DAYS}
        value={draft.days}
        onChange={(change) => onChange({ days: change.target.value })}
        error={errors.days}
        hint="How many days in a row it runs, from the date."
      />
      <FormField
        label="Place"
        value={draft.location}
        onChange={(change) => onChange({ location: change.target.value })}
        error={errors.location}
        placeholder="Jaipur, Rajasthan"
        hint="Shown to your team with the event."
      />
    </fieldset>
  );
}

const ROLE_SUGGESTIONS = ['Lead photographer', 'Photographer', 'Second shooter', 'Videographer'];

/**
 * The team as chips to put people on the event, and for each one chosen, their role on this event.
 * `id` names the fieldset, so the double-booking warning can send focus back to it.
 */
export function CrewPicker({
  id,
  team,
  crew,
  onChange,
  error,
}: {
  id: string;
  team: readonly Photographer[];
  crew: ReadonlyMap<string, string>;
  onChange: (crew: ReadonlyMap<string, string>) => void;
  error?: string;
}) {
  const chosen = team.filter((person) => crew.has(person.id));

  function toggle(person: Photographer, on: boolean) {
    const next = new Map(crew);
    if (on) next.set(person.id, usualRole(person));
    else next.delete(person.id);
    onChange(next);
  }

  function setRole(personId: string, role: string) {
    const next = new Map(crew);
    next.set(personId, role);
    onChange(next);
  }

  return (
    <fieldset id={id} className="crm-fieldset" aria-describedby={`${id}-hint`} tabIndex={-1}>
      <legend>Photographers</legend>
      {team.length === 0 ? (
        <p className="crm-note">
          No one on the team yet. <Link to="/team">Add people on the Team page</Link>, then come
          back.
        </p>
      ) : (
        <div className="crm-chips">
          {team.map((person) => (
            <ChipToggle
              key={person.id}
              pressed={crew.has(person.id)}
              onChange={(on) => toggle(person, on)}
            >
              {person.name}
            </ChipToggle>
          ))}
        </div>
      )}
      <p id={`${id}-hint`} className="ui-field-hint">
        {chosen.length === 0
          ? 'No one chosen yet. Clients do not see the crew.'
          : `${chosen.length} chosen. Clients do not see the crew.`}
      </p>
      {chosen.length > 0 && (
        <div className="crm-roles">
          <datalist id={`${id}-roles`}>
            {ROLE_SUGGESTIONS.map((role) => (
              <option key={role} value={role} />
            ))}
          </datalist>
          {chosen.map((person) => (
            <FormField
              key={person.id}
              label={`${person.name}'s role`}
              value={crew.get(person.id) ?? ''}
              onChange={(change) => setRole(person.id, change.target.value)}
              list={`${id}-roles`}
              maxLength={60}
              placeholder="Second shooter"
            />
          ))}
        </div>
      )}
      {error && <p className="ui-field-error">{error}</p>}
    </fieldset>
  );
}

/**
 * Someone chosen is already on another event that day. "Add anyway" saves as it is; "Cancel" goes back
 * to the form to change the date or the team. Focus moves to the warning, so it is read at once.
 */
export function DoubleBookingWarning({
  clashes,
  busy,
  onAddAnyway,
  onCancel,
}: {
  clashes: readonly EventClash[];
  busy: boolean;
  onAddAnyway: () => void;
  onCancel: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      role="alertdialog"
      aria-labelledby="double-booking-title"
      aria-describedby="double-booking-list"
      className="crm-warning"
      tabIndex={-1}
      onKeyDown={(event) => {
        // Escape cancels here rather than closing the panel around the form.
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <p id="double-booking-title" className="crm-warning-title">
        Already booked that day
      </p>
      <ul id="double-booking-list">
        {clashes.map((clash) => (
          <li key={`${clash.photographer.id}-${clash.event.id}`}>
            {clash.photographer.name} is on {clash.event.name} ({clash.project.name}),{' '}
            {formatEventDays(clash.event.date, clash.event.days)}.
          </li>
        ))}
      </ul>
      <div className="crm-actions">
        <Button onClick={onAddAnyway} disabled={busy}>
          {busy ? 'Saving…' : 'Add anyway'}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Keeps a draft in state, with a partial update. */
export function useEventDraft(start: Partial<EventDraft> = {}) {
  const [draft, setDraft] = useState(() => emptyEventDraft(start));
  const change = (next: Partial<EventDraft>) => setDraft((current) => ({ ...current, ...next }));
  return [draft, change] as const;
}
