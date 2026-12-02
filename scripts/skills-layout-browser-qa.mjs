import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

// Run against a locally started Worker; no real models or user data are used.
const origin=new URL(process.argv[2]||'http://127.0.0.1:8890').origin;
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  for(const viewport of [{width:1440,height:900},{width:390,height:844}]) {
    const page=await browser.newPage({viewport}), errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin);
    await page.locator('[data-action=composer-tools]').click();
    await page.getByText('科研 Skills',{exact:true}).click();
    await page.locator('.figure-skill-card').first().waitFor();
    let card=page.locator('.figure-skill-card').first();
    await card.locator('summary').click();
    assert.ok(await card.locator('.skill-source-links a').count()>=2);
    await card.locator('[data-action=toggle-figure-skill]').click();
    card=page.locator('.figure-skill-card').first();
    assert.equal(await card.locator('[data-action=toggle-figure-skill]').getAttribute('aria-pressed'),'true');
    await page.locator('#figure-skill-search').fill('Nature');
    assert.ok(await page.locator('.figure-skill-card').count()>0);
    assert.equal(await page.locator('.skills-modal').evaluate(el=>el.scrollWidth>el.clientWidth),false);
    assert.deepEqual(errors,[]);
    console.log('PASS',viewport.width);
    await page.close();
  }
} finally { await browser.close(); }
