#!/usr/bin/env node
'use strict';
// A separate browser profile keeps member collection reproducible across runs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {execFileSync} = require('child_process');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const profile = path.join(root, 'data', 'auto_update', 'netkeiba-browser');
const ready = path.join(profile, '.session-ready');
const cache = path.join(root, 'data', 'horses_cache', 'netkeiba');
const preview = /続きは無料会員|無料登録して一覧を見る|アカウントの登録が完了していません/;
const profileGate = /captcha|access denied|アクセスが集中|アクセスを制限|ログインが必要|ログインしてください|ログインして|login required|please (?:log|sign) in/i;

function networkProxy() {
  const configured = process.env.NETKEIBA_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  if (configured) return {server:configured};
  if (process.platform === 'darwin') {
    try {
      const settings = execFileSync('scutil', ['--proxy'], {encoding:'utf8'});
      const host = settings.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1];
      const port = settings.match(/HTTPSPort\s*:\s*(\d+)/)?.[1];
      if (/HTTPSEnable\s*:\s*1/.test(settings) && host && port) {
        return {server:'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + port};
      }
    } catch (_) { /* The browser can use its ordinary network settings. */ }
  }
  return undefined;
}

function sourceUrl(value) {
  const url = new URL(value);
  if (url.origin !== 'https://db.sp.netkeiba.com' ||
      !/^\/(?:horse\/(?:result\/)?[\da-z]+|race\/[\da-z]{12})\/$/i.test(url.pathname) || url.search) {
    throw new Error('Expected an observed netkeiba horse or result URL');
  }
  return url.href;
}

function homepageProfileAction(url, status, destination, body, attempt, healthyBasicProfile, visibleText = '') {
  const source = new URL(url), target = new URL(destination);
  const recognizedHome = !target.search || (target.search === '?pid=error' && visibleText.includes('ページが見つかりません'));
  if (source.origin !== 'https://db.sp.netkeiba.com' || source.search || source.hash ||
      !/^\/horse\/[\da-z]+\/$/i.test(source.pathname) || status !== 200 ||
      target.origin !== 'https://www.netkeiba.com' || target.pathname !== '/' || !recognizedHome || target.hash ||
      preview.test(body) || profileGate.test(body)) return '';
  if (attempt === 0) return 'retry';
  return attempt === 1 && healthyBasicProfile ? 'temporarily-unavailable' : '';
}

function homepagePidClass(destination) {
  const values = new URL(destination).searchParams.getAll('pid');
  if (!values.length) return 'absent';
  return values.length === 1 && ['error', 'index', 'login', 'logout'].includes(values[0]) ? values[0] : 'other';
}

