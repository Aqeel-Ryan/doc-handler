/** A short confirmation shown on the next screen: /path?msg=Saved. Stateless; the page removes it after showing it. */
export function withMsg(path: string, text: string): string {
  const [base, hash = ''] = path.split('#');
  return `${base}${base!.includes('?') ? '&' : '?'}msg=${encodeURIComponent(text)}${hash ? `#${hash}` : ''}`;
}
