export default function IosSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="ios-switch cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span className="ios-switch-thumb" />
    </button>
  );
}
