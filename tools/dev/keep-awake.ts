// A long test run must not be slept under. On a Mac on battery the machine idle-sleeps after a minute (pmset sleep 1); the clock keeps running while the process is frozen, so the test in
// flight wakes up having "taken" minutes and fails with "Test timed out in 60000ms" (found 30 Nov 2026: a 12-second file reported 225 seconds, the log showed "Entering Sleep state due to
// 'Idle Sleep'" in the middle of it). `caffeinate -i -w <pid>` holds the idle-sleep assertion for exactly as long as this process lives (a plain `caffeinate -t` ends after a fixed time
// and was the reason a longer run still slept). No other platform sleeps this way under a run, so it does nothing there. It is not a raised timeout: no limit is changed.
import { spawn } from 'node:child_process';

export function keepAwake(pid: number = process.pid): void {
  if (process.platform !== 'darwin') return;
  try {
    const c = spawn('caffeinate', ['-i', '-m', '-w', String(pid)], { stdio: 'ignore', detached: true });
    c.on('error', () => undefined);
    c.unref();
  } catch { /* no caffeinate: the run goes on, and may sleep */ }
}
