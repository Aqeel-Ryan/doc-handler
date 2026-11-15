/** The platform operator's area: not a company, so no company sidebar. */
export const metadata = { title: 'MARSA platform' };
export default function OperatorLayout({ children }: { children: React.ReactNode }) {
  return <div className="op-shell">{children}</div>;
}
