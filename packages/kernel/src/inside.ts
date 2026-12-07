import type { Tx } from '@spot/db';

/** Public mailbox providers: an address at one of these says nothing about the company. */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set((
  'gmail.com googlemail.com outlook.com outlook.sa hotmail.com hotmail.co.uk hotmail.fr live.com live.co.uk msn.com yahoo.com yahoo.co.uk yahoo.co.in yahoo.fr ymail.com rocketmail.com ' +
  'icloud.com me.com mac.com aol.com proton.me protonmail.com pm.me gmx.com gmx.net gmx.de web.de mail.com email.com zoho.com zohomail.com yandex.com yandex.ru mail.ru bk.ru inbox.ru list.ru ' +
  'qq.com 163.com 126.com sina.com sohu.com foxmail.com naver.com daum.net hanmail.net rediffmail.com rediff.com sify.com ' +
  'tutanota.com tuta.io fastmail.com hushmail.com seznam.cz wp.pl o2.pl orange.fr free.fr laposte.net libero.it virgilio.it t-online.de freenet.de bluewin.ch ' +
  'etisalat.ae eim.ae emirates.net.ae qatar.net.qa ooredoo.qa batelco.com.bh omantel.om stc.com.sa'
).split(/\s+/));

export const emailDomain = (addr: string | null | undefined): string | null => {
  const d = addr?.toLowerCase().trim().split('@')[1];
  return d || null;
};

/** The address as it is meant: one plain address, no display name, no quotes, no angle brackets. Anything else is never "inside". */
const PLAIN = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/;

/**
 * The "is this address inside the company" test: a registered user's own address, or any address on a company domain listed in Settings.
 * A public webmail domain in the list is ignored: it never makes a stranger an insider (a user with a gmail address is inside by address only).
 */
export function makeInsideCheck(opts: { userEmails: string[]; companyDomains: string[] }): (address: string | null | undefined) => boolean {
  const users = new Set(opts.userEmails.map((e) => e.toLowerCase().trim()));
  const domains = new Set(opts.companyDomains.map((d) => d.toLowerCase().trim().replace(/^@/, '')).filter((d) => d && !FREE_MAIL_DOMAINS.has(d)));
  return (address) => {
    const a = address?.toLowerCase().trim();
    if (!a || !PLAIN.test(a)) return false;
    if (users.has(a)) return true;
    const d = emailDomain(a);
    return !!d && domains.has(d);
  };
}

/** The inside test of the company as stored: an ACTIVE registered user's own address, or an address on a company domain (a public webmail domain in the list is ignored). */
export async function loadInsideCheck(tx: Tx): Promise<(address: string | null | undefined) => boolean> {
  const users = (await tx.query(`SELECT email FROM app_user WHERE status = 'active'`)).rows.map((r) => r.email as string);
  const domains = (await tx.query(`SELECT domain FROM company_domain`)).rows.map((r) => r.domain as string);
  return makeInsideCheck({ userEmails: users, companyDomains: domains });
}

/** Said when a hand-over mail (decision 66) is addressed outside the company: at the draft, at an edit and at Send. `{address}` is filled by the screen from the error's params. */
export const HANDOVER_OUTSIDE = '{address} is not inside the company. A hand-over document goes only to a person of the company or an address on its own domains.';
