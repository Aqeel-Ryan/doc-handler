import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Security headers on every response: the page cannot be framed (clickjacking), the browser does not guess content types, the referrer is not leaked across origins, powerful browser
 * features are off, and HTTPS is pinned once a site has been opened over it. The page's own Content-Security-Policy (every source the same origin; scripts by nonce, enforced by default;
 * CSP_SCRIPT_ENFORCE=0 is the rollback) is set per request in middleware.ts (lib/csp.ts).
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
  // NEXT_DIST_DIR: a second build for a second stack at the same time (round 5.4); unset, the usual .next
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // A small self-contained server for the web image. The trace starts at the repo root so pnpm's linked packages are found.
  output: 'standalone',
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  // lib/tr.ts imports the one pure Arabic-count file from packages/kernel by a relative path (the web app may not import a server package).
  experimental: { externalDir: true },
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/(.*)', headers: HEADERS }];
  },
};
