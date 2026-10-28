// pnpm mailtest:down — stop and remove the containers; mail and accounts are kept.
import { requireDocker, composeOrDie } from './lib.mjs';
requireDocker();
composeOrDie(['down']);
console.log('Mail test server stopped. Mail and accounts are kept (pnpm mailtest:reset wipes the mail).');
