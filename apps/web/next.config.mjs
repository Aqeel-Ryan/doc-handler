/**
 * Security headers on every response (OWASP ASVS L2, docs/records/ASVS-L2-REVIEW.md): the page cannot be framed (clickjacking), the browser does not guess content types, the referrer
 * is not leaked across origins, powerful browser features are off, and HTTPS is pinned once a site has been opened over it. A full Content-Security-Policy (script sources with nonces)
 * is NOT set: Next.js inlines scripts, and a policy that allows them is no policy; it is listed as open in the review.
 */
const HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() { return [{ source: '/:path*', headers: HEADERS }]; },
};
