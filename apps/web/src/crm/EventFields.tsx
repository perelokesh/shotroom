// The parts of an event form that the event page and "Confirm deal" share: the days and place, who
// shoots it and as what, and the warning when someone would be on two events at once.
import {
  EVENT_MAX_DAYS,
  EVENT_ROLES,
  type CreateEventRequest,
  type EventClash,
  type EventRole,
  type Photographer,
} from '@shotroom/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../ui/Button';
import { ChipToggle } from '../ui/ChipToggle';
import { FormField, SelectField } from '../ui/FormField';
import { EVENT_ROLE_LABELS, formatEventDays } from './format';

export const EVENT_FIELD_ERRORS = {
  name: 'Enter a name for the event, up to 120 characters.',
  dateFrom: 'Pick the first day, or leave both days empty.',
  dateTo: `Pick a last day on or after the first, at most ${EVENT_MAX_DAYS} days in all.`,
  startTime: 'Enter a time such as 16:30, or leave it empty.',
  venue: 'Use up to 200 characters for the venue.',
  photographers: 'Choose up to 20 people, each once.',
};
export type EventFieldErrors = Partial<Record<keyof typeof EVENT_FIELD_ERRORS, string>>;

/** Who shoots an event, and their part on it ('' for none). */
export type Crew = ReadonlyMap<string, EventRole | ''>;

/** What the studio types for an event, as text, before it is checked. */
export interface EventDraft {
  name: string;
  dateFrom: string;
  /** Empty: the same day as dateFrom. */
  dateTo: string;
  startTime: string;
  venue: string;
  crew: Crew;
}

export const emptyEventDraft = (start: Partial<EventDraft> = {}): EventDraft => ({
  name: '',
  dateFrom: '',
  dateTo: '',
  startTime: '',
  venue: '',
  crew: new Map(),
  ...start,
});

/** The crew as a request, in the order the team list shows them. */
export function crewRequest(crew: Crew, team: readonly Photographer[]) {
  return team
    .filter((person) => crew.has(person.id))
    .map((person) => ({ photographerId: person.id, role: crew.get(person.id) || null }));
}

/** The draft as a request. */
export function eventRequest(draft: EventDraft, team: readonly Photographer[]): CreateEventRequest {
  return {
    name: draft.name,
    dateFrom: draft.dateFrom || null,
    dateTo: draft.dateFrom ? draft.dateTo || draft.dateFrom : null,
    startTime: draft.startTime,
    venue: draft.venue,
    photographers: crewRequest(draft.crew, team),
  };
}

/** Name, first and last day, start time and venue. */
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
        label="First day"
        type="date"
        value={draft.dateFrom}
        onChange={(change) => onChange({ dateFrom: change.target.value })}
        error={errors.dateFrom}
      />
      <FormField
        label="Last day"
        type="date"
        value={draft.dateTo}
        min={draft.dateFrom || undefined}
        onChange={(change) => onChange({ dateTo: change.target.value })}
        error={errors.dateTo}
        hint="Leave empty for a one-day event."
      />
      <FormField
        label="Start time"
        type="time"
        value={draft.startTime}
        onChange={(change) => onChange({ startTime: change.target.value })}
        error={errors.startTime}
      />
      <FormField
        label="Venue"
        value={draft.venue}
        onChange={(change) => onChange({ venue: change.target.value })}
        error={errors.venue}
        placeholder="Rambagh Palace, Jaipur"
        hint="Shown to your team with the event."
      />
    </fieldset>
  );
}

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
  crew: Crew;
  onChange: (crew: Crew) => void;
  error?: string;
}) {
  const chosen = team.filter((person) => crew.has(person.id));

  function toggle(person: Photographer, on: boolean) {
    const next = new Map(crew);
    // The first person chosen leads; the next ones second-shoot. Either can be changed.
    if (on) next.set(person.id, next.size === 0 ? 'LEAD' : 'SECOND_SHOOTER');
    else next.delete(person.id);
    onChange(next);
  }

  function setRole(personId: string, role: EventRole | '') {
    const next = new Map(crew);
    next.set(personId, role);
    onChange(next);
  }

  return (
    <fieldset id={id} className="crm-fieldset" aria-describedby={`${id}-hint`} tabIndex={-1}>
      <legend>Team</legend>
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
          {chosen.map((person) => (
            <SelectField
              key={person.id}
              label={`${person.name}'s role`}
              value={crew.get(person.id) ?? ''}
              onChange={(change) => setRole(person.id, change.target.value as EventRole | '')}
            >
              <option value="">No role</option>
              {EVENT_ROLES.map((role) => (
                <option key={role} value={role}>
                  {EVENT_ROLE_LABELS[role]}
                </option>
              ))}
            </SelectField>
          ))}
        </div>
      )}
      {error && <p className="ui-field-error">{error}</p>}
    </fieldset>
  );
}

/**
 * Someone chosen is already on another event those days. "Add anyway" saves as it is; "Cancel" goes back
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
        Already booked those days
      </p>
      <ul id="double-booking-list">
        {clashes.map((clash) => (
          <li key={`${clash.photographer.id}-${clash.event.id}`}>
            {clash.photographer.name} is on {clash.event.name} ({clash.project.name}),{' '}
            {formatEventDays(clash.event.dateFrom, clash.event.dateTo)}.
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
