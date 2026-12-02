import { expect, type Page } from '@playwright/test';

export async function login(page: Page, email = 'admin@example.test') {
  if (!(await page.getByRole('heading', { name: 'Welcome back' }).isVisible()))
    await page.goto('/');
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Use existing password', exact: true }).click();
  await page.getByLabel('Password', { exact: true }).fill('Local-test-password-123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Find your next vehicle.' })).toBeVisible();
}
export async function signOut(page: Page) {
  const button = page.getByRole('button', { name: 'Sign out', exact: true });
  if (await button.isVisible()) await button.click();
  else await page.getByRole('button', { name: 'Sign out of shared iPad', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
}
