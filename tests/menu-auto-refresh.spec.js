import { test, expect } from '@playwright/test';
import { onTheMenu, item } from './support/shop.js';

const menu = (extra = []) => [{ category_name: 'Drinks', items: [item('milk', 'Butter milk', 40), ...extra] }];
const payload = extra => ({ type: 'success', data: { products: menu(extra), kiosk_images: {}, tableorders: [] } });

test('automatic menu refresh shows newly added Coke while searching and preserves the draft', async ({ page }) => {
  await onTheMenu(page, 'nothing', { menu: menu() });
  await page.evaluate(() => updateQuantity('milk', 1));
  const before = await page.evaluate(() => getCartData());
  await page.locator('#product-search-input').fill('Coke');
  await expect(page.locator('#product-list')).not.toContainText('Diet Coke');
  await page.route('**/items/accessQr', route => route.fulfill({ json: payload([item('coke', 'Diet Coke', 70)]) }));
  await page.evaluate(() => localStorage.removeItem('posnic.menu-sync'));
  // Exercise the same handler as the periodic timer, without sleeping for 20 seconds.
  await page.evaluate(() => refreshMenuInBackground());
  await expect(page.locator('#product-list')).toContainText('Diet Coke');
  await expect(page.locator('#product-search-input')).toHaveValue('Coke');
  await expect(page.locator('#product-search-input')).toBeFocused();
  expect(await page.evaluate(() => getCartData())).toEqual(before);
});

test('refresh failures retain the menu and online recovery adds the new item', async ({ page }) => {
  await onTheMenu(page, 'nothing', { menu: menu() });
  let fail = true;
  await page.route('**/items/accessQr', route => fail ? route.abort() : route.fulfill({ json: payload([item('coke', 'Diet Coke', 70)]) }));
  await page.evaluate(() => localStorage.removeItem('posnic.menu-sync'));
  await page.evaluate(() => refreshMenuInBackground().catch(() => {}));
  await expect(page.locator('#product-list')).toContainText('Butter milk');
  expect(await page.evaluate(() => CaptainMenuSync.last('store-1'))).toBeNull();
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('#product-list')).toContainText('Diet Coke');
});

test('an unchanged catalogue keeps the rendered menu in place', async ({ page }) => {
  await onTheMenu(page, 'nothing', { menu: menu() });
  await page.route('**/items/accessQr', route => route.fulfill({ json: payload([]) }));
  await page.evaluate(async () => {
    localStorage.removeItem('posnic.menu-sync');
    await refreshMenuInBackground();
    window.savedMenuNode = document.querySelector('#product-list').firstElementChild;
    localStorage.removeItem('posnic.menu-sync');
    await refreshMenuInBackground();
  });
  expect(await page.evaluate(() => document.querySelector('#product-list').firstElementChild === window.savedMenuNode)).toBe(true);
});
