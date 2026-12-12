// Round 5.4 (the full access walk, web side): EVERY page of the web app is classified by who may open it, and the page's own source must carry that gate. A new page, or a changed gate, fails here.
// The gates are a courtesy (a screen that would be empty or refused never opens: the plain not-found page); the API refuses the same people on its own (apps/api/test/access-walk*.db.test.ts).
// Pages that read data call the API with the person's session: 401 -> sign-in, mfa_setup_required -> /account, 404 or 400 -> not-found (lib/api.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP = join(__dirname, '..', 'app');
const pages = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? pages(p) : n === 'page.tsx' ? [p] : [];
});
const rel = (p: string) => relative(APP, p).split('\\').join('/');

/** page -> [what the source must contain, who gets in (a words table for docs/records/ACCESS-WALK-5.4.md)] */
const GATES: Record<string, [RegExp, string]> = {
  // public (no session): the proxy lets /sign-in and /invite/ through; everything else needs the cookie (middleware.ts)
  '(auth)/sign-in/page.tsx': [/./, 'public'],
  '(auth)/invite/[token]/page.tsx': [/./, 'public (the token is the secret)'],
  // round 7.2 (decision 75): "Forgot password" for every role, and the page the emailed link opens
  '(auth)/forgot-password/page.tsx': [/ForgotPasswordForm/, 'public (the answer is the same for every address)'],
  '(auth)/reset-password/[token]/page.tsx': [/ResetPasswordForm/, 'public (the token is the secret)'],
  // round 7.1, the operator console: its own cookie and its own sign-in (middleware.ts); the layout reads GET /operator/me with operatorApi (401 -> /operator/sign-in), a company person's cookie opens none of it
  'operator/sign-in/page.tsx': [/OperatorSignIn/, 'public (the operator\'s password, then the code from the authenticator app)'],
  'operator/(console)/page.tsx': [/operatorApi<\{ companies: OperatorCompany\[\] \}>\('\/operator\/companies'\)/, 'the operator only (counts, dates, names)'],
  'operator/(console)/companies/new/page.tsx': [/AddCompanyForm/, 'the operator only (the layout\'s operator session)'],
  'operator/(console)/companies/sample/page.tsx': [/AddCompanyForm|AddSampleCompanyForm|Sample/, 'the operator only (the layout\'s operator session): adds a sample company (round 7.5)'],
  'operator/(console)/history/page.tsx': [/operatorApi<\{ actions: OperatorAction\[\] \}>\('\/operator\/actions/, 'the operator only'],
  'page.tsx': [/homeFor/, 'any signed-in role: redirects to its own home'],
  // every signed-in role, and what shows is the person's own
  '(app)/account/page.tsx': [/role === 'admin' \|\| \(me\.user\.role === 'owner' && !worksRfqs/, 'every role (own account); no staff-line block for the Admin and a plain Owner'],
  '(app)/alerts/page.tsx': [/api<AlertList>\('\/alerts'\)/, 'every role (own alerts only; the API filters)'],
  '(app)/design/page.tsx': [/Specimen/, 'every signed-in role: a static specimen page, no company data'],
  '(app)/settings/email-templates/page.tsx': [/role === 'owner' \? await apiMaybe/, 'every role sees the page; only the Owner gets the editor and the data (others: "Only the Owner changes the wording")'],
  '(app)/rfqs/[id]/page.tsx': [/api<RfqDetail>/, 'whoever the API lets read the RFQ (coordinator holder, their Manager read only; Owner, Admin, others: 404 -> not-found)'],
  '(app)/rfqs/page.tsx': [/guard\('sees'\)/, 'every role that sees RFQs: the RFQs page lists them in four tabs (decision 63 as the owner reworded it on 12 Dec 2026); the API\'s scope decides which'],
  '(app)/freight-partners/page.tsx': [/redirect\('\/partners'\)/, 'redirect to /partners (gated there)'],
  // by guard()
  '(app)/inbox/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/inbox/read/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/inbox/compose/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/partners/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/rate-sheets/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/exchange-rates/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/rfqs/new/page.tsx': [/guard\('works'\)/, 'coordinator, Owner also a coordinator'],
  '(app)/customers/page.tsx': [/guard\('ownerOrWorks'\)/, 'coordinator, Owner (any)'],
  '(app)/customers/[id]/page.tsx': [/guard\('ownerOrWorks'\)/, 'coordinator, Owner (any)'],
  '(app)/margin-rules/page.tsx': [/guard\('ownerOrWorks'\)/, 'coordinator, Owner (any)'],
  '(app)/destination-tariff/page.tsx': [/guard\('ownerOrWorks'\)/, 'coordinator, Owner (any)'],
  '(app)/archive/page.tsx': [/guard\('sees'\)/, 'coordinator, Owner also a coordinator, Manager'],
  '(app)/reports/page.tsx': [/guard\('owner'\)/, 'Owner (any)'],
  '(app)/approvals/page.tsx': [/guard\(\(u\) => u\.role === 'manager'\)/, 'Manager'],
  '(app)/audit/page.tsx': [/guard\(\(u\) => u\.role === 'owner' \|\| u\.role === 'admin'\)/, 'Owner, Admin'],
  // by notFound / redirect in the page itself
  '(app)/account/choices/page.tsx': [/!worksRfqs\(me\.user\) \|\| me\.settings\?\.aqeelEnabled !== false\) notFound\(\)/, 'coordinator, Owner also a coordinator (and only while Aqeel is off)'],
  '(app)/account/footer/page.tsx': [/!worksRfqs\(me\.user\)\) notFound\(\)/, 'coordinator, Owner also a coordinator'],
  '(app)/account/lcl-digest/page.tsx': [/!worksRfqs\(me\.user\)\) notFound\(\)/, 'coordinator, Owner also a coordinator'],
  '(app)/mailboxes/page.tsx': [/role !== 'admin' && !worksRfqs\(me\.user\)\) notFound\(\)/, 'Admin (list only), coordinator, Owner also a coordinator'],
  '(app)/policy/page.tsx': [/role !== 'owner'\) notFound\(\)/, 'Owner (any)'],
  '(app)/settings/protection/page.tsx': [/role !== 'owner'\) notFound\(\)/, 'Owner (any)'],
  '(app)/settings/learning/page.tsx': [/!owner && !worksRfqs\(me\.user\)\) notFound\(\)/, 'Owner (any), coordinator'],
  '(app)/settings/sanctions/page.tsx': [/role === 'manager'\) notFound\(\)/, 'coordinator, Owner, Admin (not the Manager)'],
  '(app)/settings/page.tsx': [/!worksRfqs\(me\.user\)\) redirect\(/, 'coordinator, Owner also a coordinator (others redirected home)'],
  '(app)/system/[section]/page.tsx': [/role !== 'admin' \|\| !SECTIONS\.includes/, 'Admin'],
  '(app)/setup/page.tsx': [/if \(!o\) redirect\(homeFor\(me\.user\)\)/, 'Admin, Owner (the API gives the set-up questions to those two only; anyone else is redirected home)'],
  '(app)/team/page.tsx': [/role !== 'admin'\) notFound\(\)/, 'Admin'],
};

describe('the web pages: every page has a classified gate, and its source carries it', () => {
  const found = pages(APP).map(rel).sort();
  it('every page file is classified, and no classified page is gone', () => {
    expect(found.filter((p) => !(p in GATES)), 'a page the walk has not classified').toEqual([]);
    expect(Object.keys(GATES).filter((p) => !found.includes(p)), 'classified but no longer a page').toEqual([]);
  });
  it('each page\'s source carries its gate', () => {
    const missing = found.filter((p) => !GATES[p]![0].test(readFileSync(join(APP, p), 'utf8')));
    expect(missing).toEqual([]);
  });
  it('the middleware sends a request without a session cookie to sign-in (pages) or 401 (the proxy), except the named public prefixes', () => {
    const src = readFileSync(join(__dirname, '..', 'middleware.ts'), 'utf8');
    expect(src).toMatch(/const PUBLIC = \['\/sign-in', '\/forgot-password', '\/reset-password\/', '\/invite\/', '\/api\/proxy\/auth\/', '\/api\/proxy\/invites\/', '\/api\/proxy\/health', '\/api\/csp-report', '\/_next\/', '\/icon\.svg', '\/favicon'\]/);
    expect(src).toMatch(/status: 401/);
  });
});
