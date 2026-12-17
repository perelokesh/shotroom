import {
  ACCENT_MIN_CONTRAST,
  HEX_COLOUR,
  LOGO_CONTENT_TYPES,
  LOGO_MAX_BYTES,
  contrastWithWhite,
  formatRatio,
  type StudioProfile,
} from '@shotroom/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SessionEndedError } from '../photos/api';
import { RequestError } from '../shares/api';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';
import { AccentRefusedError, fetchProfile, updateProfile, uploadLogo } from './api';
import { PoweredBy, StudioMark, accentStyle } from './StudioBrand';

/** The gallery's own button colour, shown in the preview when the studio has no accent. */
const DEFAULT_ACCENT = '#14171A';

interface Draft {
  displayName: string;
  tagline: string;
  accentColor: string;
  contactEmail: string;
  contactPhone: string;
  website: string;
}

const toDraft = (profile: StudioProfile): Draft => ({
  displayName: profile.displayName,
  tagline: profile.tagline ?? '',
  accentColor: profile.accentColor ?? '',
  contactEmail: profile.contactEmail ?? '',
  contactPhone: profile.contactPhone ?? '',
  website: profile.website ?? '',
});

/** What the accent field says while the owner types: nothing, a format hint, or the contrast. */
export function accentProblem(accent: string): string | null {
  if (!accent) return null;
  if (!HEX_COLOUR.test(accent)) return 'Write the colour as # and six digits, such as #1F4E79.';
  const ratio = contrastWithWhite(accent);
  if (ratio >= ACCENT_MIN_CONTRAST) return null;
  return `White text on this colour has a contrast of ${formatRatio(ratio).toFixed(2)}:1. Buttons need at least ${ACCENT_MIN_CONTRAST}:1: choose a darker colour.`;
}

/**
 * The studio's name, logo, colour and contact details, as its clients see them. Only the owner can
 * change them; the preview shows the admin header and a gallery card as they will look.
 */
