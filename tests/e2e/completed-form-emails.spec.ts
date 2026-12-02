import { expect, test } from '@playwright/test';

test('old checkout deliveries lead to the check-in email for the same trip', async ({
  page,
  baseURL,
}) => {
  expect(new URL(baseURL!).hostname).toBe('localhost');
  const login = await page.request.post('/api/auth/login', {
    data: { email: 'admin@example.test', password: 'Local-test-password-123!' },
  });
  expect(login.ok()).toBeTruthy();
  const now = new Date().toISOString();
  const failed = {
    status: 'failed',
    createdAt: now,
    attempts: 1,
    deliveries: [
      { email: 'assistant@example.test', status: 'bounced', updatedAt: now, viaLink: false },
    ],
  };
  const trip = {
    id: 'aaaaaaaa',
    status: 'returned',
    flags: [],
    returnedAt: now,
    checkoutAt: now,
    projectedReturnAt: now,
    employeeSnapshot: { name: 'Test Driver' },
    vehicleSnapshot: { name: 'Pool van 27', plate: 'TEST-27' },
  };
  const archivedTrip = {
    ...trip,
    id: 'dddddddd',
    vehicleSnapshot: { name: 'Town car', plate: 'TEST-28' },
  };
  await page.route('**/api/trips', (route) =>
    route.fulfill({ json: { trips: [trip, archivedTrip] } }),
  );
  await page.route('**/api/trips/dddddddd', (route) =>
    route.fulfill({
      json: {
        trip: archivedTrip,
        photos: [],
        reviews: [],
        revisions: [],
        notifications: [
          { ...failed, id: 'old-review', tripId: archivedTrip.id, stage: 'return_review' },
        ],
      },
    }),
  );
  await page.route('**/api/admin/overview', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        notifications: [
          { ...failed, id: 'new-return', tripId: 'cccccccc', stage: 'return' },
          {
            ...failed,
            id: 'pending-return',
            tripId: 'aaaaaaaa',
            stage: 'return',
            status: 'awaiting_review',
            deliveries: [],
          },
          { ...failed, id: 'review', tripId: 'aaaaaaaa', stage: 'return_review' },
          { ...failed, id: 'old-checkout', tripId: 'aaaaaaaa', stage: 'checkout' },
          { ...failed, id: 'legacy-checkout', tripId: archivedTrip.id, stage: 'checkout' },
          { ...failed, id: 'active-checkout', tripId: 'bbbbbbbb', stage: 'checkout' },
        ],
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Administration/ }).click();
  await page.getByRole('tab', { name: 'Form emails' }).click();
  const old = page.getByRole('group', { name: 'Checkout · aaaaaaaa', exact: true });
  await expect(old.getByRole('button', { name: /retry|resend/i })).toHaveCount(0);
  await old.getByRole('button', { name: 'View check-in email' }).click();
  const target = page.getByRole('group', { name: 'Checkout + check-in · aaaaaaaa' });
  await expect(target.getByText('Checkout + check-in · aaaaaaaa')).toBeFocused();
  await expect(target).toContainText('Pool van 27 · Test Driver');
  await expect(target).toContainText('Awaiting Review');
  await expect(target.getByRole('button', { name: /retry|resend/i })).toHaveCount(0);
  const active = page.getByRole('group', { name: 'Checkout · bbbbbbbb', exact: true });
  await expect(active.getByRole('button', { name: 'Retry this recipient' })).toBeVisible();
  await expect(active.getByRole('button', { name: 'Retry notification' })).toBeVisible();
  await expect(active.getByRole('button', { name: 'View check-in email' })).toHaveCount(0);
  const legacy = page.getByRole('group', { name: 'Checkout · dddddddd', exact: true });
  await expect(legacy.getByRole('button', { name: /retry|resend/i })).toHaveCount(0);
  await legacy.getByRole('button', { name: 'Open completed trip forms' }).click();
  await expect(page.getByRole('heading', { name: 'Town car' })).toBeVisible();
  const forms = page.locator('.trip-detail-actions').getByRole('link');
  await expect(forms.first()).toHaveAccessibleName('Both forms & photos');
  await expect(forms.first()).toHaveAttribute('href', '/api/trips/dddddddd/report?stage=return');
  await expect(forms.nth(1)).toHaveAccessibleName('Original checkout PDF');
  await expect(page.getByText('Return review request', { exact: true })).toBeVisible();
});
