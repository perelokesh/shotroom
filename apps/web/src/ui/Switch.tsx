/**
 * An on/off switch. A real button with role="switch", so Tab reaches it, Space and Enter flip it, and
 * screen readers hear "on" or "off" from aria-checked. `label` names what it turns on.
 */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="ui-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}