export function SettingsPage({
  isOwner,
  onSessionEnded,
  onSaved,
}: {
  isOwner: boolean;
  onSessionEnded: () => void;
  /** Called after a change, so the admin header shows the new name and logo. */
  onSaved: () => void;
}) {
  const [profile, setProfile] = useState<StudioProfile | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accentError, setAccentError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function show(failure: unknown, fallback: string) {
    if (failure instanceof SessionEndedError) return onSessionEnded();
    if (failure instanceof RequestError && failure.status === 403) {
      return setError('Only the studio owner can change these settings.');
    }
    setError(failure instanceof Error ? failure.message : fallback);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetchProfile(controller.signal)
      .then((loaded) => {
        setProfile(loaded);
        setDraft(toDraft(loaded));
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) show(failure, 'The settings could not be loaded.');
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the new logo is being resized, ask again every two seconds.
  const processing = profile?.logoProcessing ?? false;
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => {
      fetchProfile()
        .then((loaded) => {
          if (loaded.logoProcessing) return;
          setProfile(loaded);
          onSaved();
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [processing, onSaved]);

  if (!draft || !profile) {
    return (
      <section className="crm" aria-labelledby="settings-heading">
        <h1 id="settings-heading">Studio settings</h1>
        {error ? (
          <p role="alert" className="crm-error">
            {error}
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </section>
    );
  }

  const set = (field: keyof Draft) => (event: { target: { value: string } }) => {
    setDraft({ ...draft, [field]: event.target.value });
    setSaved(false);
    if (field === 'accentColor') setAccentError(null);
  };
  const typedAccent = draft.accentColor.trim().toUpperCase();
  const liveAccentProblem = accentProblem(typedAccent);
  const suggested = profile.suggestedAccent;
  // What galleries will show: the typed colour, or else the logo's suggestion.
  const previewAccent = typedAccent ? (liveAccentProblem ? null : typedAccent) : suggested;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || liveAccentProblem) return;
    setBusy(true);
    setError(null);
    try {
      const next = await updateProfile({
        displayName: draft.displayName,
        tagline: draft.tagline,
        accentColor: typedAccent || null,
        contactEmail: draft.contactEmail,
        contactPhone: draft.contactPhone,
        website: draft.website,
      });
      setProfile(next);
      setDraft(toDraft(next));
      setSaved(true);
      onSaved();
    } catch (failure) {
      if (failure instanceof AccentRefusedError) setAccentError(failure.message);
      else show(failure, 'The settings could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function chooseLogo(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      return setError('Choose a PNG, JPEG or WebP picture for the logo.');
    }
    if (file.size > LOGO_MAX_BYTES) return setError('The logo can be at most 2 MB.');
    setBusy(true);
    try {
      setProfile(await uploadLogo(file));
    } catch (failure) {
      show(failure, 'The logo could not be uploaded.');
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function removeLogo() {
    setBusy(true);
    try {
      setProfile(await updateProfile({ removeLogo: true }));
      onSaved();
    } catch (failure) {
      show(failure, 'The logo could not be removed.');
    } finally {
      setBusy(false);
    }
  }

  const name = draft.displayName.trim() || profile.displayName;
  return (
    <section className="crm" aria-labelledby="settings-heading">
      <header className="crm-header">
        <div>
          <h1 id="settings-heading">Studio settings</h1>
          <p>
            How your studio appears to clients: on galleries at <code>/g/{profile.slug}</code>, in
            emails, and in this header.
          </p>
        </div>
      </header>

      {error && (
        <p role="alert" className="crm-error" style={{ marginBottom: 'var(--space-4)' }}>
          {error}
        </p>
      )}

      <div className="settings-layout">
        <form className="settings-form" onSubmit={(event) => void save(event)}>
          <fieldset disabled={!isOwner || busy}>
            {!isOwner && <p className="muted">Only the studio owner can change these settings.</p>}
            <div className="settings-logo">
              <StudioMark name={name} logoUrl={profile.logoUrl} size="lg" />
              <div className="settings-logo-actions">
                <input
                  ref={fileInput}
                  type="file"
                  accept={LOGO_CONTENT_TYPES.join(',')}
                  aria-label="Logo file"
                  className="visually-hidden"
                  onChange={(event) => void chooseLogo(event.target.files?.[0])}
                />
                <Button variant="ghost" onClick={() => fileInput.current?.click()}>
                  {profile.logoUrl ? 'Change logo' : 'Upload logo'}
                </Button>
                {profile.logoUrl && (
                  <Button variant="ghost" onClick={() => void removeLogo()}>
                    Remove logo
                  </Button>
                )}
                <p className="ui-field-hint">
                  {processing
                    ? 'Preparing your logo…'
                    : 'PNG, JPEG or WebP, up to 2 MB. Shown at most 512 pixels wide.'}
                </p>
              </div>
            </div>
            <FormField
              label="Studio name"
              value={draft.displayName}
              onChange={set('displayName')}
              minLength={2}
              maxLength={80}
              required
            />
            <FormField
              label="Tagline"
              value={draft.tagline}
              onChange={set('tagline')}
              maxLength={120}
              hint="One line under your name on galleries. Optional."
            />
            <div className="settings-accent">
              <FormField
                label="Accent colour"
                value={draft.accentColor}
                onChange={set('accentColor')}
                placeholder={suggested ?? '#1F4E79'}
                maxLength={7}
                error={accentError ?? liveAccentProblem}
                hint={
                  suggested
                    ? 'Used for buttons and links on your galleries. Leave empty to use the colour from your logo.'
                    : 'Used for buttons and links on your galleries. Leave empty for black.'
                }
              />
              <input
                type="color"
                aria-label="Pick the accent colour"
                value={(previewAccent ?? DEFAULT_ACCENT).toLowerCase()}
                onChange={(event) => set('accentColor')({ target: { value: event.target.value } })}
              />
            </div>
            {suggested && typedAccent !== suggested && (
              <p className="settings-suggested">
                <span
                  className="settings-swatch"
                  style={{ background: suggested }}
                  aria-hidden="true"
                />
                From your logo: {suggested}
                <button
                  type="button"
                  className="quiet"
                  onClick={() => set('accentColor')({ target: { value: suggested } })}
                >
                  Use this colour
                </button>
              </p>
            )}
            <FormField
              label="Contact email"
              type="email"
              value={draft.contactEmail}
              onChange={set('contactEmail')}
              hint="Client replies to gallery emails go here."
            />
            <FormField
              label="Phone"
              value={draft.contactPhone}
              onChange={set('contactPhone')}
              maxLength={40}
            />
            <FormField
              label="Website"
              type="url"
              value={draft.website}
              onChange={set('website')}
              placeholder="https://"
            />
            <div className="actions">
              <Button type="submit" disabled={Boolean(liveAccentProblem)}>
                {busy ? 'Saving…' : 'Save settings'}
              </Button>
              {saved && <span role="status">Saved.</span>}
            </div>
          </fieldset>
        </form>

        <aside className="settings-preview" aria-label="Preview">
          <p className="settings-preview-label">Header</p>
          <div className="settings-preview-header">
            <StudioMark name={name} logoUrl={profile.logoUrl} />
          </div>
          <p className="settings-preview-label">Gallery card</p>
          <div className="settings-preview-card gallery-page" style={accentStyle(previewAccent)}>
            <StudioMark name={name} logoUrl={profile.logoUrl} />
            {draft.tagline.trim() && <p className="gallery-tagline">{draft.tagline.trim()}</p>}
            <p className="settings-preview-title">Priya &amp; Arjun</p>
            <div className="settings-preview-photo" aria-hidden="true" />
            <div className="settings-preview-actions">
              <button type="button" tabIndex={-1}>
                Download
              </button>
              <a href="#preview" tabIndex={-1} onClick={(event) => event.preventDefault()}>
                See all photos
              </a>
            </div>
            <PoweredBy />
          </div>
          <p className="ui-field-hint">
            Accent {previewAccent ?? DEFAULT_ACCENT}
            {!typedAccent && suggested ? ' (from your logo)' : ''}
            {previewAccent
              ? ` · contrast ${formatRatio(contrastWithWhite(previewAccent)).toFixed(2)}:1`
              : ''}
          </p>
        </aside>
      </div>
    </section>
  );
}