async function main() {
  const login = process.argv.includes('--login');
  const checkSession = process.argv.includes('--check-session');
  const refresh = process.argv.includes('--refresh');
  if (!login && !fs.existsSync(ready)) {
    console.log('netkeiba member collection is not configured; public sources remain active');
    return;
  }
  const requests = login || checkSession ? [] : JSON.parse(fs.readFileSync(0, 'utf8')).map(sourceUrl);
  fs.mkdirSync(profile, {recursive:true});
  const context = await chromium.launchPersistentContext(profile, {
    headless:!login && !process.argv.includes('--visible'),
    proxy:networkProxy(),
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    if (checkSession) {
      await page.goto('https://user.sp.netkeiba.com/owner/prof.html', {waitUntil:'domcontentloaded',timeout:30000});
      const active = await page.waitForFunction(() =>
        location.hostname === 'user.sp.netkeiba.com' && location.pathname === '/owner/prof.html' &&
        !document.body.innerText.includes('アカウントの登録が完了していません') &&
        [...document.querySelectorAll('h1,h2')].some(h => /の活動履歴$/.test(h.innerText.trim())),
      null, {timeout:10000}).then(() => true, () => false);
      console.log(active ? 'netkeiba member session active' : 'netkeiba member session inactive');
      return;
    }
    if (login) {
      console.log('Complete the ordinary netkeiba login in the opened browser. No password is collected by this script.');
      await page.goto('https://user.sp.netkeiba.com/owner/prof.html', {waitUntil:'domcontentloaded'});
      await page.waitForFunction(() =>
        location.hostname === 'user.sp.netkeiba.com' && location.pathname === '/owner/prof.html' &&
        document.body &&
        !document.body.innerText.includes('アカウントの登録が完了していません') &&
        [...document.querySelectorAll('h1,h2')].some(h => /の活動履歴$/.test(h.innerText.trim())),
      null, {timeout:5 * 60 * 1000});
      fs.writeFileSync(ready, 'configured\n');
      console.log('netkeiba member browser is ready');
      return;
    }
    fs.mkdirSync(cache, {recursive:true});
    await page.route('**/*', route => route.abort());
    const userAgent = await page.evaluate(() => navigator.userAgent);
    let saved = 0, healthyBasicProfile = false, consecutiveHomepageFailures = 0;
    for (const url of requests) {
      const file = path.join(cache, crypto.createHash('sha1').update(url).digest('hex').slice(0,16) + '.txt');
      if (!refresh && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 86400000) continue;
      const basicProfile = /^\/horse\/[\da-z]+\/$/i.test(new URL(url).pathname);
      let response, temporarilyUnavailable = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await context.request.get(url, {timeout:30000, headers:{'User-Agent':userAgent}});
          const destination = new URL(response.url());
          if (basicProfile && response.status() === 200 &&
              destination.origin === 'https://www.netkeiba.com' && destination.pathname === '/' &&
              (!destination.search || destination.search === '?pid=error') && !destination.hash) {
            const homepage = await response.text();
            const visibleText = destination.search ? await page.evaluate(function visibleErrorText(raw) {
              const parsed = new DOMParser().parseFromString(raw, 'text/html');
              parsed.querySelectorAll('script,style,template').forEach(element => element.remove());
              return parsed.body?.textContent || '';
            }, homepage) : '';
            const action = homepageProfileAction(url, response.status(), response.url(), homepage, attempt, healthyBasicProfile, visibleText);
            if (action === 'retry') {
              await response.dispose();
              await page.waitForTimeout(1200);
              continue;
            }
            temporarilyUnavailable = action === 'temporarily-unavailable';
          }
          break;
        } catch (error) {
          if (attempt === 0) {
            await page.waitForTimeout(1200);
            continue;
          }
          const reason = /timeout|timed out/i.test(error.message) ? 'timeout' : 'transport error';
          throw new Error('netkeiba request failed: ' + url + ' (' + reason + ')');
        }
      }
      if (temporarilyUnavailable) {
        await response.dispose();
        console.log('netkeiba profile temporarily unavailable: ' + url);
        if (++consecutiveHomepageFailures >= 3) throw new Error('netkeiba temporary profile failures reached 3; collection stopped');
        continue;
      }
      if (response && response.status() === 404) {
        console.log('netkeiba source not published: ' + url);
        continue;
      }
      if (!response || response.status() !== 200) throw new Error('netkeiba source unavailable (HTTP ' + (response?.status() || 'missing') + '); collection stopped');
      const raw = await response.text();
      const document = await page.evaluate(raw => {
        const parsed = new DOMParser().parseFromString(raw, 'text/html');
        parsed.querySelectorAll('script,style,iframe').forEach(element => element.remove());
        const bodyText = parsed.body.textContent;
        const basicProfile = Boolean(parsed.querySelector('.ProfileHeader h1')?.textContent.trim() &&
          [...parsed.querySelectorAll('th')].some(label => label.textContent.trim() === '生年月日' && label.nextElementSibling?.textContent.trim()));
        parsed.querySelectorAll('header,footer,nav,aside,form,input').forEach(element => element.remove());
        for (const element of parsed.body.querySelectorAll('*')) {
          for (const attribute of [...element.attributes]) {
            if (!['class','href','colspan','rowspan'].includes(attribute.name)) element.removeAttribute(attribute.name);
          }
        }
        return {text:bodyText, basicProfile, html:'<!doctype html><meta charset="utf-8">' + parsed.body.outerHTML};
      }, raw);
      const incompleteRegistration = /アカウントの登録が完了していません/.test(document.text);
      // Public profile facts are complete even when the separate offspring list has a member preview.
      if (incompleteRegistration || (!basicProfile && preview.test(document.text)) || !response.url().startsWith('https://db.sp.netkeiba.com/')) {
        const destination = new URL(response.url());
        const reason = incompleteRegistration ? 'registration incomplete' : !basicProfile && preview.test(document.text) ? 'member preview' : 'source redirected to ' + destination.hostname;
        const redirectKeys = [...new Set(destination.searchParams.keys())].map(key => /^[A-Za-z_]{1,24}$/.test(key) ? key : 'other').slice(0,5).join(',') || 'none';
        const details = basicProfile && destination.origin === 'https://www.netkeiba.com' && destination.pathname === '/'
          ? ' [home query=' + Number(Boolean(destination.search)) + ', healthy=' + Number(healthyBasicProfile) + ', rawGate=' + Number(preview.test(raw) || profileGate.test(raw)) + ', textGate=' + Number(preview.test(document.text) || profileGate.test(document.text)) + ', keys=' + redirectKeys + ', pid=' + homepagePidClass(destination.href) + ']' : '';
        throw new Error('netkeiba member page unavailable: ' + url + '; ' + reason + details);
      }
      if (/captcha|access denied|アクセスが集中|アクセスを制限/i.test(document.text)) {
        throw new Error('netkeiba access check requires user attention; collection stopped');
      }
      if (basicProfile && response.url() === url && document.basicProfile) healthyBasicProfile = true;
      consecutiveHomepageFailures = 0;
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, document.html); fs.renameSync(temporary, file);
      await response.dispose();
      saved++;
      console.log('netkeiba cached ' + saved + '/' + requests.length);
      await page.waitForTimeout(1200);
    }
    console.log('netkeiba source pages saved ' + saved);
  } finally {
    await context.close();
  }
}
module.exports = {homepageProfileAction, homepagePidClass, main};
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
