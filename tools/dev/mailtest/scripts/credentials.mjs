// pnpm mailtest:credentials — prints the test passwords. Run it in your own terminal only.
import { readCredentials, CRED_FILE } from './lib.mjs';
const c = readCredentials();
console.log(`# From ${CRED_FILE}`);
for (const [u, p] of Object.entries(c)) console.log(`${u.padEnd(24)} ${p}`);
