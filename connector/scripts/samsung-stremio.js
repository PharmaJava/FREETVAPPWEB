'use strict';
/*
 * Stremio Claude for Samsung, into bundle/samsung/: the .tpk of PharmaJava/webos's newest "samsung-v*" release, checked against
 * the SHA256SUMS published beside it. The installers (src/samsung.js and the Android app) sign it for the TV, as they sign FreeTV,
 * and put it on the TV right after FreeTV. stremio.json says which version and its SHA-256. Optional: without it the installers
 * put FreeTV on Samsung TVs as before (FreeTV's Store then says how to get it).
 *   node scripts/samsung-stremio.js       (GITHUB_TOKEN, when set, is used for GitHub's API)
 */
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');

const OUT = path.join(__dirname, '..', 'bundle', 'samsung');
const REPO = process.env.FREETV_STREMIO_REPO || 'PharmaJava/webos';
const ID = 'StrClaude1';

function get(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'FreeTV-build', Accept: url.includes('api.github.com') ? 'application/vnd.github+json' : '*/*' };
    if (process.env.GITHUB_TOKEN && url.startsWith('https://api.github.com/')) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    https.get(url, { headers, timeout: 120000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) { res.resume(); resolve(get(new URL(res.headers.location, url).toString(), redirects - 1)); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(chunks)) : reject(new Error(url + ': HTTP ' + res.statusCode))));
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')); });
  });
}

(async () => {
  const releases = JSON.parse((await get('https://api.github.com/repos/' + REPO + '/releases?per_page=30')).toString('utf8'));
  const rel = releases.find((r) => !r.draft && !r.prerelease && /^samsung-v\d+\.\d+\.\d+$/.test(r.tag_name));
  if (!rel) throw new Error(REPO + ': no samsung-v* release');
  const prefix = 'https://github.com/' + REPO + '/releases/download/';
  const name = /^stremio-claude-samsung-(\d+\.\d+\.\d+)\.tpk$/;
  const tpk = rel.assets.find((a) => name.test(a.name) && a.browser_download_url.startsWith(prefix));
  const sums = rel.assets.find((a) => a.name === 'SHA256SUMS' && a.browser_download_url.startsWith(prefix));
  if (!tpk || !sums) throw new Error(REPO + ' ' + rel.tag_name + ': no ' + ID + ' .tpk and SHA256SUMS');
  const want = (await get(sums.browser_download_url)).toString('utf8').split(/\r?\n/)
    .map((l) => l.trim().split(/\s+\*?/)).find((p) => p[1] === tpk.name);
  if (!want || !/^[0-9a-f]{64}$/.test(want[0])) throw new Error(REPO + ': no SHA-256 for ' + tpk.name);
  const data = await get(tpk.browser_download_url);
  const got = crypto.createHash('sha256').update(data).digest('hex');
  if (got !== want[0]) throw new Error(REPO + ': ' + tpk.name + ' does not match its SHA-256');
  const version = name.exec(tpk.name)[1];
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'StremioClaude.tpk'), data);
  fs.writeFileSync(path.join(OUT, 'stremio.json'), JSON.stringify({ id: ID, version, sha256: got, release: rel.tag_name }));
  console.log('samsung: StremioClaude.tpk ← ' + REPO + ' ' + rel.tag_name + ' (' + Math.round(data.length / 1024) + ' KB, SHA-256 checked)');
})().catch((e) => {
  console.error('samsung: Stremio Claude: ' + e.message);
  process.exit(1);
});
