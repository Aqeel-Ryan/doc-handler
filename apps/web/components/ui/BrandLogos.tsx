/** The two mail providers' marks for the connect buttons (simplified drawings, decorative: the button's own words name the provider). */
export function GmailLogo({ size = 22 }: { size?: number }) {
  return (
    <svg className="brand-logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden focusable="false">
      <path fill="#4caf50" d="M45 16.2l-5 2.75-5 4.75V40h7c1.66 0 3-1.34 3-3V16.2z" />
      <path fill="#1e88e5" d="M3 16.2l3.614 1.71L13 23.7V40H6c-1.66 0-3-1.34-3-3V16.2z" />
      <polygon fill="#e53935" points="35,11.2 24,19.45 13,11.2 12,17 13,23.7 24,31.95 35,23.7 36,17" />
      <path fill="#c62828" d="M3 12.298V16.2l10 7.5V11.2L9.876 8.859C9.132 8.301 8.228 8 7.298 8 4.924 8 3 9.924 3 12.298z" />
      <path fill="#fbc02d" d="M45 12.298V16.2l-10 7.5V11.2l3.124-2.341C38.868 8.301 39.772 8 40.702 8 43.076 8 45 9.924 45 12.298z" />
    </svg>
  );
}

export function OutlookLogo({ size = 22 }: { size?: number }) {
  return (
    <svg className="brand-logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden focusable="false">
      <rect x="18" y="9" width="26" height="30" rx="3.5" fill="#1b7fd6" />
      <path d="M18 14.5l13 9.2 13-9.2" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" opacity=".9" />
      <rect x="4" y="13" width="23" height="23" rx="3.5" fill="#0a58b8" />
      <circle cx="15.5" cy="24.5" r="5.6" fill="none" stroke="#fff" strokeWidth="3" />
    </svg>
  );
}
