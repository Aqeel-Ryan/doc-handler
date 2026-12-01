/**
 * System notices to the account holder themselves: "confirm your email", "reset your password". These are not business messages to
 * customers and carry nothing from a shipment, so they do not go through the ApprovalGate (which guards what goes out in a company's
 * name). They are the only thing that can send without a person pressing Send, and apps/api/test/approval-gate.unit.test.ts keeps it
 * that way: this port is used only by the auth code. The SMTP adapter lives in @marsa/mail (system-mailer.ts).
 */
export interface SystemMailer {
  readonly id: string;
  send(m: { to: string; subject: string; text: string }): Promise<void>;
}

/** Tests: keeps what would have been sent. */
export class CapturingMailer implements SystemMailer {
  readonly id = 'capture';
  sent: Array<{ to: string; subject: string; text: string }> = [];
  async send(m: { to: string; subject: string; text: string }) { this.sent.push(m); }
  /** The first link in the newest message to this address. */
  lastLink(to: string): string | null {
    const m = [...this.sent].reverse().find((x) => x.to === to);
    return m?.text.match(/https?:\/\/\S+/)?.[0] ?? null;
  }
}

/** Development only (never chosen in production): prints the message to the API log so you can click the link. */
export class ConsoleMailer implements SystemMailer {
  readonly id = 'console';
  async send(m: { to: string; subject: string; text: string }) { console.log(`[system mail] to ${m.to}: ${m.subject}\n${m.text}`); }
}
