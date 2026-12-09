/** Lightweight formatting and presentational primitives shared by all extension pages. */
import type { ComponentChildren } from 'preact';
import { t } from '../../shared/i18n';

/** Format an i18n message key with zero, one, or multiple string/number arguments. */
export function fmt(key: string, ...args: (string | number)[]): string {
  if (args.length === 0) return t(key);
  if (args.length === 1) return t(key, String(args[0]));
  return t(key, args.map(String));
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

/** A native `<select>` rendered from an option descriptor array. */
export function ChoiceSelect<T extends string>({
  value,
  options,
  onSelect,
  disabled,
  ariaLabel,
}: {
  value: T;
  options: readonly SelectOption<T>[];
  onSelect: (next: T) => void;
  disabled?: boolean | undefined;
  ariaLabel?: string | undefined;
}) {
  return (
    <select
      aria-label={ariaLabel}
      disabled={disabled}
      value={value}
      onChange={(ev) => onSelect(ev.currentTarget.value as T)}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

/** Standard `<button type="button">` with consistent props. */
export function PushButton({
  label,
  onPress,
  variant,
  disabled,
  busy,
  title,
  icon,
}: {
  label: string;
  onPress: () => void;
  variant?: string | undefined;
  disabled?: boolean | undefined;
  busy?: boolean | undefined;
  title?: string | undefined;
  icon?: ComponentChildren;
}) {
  const classes = [variant, busy ? 'is-loading' : ''].filter(Boolean).join(' ') || undefined;
  return (
    <button
      aria-busy={busy ? 'true' : undefined}
      class={classes}
      disabled={disabled}
      title={title}
      type="button"
      onClick={onPress}
    >
      {icon}
      {label}
    </button>
  );
}

/** Inline link-styled button (`button.link`). */
export function InlineAction({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean | undefined;
}) {
  return (
    <button class="link" disabled={disabled} type="button" onClick={onPress}>
      {label}
    </button>
  );
}

/** Monospace saved path span (`span.path`). */
export function PathBadge({ path }: { path: string }) {
  return <span class="path">{path}</span>;
}

/** Labeled field wrapper (`label.field`). */
export function FieldBox({
  caption,
  hint,
  extraClass,
  children,
}: {
  caption: string;
  hint?: string | undefined;
  extraClass?: string | undefined;
  children: ComponentChildren;
}) {
  return (
    <label class={extraClass ? `field ${extraClass}` : 'field'}>
      <span>{caption}</span>
      {children}
      {hint && <small class="hint">{hint}</small>}
    </label>
  );
}

/** External link opening safely in a new tab. */
export function ExternalLink({ href, text }: { href: string; text: string }) {
  return (
    <a href={href} rel="noreferrer" target="_blank">
      {text}
    </a>
  );
}
