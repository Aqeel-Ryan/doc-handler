// The commands of the GUI driver (tools/dev/gui-driver.ts) that the guide tester may run. No side effects: the hook's rules (agent-guard-lib.mjs) and the driver are compared against this list by a unit test.
export const TESTER_COMMANDS = ['open', 'look', 'click', 'type', 'choose', 'press', 'upload', 'clicks', 'reset-clicks', 'shot', 'as', 'world'] as const;
export const TESTER_WORLD = ['mail-in', 'partner-reply', 'customer-reply', 'colleague-answer', 'whatsapp-in', 'whatsapp-phone', 'whatsapp-tap', 'files'] as const;
