#!/usr/bin/env node
'use strict';
// This profile belongs to the optional France Galop collector, not daily Chrome.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {execFileSync} = require('child_process');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const profile = path.join(root, 'data', 'auto_update', 'france-galop-browser');
const ready = path.join(profile, '.session-ready');
const cache = path.join(root, 'data', 'horses_cache', 'france-galop');
let phase = 'starting browser';

function proxy() {
  const configured = process.env.FRANCE_GALOP_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  if (configured) return {server:configured};
  if (process.platform === 'darwin') {
    try {
      const settings = execFileSync('scutil', ['--proxy'], {encoding:'utf8'});
      const host = settings.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1];
      const port = settings.match(/HTTPSPort\s*:\s*(\d+)/)?.[1];
      if (/HTTPSEnable\s*:\s*1/.test(settings) && host && port) {
        return {server:'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + port};
      }
    } catch (_) { /* Use ordinary browser network settings when no proxy is configured. */ }
  }
  return undefined;
}

function sourceUrl(value) {
  const url = new URL(value);
  if (url.origin !== 'https://www.france-galop.com' || url.search ||
      !/^\/en\/(?:horse\/[\w=-]+|racing\/detail\/\d{4}\/[POH]\/[\w=-]+)$/.test(url.pathname)) {
    throw new Error('Expected an observed France Galop horse or result URL');
  }
  return url.href;
}

async function main() {
  const login = process.argv.includes('--login');
  const refresh = process.argv.includes('--refresh');
  if (!login && !fs.existsSync(ready)) {
    console.log('France Galop member collection is not configured; public sources remain active');
    return;
  }
  const requests = login ? [] : JSON.parse(fs.readFileSync(0, 'utf8')).map(value => {
    if (typeof value === 'string') return {url:sourceUrl(value), key:sourceUrl(value)};
    if (typeof value.search !== 'string' || value.search.length < 3 || value.search.length > 128) {
      throw new Error('Expected an original horse name for France Galop search');
    }
    return {search:value.search, key:'search:' + value.search};
  });
  fs.mkdirSync(profile, {recursive:true});
  const context = await chromium.launchPersistentContext(profile, {
    headless:!login && !process.argv.includes('--visible'), proxy:proxy(),
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    if (login) {
      phase = 'waiting for account login';
      console.log('Complete the ordinary France Galop login in the opened browser. This script does not collect your password.');
      await page.goto('https://www.france-galop.com/en/account', {waitUntil:'domcontentloaded',timeout:60000});
      await page.waitForFunction(() => location.hostname === 'www.france-galop.com' &&
        location.pathname === '/en/account' && !!document.querySelector('a[href*="/user/logout"]'),
      null, {timeout:10 * 60 * 1000});
      fs.writeFileSync(ready, 'configured\n');
      console.log('France Galop member browser is ready');
      return;
    }
    fs.mkdirSync(cache, {recursive:true});
    for (const request of requests) {
      const url = request.url || 'https://www.france-galop.com/en';
      const file = path.join(cache, crypto.createHash('sha1').update(request.key).digest('hex').slice(0,16) + '.txt');
      if (!refresh && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 86400000) continue;
      phase = 'loading source page';
      const response = await page.goto(url, {waitUntil:'domcontentloaded',timeout:60000});
      if (!response || response.status() !== 200 || !/^https:\/\/www\.france-galop\.com\/en(?:\/|$)/.test(page.url())) {
        throw new Error('France Galop page unavailable or session expired');
      }
      if (/captcha|access denied|verify you are human/i.test(await page.locator('body').innerText())) {
        throw new Error('France Galop access check requires user attention');
      }
      if (request.search) {
        phase = 'searching registered horse names';
        await page.locator('input[name="keys1"]').fill(request.search);
        const results = page.locator('.search--results.display').first();
        await results.waitFor({timeout:30000});
        const html = await results.evaluate(node => node.innerHTML);
        const temporary = file + '.tmp';
        fs.writeFileSync(temporary, html); fs.renameSync(temporary, file);
        console.log('France Galop search cached');
        await page.waitForTimeout(1200);
        continue;
      }
      phase = 'waiting for result tables';
      await page.locator('table tbody tr').first().waitFor({timeout:30000});
      if (url.includes('/horse/')) {
        for (let index = 0; index < 100; index++) {
          const more = page.locator('#performances').getByRole('button', {name:'More',exact:true});
          if (!await more.isVisible()) break;
          const count = await page.locator('#performances table tbody tr:visible').count();
          phase = 'expanding career history';
          await more.click();
          await page.waitForFunction(previous => [...document.querySelectorAll('#performances table tbody tr')].filter(row =>
            row.getClientRects().length).length > previous || ![...document.querySelectorAll('#performances button')].some(button =>
            button.textContent.trim() === 'More' && button.getClientRects().length), count, {timeout:20000});
          if (index === 99) throw new Error('France Galop career pagination did not finish');
        }
      }
      const html = await page.evaluate(() => {
        const content = document.body.cloneNode(true);
        content.querySelectorAll('script,style,iframe,header,footer,nav,aside,form,input').forEach(node => node.remove());
        content.querySelectorAll('a[href*="/user/logout"]').forEach(node => node.remove());
        for (const node of content.querySelectorAll('*')) {
          for (const attr of [...node.attributes]) {
            if (!['class','id','href','src','alt','colspan','rowspan'].includes(attr.name)) node.removeAttribute(attr.name);
          }
        }
        return '<!doctype html><meta charset="utf-8">' + content.outerHTML;
      });
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, html); fs.renameSync(temporary, file);
      console.log('France Galop page cached');
      await page.waitForTimeout(1200);
    }
  } finally {
    await context.close();
  }
}
main().catch(error => {
  const reason = error.name === 'TimeoutError' ? 'timeout' : /has been closed/.test(error.message) ? 'browser closed' :
    /crash/i.test(error.message) ? 'page crashed' : /strict mode/i.test(error.message) ? 'ambiguous selector' :
    error.message.match(/ERR_[A-Z_]+/)?.[0] || 'source unavailable';
  console.error('France Galop collection stopped during ' + phase + ' (' +
    reason + '); cached pages remain available');
  process.exitCode = 1;
});
