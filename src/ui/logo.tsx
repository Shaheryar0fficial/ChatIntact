/**
 * The ChatIntact logo: a C shaped like a speech bubble, with a mint dot inside.
 * Decorative wherever it is used: the name is always written next to it.
 */

/** The app icon: white C on a dark tile. For page headers. */
export function Logo({ class: className }: { class?: string }) {
  return (
    <svg class={className} viewBox="0 0 96 96" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ci-tile" x1="0" y1="0" x2="0" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#262A33" />
          <stop offset="1" stop-color="#101217" />
        </linearGradient>
      </defs>
      <rect width="96" height="96" rx="22" fill="url(#ci-tile)" />
      <path
        d="M67.5 31A26 26 0 1 0 67.5 65"
        fill="none"
        stroke="#FFFFFF"
        stroke-width="13"
        stroke-linecap="round"
      />
      <path
        d="M34 76L16.5 80.5L19.5 62Z"
        fill="#FFFFFF"
        stroke="#FFFFFF"
        stroke-width="2.5"
        stroke-linejoin="round"
      />
      <circle cx="58" cy="48" r="8.5" fill="#45E0A8" />
    </svg>
  );
}

/** The C alone, in the text colour, for small places (menu, panel). */
export function Mark({ class: className }: { class?: string }) {
  return (
    <svg class={className} viewBox="10 10 76 76" aria-hidden="true" focusable="false">
      <path
        d="M67.5 31A26 26 0 1 0 67.5 65"
        fill="none"
        stroke="currentColor"
        stroke-width="13"
        stroke-linecap="round"
      />
      <path
        d="M34 76L16.5 80.5L19.5 62Z"
        fill="currentColor"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linejoin="round"
      />
      <circle cx="58" cy="48" r="8.5" fill="#45E0A8" />
    </svg>
  );
}
