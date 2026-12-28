import {test,expect} from '@playwright/test';
import {onTheMenu} from './support/shop.js';

async function shop(page,n=1){
  await onTheMenu(page,'nothing');
  const tables=Array.from({length:n},(_,i)=>String(i+9));
  const counts={floor:0,bill:0,orders:0};
  await page.route('**/sales/getTablesWithActiveOrders',r=>{
    counts.floor++;
    return r.fulfill({json:{type:'success',data:{tables}}});
  });
  await page.route('**/captain/v1/bill?*',r=>{
    counts.bill++;
    return r.fulfill({json:{totalMinor:44000,currency:'INR',currencyDecimals:2,lines:[{quantity:2}]}});
  });
  await page.route('**/sales/getListKot?*',r=>{
    counts.orders++;
    return r.fulfill({json:{type:'success',data:{list:[{_id:'qa-9',table_number:'9',items:[{name:'Tea',quantity:2,price:220}]}]}}});
  });
  return counts;
}

test('busy floor reads quantities from verified bills without opening every ticket',async({page})=>{
  const counts=await shop(page,11);
  await page.goto('/kot-management.html');
  await expect(page.locator('.floor-card')).toHaveCount(11);
  await expect(page.locator('#tables-list')).toHaveAttribute('aria-busy','false');

  expect(counts.orders).toBe(0);
  expect(counts.bill).toBe(11);
  await expect(page.locator('.floor-card').first()).toContainText('2 items');
});

test('one transient failure on each read recovers without re-entering the order',async({page})=>{
  await shop(page);
  for(const path of ['getTablesWithActiveOrders','getListKot?*']){
    await page.route('**/sales/'+path,r=>r.fulfill({status:503,json:{}}),{times:1});
  }
  await page.goto('/kot-management.html');
  await expect(page.locator('.floor-card')).toHaveCount(1);
  await page.locator('.floor-card').click();
  await expect(page.locator('.kot-card')).toBeVisible();
  await expect(page.locator('#panel-title')).toContainText('9');
});

test('throttling stops the optional lookups and leaves the table usable',async({page})=>{
  const counts=await shop(page,11);
  let bills=0;
  await page.route('**/captain/v1/bill?*',r=>{bills++;return r.fulfill({status:429,body:'Too many requests'});});
  await page.goto('/kot-management.html');
  await expect(page.locator('#tables-list')).toHaveAttribute('aria-busy','false');
  await expect(page.locator('.floor-card')).toHaveCount(11);
  expect(bills).toBeLessThanOrEqual(2);
  expect(counts.orders).toBe(0);
  await page.locator('.floor-card').first().click();
  await expect(page.locator('.kot-card')).toBeVisible();
});

test('closing Table 9 cancels its delayed retry',async({page})=>{
  await shop(page);
  let hits=0;
  await page.route('**/sales/getListKot?*',r=>{hits++;return r.fulfill({status:503,json:{}});});
  await page.goto('/kot-management.html');
  await expect(page.locator('#tables-list')).toHaveAttribute('aria-busy','false');
  await page.locator('.floor-card').click();
  await expect.poll(()=>hits).toBe(1);
  await page.evaluate(()=>closeSlidingPanel());
  await page.waitForTimeout(1100);
  expect(hits).toBe(1);
  await expect(page.locator('#kot-sliding-panel')).not.toHaveClass(/open/);
});

test('an open Table 9 recovers when the connection returns after both attempts',async({page})=>{
  await shop(page);
  await page.route('**/sales/getListKot?*',r=>r.fulfill({status:502,json:{}}),{times:2});
  await page.goto('/kot-management.html');
  await expect(page.locator('#tables-list')).toHaveAttribute('aria-busy','false');
  await page.locator('.floor-card').click();
  await expect(page.locator('#sliding-panel-content')).toContainText('Failed to load orders');
  await expect(page.locator('.kot-card')).toBeVisible({timeout:16000});
  await expect(page.locator('#panel-title')).toContainText('9');
});

test('denied floor reads never retry as network failures',async({page})=>{
  await shop(page);
  let calls=0;
  await page.route('**/sales/getTablesWithActiveOrders',r=>{calls++;return r.fulfill({status:403,json:{}})});
  await page.goto('/kot-management.html');
  await expect(page.locator('#floor-connection-status')).toBeVisible();
  expect(calls).toBe(1);
  await expect(page.locator('#no-orders-message')).toBeHidden();
});
