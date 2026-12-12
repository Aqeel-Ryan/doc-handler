// Makes the operator account (MARSA's owner only; decision 73), or resets it. Run by the owner on the server, with the operator's own database connection (OPERATOR_DATABASE_URL).
//   pnpm operator:create -- --email owner@marsa.example            (the password is asked for, hidden; or give OPERATOR_PASSWORD in the environment)
//   pnpm operator:create -- --email owner@marsa.example --reset     (a lost password or authenticator: new password, the second step is set up again at the next sign-in, every session ends)
// The password is never printed, never logged and never taken from the command line (a command line is kept in shell history).
import readline from 'node:readline';
import { createOperatorPool, upsertOperator } from '@spot/access';
import { loadEnv } from '@spot/db/env';

loadEnv();
const args = process.argv.slice(2).filter((a) => a !== '--');
const get = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const email = get('--email');
if (!email) { console.error("usage: pnpm operator:create -- --email <address> [--reset]   (password: asked for, or OPERATOR_PASSWORD in the environment)"); process.exit(2); }

/** Asks for the password with the typing hidden. */
function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void };
    let muted = false;
    const original = out._writeToOutput.bind(rl);
    out._writeToOutput = (s: string) => { if (!muted) original(s); else if (s.includes('\n')) original('\n'); };
    rl.question(question, (a) => { rl.close(); resolve(a); });
    muted = true;
  });
}

const password = process.env.OPERATOR_PASSWORD ?? (process.stdin.isTTY ? await ask('Operator password (10 or more characters; typing is hidden): ') : '');
if (!password) { console.error('No password given: set OPERATOR_PASSWORD or run this in a terminal.'); process.exit(2); }
const db = createOperatorPool();
try {
  const r = await upsertOperator(db, email, password, { reset: args.includes('--reset') });
  console.log(r.created ? `Operator ${email} created.` : `Operator ${email} reset: new password, the second step is set up again at the next sign-in, every session ended.`);
  console.log('Sign in at /operator/sign-in. Two-step sign-in is set up on the first sign-in: have an authenticator app ready.');
} catch (e) {
  console.error(`Not done: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
