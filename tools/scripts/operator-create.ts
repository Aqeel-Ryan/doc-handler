// Creates a platform operator (the app owner's sign-in at /operator, outside every company).
//   pnpm operator:create you@example.com "Your Name"          (prints a generated password once)
//   OPERATOR_PASSWORD=... pnpm operator:create you@example.com "Your Name"
import { randomBytes } from 'node:crypto';
import { createOperator } from '@marsa/access';
import { createPool } from '@marsa/db';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const [email, name] = process.argv.slice(2);
if (!email) { console.error('usage: pnpm operator:create <email> "<name>"'); process.exit(1); }
const given = process.env.OPERATOR_PASSWORD;
const password = given ?? randomBytes(15).toString('base64url');
const db = createPool();
await createOperator(db, email, name ?? email, password);
console.log(`operator created: ${email}`);
if (!given) console.log(`password (shown once, change it by creating a new operator if lost): ${password}`);
console.log('sign in at /operator/sign-in');
await db.end();
