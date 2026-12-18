import { test, expect } from '@playwright/test';

const base = 'http://192.168.1.200:5555/api';
test('staff can finish sign-in after the till rejects an old session token', async ({ page }) => {
  await page.addInitScript(base => {
    localStorage.setItem('posnic.setup-intro-seen', '1');
    localStorage.setItem('posnic.automatic-connections', '0');
    localStorage.setItem('posnic.server', JSON.stringify({ pinned: base, active: base, lan: base }));
  }, base);
  const attempts = [];
  await page.route('http://192.168.1.200:5555/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let body = { type: 'success', data: {} };
    if (path === '/api/runtime-info') body = { edition: 'community', mode: 'desktop', apiSchema: 1, version: '1.9.2' };
    if (path === '/api/users/kioskMobileLogin') {
      attempts.push(request.postDataJSON());
      if (request.headers()['x-xsrf-token'] !== 'fresh-fixture-token') {
        return route.fulfill({ status: 403, contentType: 'application/json',
          headers: { 'X-CSRF-TOKEN': 'fresh-fixture-token', 'Access-Control-Expose-Headers': 'X-CSRF-TOKEN' },
          body: JSON.stringify({ type: 'error', message: 'Your session security token is missing or expired. Refresh and try again.' }) });
      }
      body = { token: 'fixture-grant', shopKey: 'fixture-shop', user: { id: 'fixture-staff' }, branches: [
        { branch_id: 'branch-1', store_id: 'store-1', branch_name: 'Fixture restaurant' },
        { branch_id: 'branch-2', store_id: 'store-2', branch_name: 'Fixture second branch' },
      ] };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/index.html');
  await page.locator('#username').fill('fixture-staff');
  await page.locator('#password').fill('fixture-password');
  await page.locator('#login-btn').click();
  await expect(page.getByText('Select Branch')).toBeVisible();
  await expect(page.getByText('Fixture restaurant')).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(await page.evaluate(() => POSNIC.session.token)).toBe('fixture-grant');
});
