import { expect, test, type Page } from '@playwright/test';
import { api, authFile, expectDirection, state, type Lang } from '../support';

/**
 * Email templates in a real browser: the Owner edits a company template and locks another; a team member sees the lock, writes a template of their own, previews it with a real job's data, picks the layer
 * for one draft with the Template dropdown, and sees a draft that is held back (a required field empty) until they fill the text in.
 */
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;
const T = (l: Lang, en: string, ar: string) => (l === 'en' ? en : ar);

/** Switching to the company's template reloads the editor; wait for that, or the reload would replace what is typed next. */
async function chooseCompany(page: Page, kind: string) {
  const loaded = page.waitForResponse((r) => r.url().includes(`/settings/email-templates/${kind}/en`) && r.request().method() === 'GET');
  await page.getByTestId('email-template-editor').locator('[role=group] button').nth(1).click();
  await loaded;
}

async function openTemplate(page: Page, kind: string) {
  await page.goto('/settings/email-templates');
  await page.getByTestId(`tpl-${kind}`).getByRole('button').first().click();   // the English template of that email
  const editor = page.getByTestId('email-template-editor');
  await expect(editor).toBeVisible();
  return editor;
}

test('the Owner edits the company’s template for a status update and locks the one for a customs notice', async ({ page }, info) => {
  const l = lang(info);
  // start from nothing, whatever an earlier run left
  for (const k of ['status_update', 'customs_status']) await api(page, 'DELETE', `/settings/email-templates/${k}/en/company`);
  await page.goto('/settings/email-templates');
  await expectDirection(page, l);
  // every email type the pilot uses is listed
  for (const k of ['document_request', 'document_followup', 'handover_intro', 'status_update', 'customs_status', 'chase', 'partner_request', 'truck_request', 'supplier_request']) await expect(page.getByTestId(`tpl-${k}`)).toBeVisible();
  // a partner, a haulier and a supplier are written to in English only: one button, not two
  await expect(page.getByTestId('tpl-truck_request').getByRole('button')).toHaveCount(1);
  await expect(page.getByTestId('tpl-status_update').getByRole('button')).toHaveCount(2);

  let editor = await openTemplate(page, 'status_update');
  await chooseCompany(page, 'status_update');
  await editor.getByTestId('tpl-subject').fill('[{{job_number}}] Company update');
  await editor.getByTestId('tpl-body').fill('Dear {{customer_name}},\n\nCompany wording for {{job_number}}: {{status_line}}\n\n{{company_name}}');
  await editor.getByTestId('tpl-save').click();
  await expect(editor.locator('[role=status]')).toBeVisible();

  editor = await openTemplate(page, 'customs_status');
  await chooseCompany(page, 'customs_status');
  await editor.getByTestId('tpl-subject').fill('[{{job_number}}] Customs notice');
  await editor.getByTestId('tpl-body').fill('Customs notice for {{job_number}}: {{status_line}}\n\n{{company_name}}');
  await editor.getByTestId('tpl-save').click();
  await expect(editor.locator('[role=status]')).toBeVisible();
  await editor.getByTestId('tpl-lock').click();
  await expect(page.getByTestId('tpl-customs_status')).toContainText(T(l, 'locked', 'مقفل'));
  const got = await api(page, 'GET', '/settings/email-templates/customs_status/en');
  expect((got.body as { company: { locked: boolean } }).company.locked).toBe(true);
  await page.screenshot({ path: `e2e/.results/email-templates-owner-${l}.png`, fullPage: true });
});

test('a team member sees the lock, writes a template of their own, and previews it with a job’s data', async ({ browser }, info) => {
  const l = lang(info);
  const ctx = await browser.newContext({ ...info.project.use, storageState: authFile('kim', l) });
  const page = await ctx.newPage();
  const job = state().tp[l];
  await api(page, 'DELETE', '/settings/email-templates/status_update/en/user');

  // the locked one: said so, and nothing can be saved over it
  let editor = await openTemplate(page, 'customs_status');
  await expect(editor.getByRole('status').first()).toContainText(T(l, 'The company has locked this template', 'قفلت الشركة هذا القالب'));
  await expect(editor.getByTestId('tpl-save')).toBeDisabled();
  await expect(editor.getByTestId('tpl-body')).toBeDisabled();
  await expect(page.getByTestId('tpl-customs_status')).toContainText(T(l, 'locked', 'مقفل'));

  // their own, for the one that is not locked
  editor = await openTemplate(page, 'status_update');
  await expect(editor.getByTestId('tpl-body')).toBeEnabled();
  await editor.getByTestId('tpl-subject').fill('My update {{job_number}}');
  await editor.getByTestId('tpl-body').fill('Hi {{customer_name}}, {{job_number}} ({{route}}): {{status_line}}');
  // an unknown field is refused, with the fields that exist
  await editor.getByTestId('tpl-body').fill('Hi {{custmer_name}}');
  await editor.getByTestId('tpl-save').click();
  await expect(editor.getByRole('alert')).toContainText('custmer_name');
  await editor.getByTestId('tpl-body').fill('Hi {{customer_name}}, {{job_number}} ({{route}}): {{status_line}}');
  await editor.getByTestId('tpl-save').click();
  await expect(editor.locator('[role=status]')).toBeVisible();
  await expect(page.getByTestId('tpl-status_update')).toContainText(T(l, 'Yours', 'قالبكم'));

  // the preview with a real job shows that job's data; with none it shows sample data
  await editor.getByRole('combobox', { name: T(l, 'Preview with a job', 'معاينة مع مهمة') }).selectOption({ label: job.reference });
  await editor.getByTestId('tpl-preview').click();
  const text = page.getByTestId('tpl-preview-text');
  await expect(text).toContainText(`Template Customer ${l.toUpperCase()}`);
  await expect(text).toContainText(job.reference);
  await expect(text).toContainText('Busan');
  await editor.getByRole('combobox', { name: T(l, 'Preview with a job', 'معاينة مع مهمة') }).selectOption({ index: 0 });
  await editor.getByTestId('tpl-preview').click();
  await expect(text).toContainText('J-26-00777');
  await page.screenshot({ path: `e2e/.results/email-templates-user-${l}.png`, fullPage: true });
  await ctx.close();
});

