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

/**
 * The Inbox shows an attachment (PDF, picture) in an iframe on its own page, loaded through this one route. So that route may be framed by this site only (SAMEORIGIN); everything else
 * stays unframeable. It keeps every other header. No object-src here: Chrome's PDF viewer is blocked by `object-src 'none'` on the PDF itself.
 */
const FRAMEABLE = '/api/proxy/inbox/mail/attachment';
const FRAMED_HEADERS = [
  ...HEADERS.filter((h) => h.key !== 'X-Frame-Options' && h.key !== 'Content-Security-Policy'),
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; form-action 'self'" },
];

import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
export default {
  // A small self-contained server for the web image (deploy/Dockerfile). The trace starts at the repo root so pnpm's linked packages are found.
  output: 'standalone',
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/((?!api/proxy/inbox/mail/attachment$).*)', headers: HEADERS },
      { source: FRAMEABLE, headers: FRAMED_HEADERS },
    ];
  },
};
