/** One small set of line icons, so nothing depends on the phone's emoji font. */
const PATHS = {
  live: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 4.2c2.4 5 2.4 10.6 0 15.6M15 4.2c-2.4 5-2.4 10.6 0 15.6" />
    </>
  ),
  scorecard: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2" />
      <path d="M3.5 9.5h17M9 9.5V20" />
    </>
  ),
  predict: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 12h.01" />
    </>
  ),
  chat: <path d="M4 5.5h16v11h-9L6.5 20v-3.5H4z" />,
  ask: (
    <>
      <path d="M9 9a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.2-1.6 2.5M12 17.5h.01" />
      <circle cx="12" cy="12" r="9" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 1.5h-15z" />
      <path d="M10 20.5h4" />
    </>
  ),
  bellOff: (
    <>
      <path d="M8 6.6A6 6 0 0 1 18 11v4M6 10.5v6L4.500 18H16M10 20.500h4M4 4l16 16" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M4.500 12.500l5 5L19.500 7" />,
  trophy: (
    <>
      <path d="M7.500 4h9v6a4.500 4.500 0 0 1-9 0zM12 14.500V18M8.500 20h7" />
      <path d="M7.500 6H4.500c0 3 1 4.500 3.300 4.800M16.500 6h3c0 3-1 4.500-3.300 4.800" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4.500M12 17.300h.01" />
    </>
  ),
  next: <path d="M5 12h14M13 6l6 6-6 6" />,
};

export function Icon({ name, size = 22 }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