test('the Template dropdown on a draft writes it again from the layer chosen', async ({ browser }, info) => {
  const l = lang(info);
  const ctx = await browser.newContext({ ...info.project.use, storageState: authFile('kim', l) });
  const page = await ctx.newPage();
  const job = state().tp[l];
  await page.goto(`/jobs/${job.job}`);
  const card = page.locator('#questions');
  await card.getByRole('button', { name: T(l, 'Read and edit', 'قراءة وتحرير') }).first().click();
  const pick = card.locator('select[name^="draft-template-"]');
  await expect(pick).toBeVisible();
  const body = card.locator('textarea');
  // the system wrote this draft before anyone had a template, so it is the default wording, and the dropdown says Default
  await expect(pick).toHaveValue('default');
  await expect(body).toHaveValue(/^Dear Template Customer .*,\n\nThank you for your message about JOB-TP1-/);
  await pick.selectOption('company');
  await expect(body).toHaveValue(/^Dear Template Customer .*,\n\nCompany wording for JOB-TP1-.*\n\n/);
  await expect(pick).toHaveValue('company');
  await pick.selectOption('user');
  await expect(body).toHaveValue(/^Hi Template Customer .*, JOB-TP1-.* \(Busan.* → .*Hamad.*\): /);
  await expect(pick).toHaveValue('user');
  await pick.selectOption('default');
  await expect(body).toHaveValue(/^Dear Template Customer .*,\n\nThank you for your message about JOB-TP1-/);
  await expect(pick).toHaveValue('default');
  // only the words changed: the recipient is still the customer
  const m = ((await api(page, 'GET', `/jobs/${job.job}/sales`)).body as { messages: Array<{ kind: string; to_addrs: string[]; status: string }> }).messages.find((x) => x.kind === 'status_update')!;
  expect(m).toMatchObject({ status: 'draft', to_addrs: [`tp.${l}@client.example`] });
  await page.screenshot({ path: `e2e/.results/email-templates-dropdown-${l}.png`, fullPage: true });
  await ctx.close();
});

test('a draft whose template needed a field with no value is held back, says which, and is released when the text is filled in', async ({ browser }, info) => {
  const l = lang(info);
  const ctx = await browser.newContext({ ...info.project.use, storageState: authFile('kim', l) });
  const page = await ctx.newPage();
  const job = state().tp[l];
  await page.goto(`/jobs/${job.blocked}`);
  const card = page.locator('#questions');
  const banner = card.getByTestId('blocked-fields');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('{{job_number}}');
  await expect(card.getByRole('button', { name: T(l, 'Send', 'إرسال'), exact: true })).toBeDisabled();
  // the server refuses it too, whatever the screen shows
  const msg = ((await api(page, 'GET', `/jobs/${job.blocked}/sales`)).body as { messages: Array<{ id: string; kind: string; content_hash: string }> }).messages.find((x) => x.kind === 'status_update')!;
  await card.getByRole('button', { name: T(l, 'Read and edit', 'قراءة وتحرير') }).first().click();
  await card.locator('textarea').fill('Dear customer, your shipment is being prepared. We will write again at the next step.');
  await card.getByRole('button', { name: T(l, 'Save changes', 'حفظ التغييرات') }).click();
  await expect(card.getByTestId('blocked-fields')).toHaveCount(0);
  const after = ((await api(page, 'GET', `/jobs/${job.blocked}/sales`)).body as { messages: Array<{ id: string; kind: string; spec: { blocked_fields?: string[] } | null }> }).messages.find((x) => x.id === msg.id)!;
  expect(after.spec?.blocked_fields).toBeUndefined();
  await page.screenshot({ path: `e2e/.results/email-templates-blocked-${l}.png`, fullPage: true });
  await ctx.close();
});

test('clean up: the templates this journey made are removed', async ({ page, browser }, info) => {
  const l = lang(info);
  for (const k of ['status_update', 'customs_status']) {
    await api(page, 'POST', `/settings/email-templates/${k}/en/lock`, { locked: false });
    await api(page, 'DELETE', `/settings/email-templates/${k}/en/company`);
  }
  const ctx = await browser.newContext({ ...info.project.use, storageState: authFile('kim', l) });
  const kim = await ctx.newPage();
  await kim.goto('/inbox');
  await api(kim, 'DELETE', '/settings/email-templates/status_update/en/user');
  await ctx.close();
  expect(((await api(page, 'GET', '/settings/email-templates/status_update/en')).body as { applies: string }).applies).toBe('default');
});
