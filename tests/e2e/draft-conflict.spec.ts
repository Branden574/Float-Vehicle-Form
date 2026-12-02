import { expect, test } from '@playwright/test';

test('a second tab can recover the newer saved inspection without overwriting it', async ({
  page,
  context,
  baseURL,
}, info) => {
  expect(new URL(baseURL!).hostname).toBe('localhost');
  const login = await page.request.post('/api/auth/login', {
    data: { email: 'admin@example.test', password: 'Local-test-password-123!' },
  });
  expect(login.ok()).toBeTruthy();
  const { csrfToken } = await login.json();
  const headers = { 'X-CSRF-Token': csrfToken, Origin: baseURL! };
  const name = 'Draft recovery ' + info.project.name;
  const create = await page.request.post('/api/admin/vehicles', {
    headers,
    data: {
      name,
      make: 'Ford',
      model: 'Transit',
      year: 2025,
      plate: 'DRAFT-' + info.project.name.slice(-5),
      vinLast4: '3950',
      currentMileage: 50,
      site: 'QA',
      status: 'available',
    },
  });
  expect(create.status()).toBe(201);
  const { vehicle } = await create.json();
  const other = await context.newPage();
  const dueField = 'Projected return date and time';
  try {
    await page.goto('/');
    await page.getByLabel('Search vehicles', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Check out', exact: true }).click();
    await page.getByLabel(dueField).fill('2030-01-01T11:00');
    await expect(page.locator('.draft-status')).toContainText('Draft saved on this device');

    await other.goto('/');
    await other.getByLabel('Search vehicles', { exact: true }).fill(name);
    await other.getByRole('button', { name: 'Resume checkout' }).click();
    await other.getByRole('button', { name: 'Resume inspection' }).click();
    await expect(other.getByLabel(dueField)).toHaveValue('2030-01-01T11:00');

    await page.getByLabel(dueField).fill('2030-01-01T12:00');
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.getByRole('button', { name: 'Resume checkout' })).toBeVisible();
    await other.getByLabel(dueField).fill('2030-01-01T13:00');
    const reopen = other.getByRole('button', { name: 'Reopen saved inspection' });
    await expect(reopen).toBeVisible();
    other.once('dialog', (dialog) => dialog.dismiss());
    await reopen.click();
    await expect(other.getByLabel(dueField)).toHaveValue('2030-01-01T13:00');

    other.once('dialog', (dialog) => dialog.accept());
    await reopen.click();
    await other.getByRole('button', { name: 'Resume inspection' }).click();
    await expect(other.getByLabel(dueField)).toHaveValue('2030-01-01T12:00');
  } finally {
    await other.close();
    await page.request.patch('/api/admin/vehicles/' + vehicle.id, {
      headers,
      data: { archived: true, reason: 'Archive isolated draft recovery test vehicle' },
    });
  }
});
