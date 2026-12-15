'use strict';
/*
 * Stremio Claude for LG, into bundle/lg/: the .ipk of PharmaJava/webos's newest "v*" release, checked against the SHA256SUMS
 * published beside it. The installers (src/lg.js and the Android app) put it on the TV right after FreeTV, so FreeTV always comes
 * with Stremio Claude; from then on FreeTV's Store keeps it up to date. stremio.json says which version and its SHA-256.
 * Without it the bundle is not built: an installer without Stremio Claude must never be published.
 *   node scripts/lg-stremio.js            (GITHUB_TOKEN, when set, is used for GitHub's API)
 */
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');

const OUT = path.join(__dirname, '..', 'bundle', 'lg');
const REPO = process.env.FREETV_STREMIO_REPO || 'PharmaJava/webos';
const ID = 'tv.stremioorigin.app';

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
  const rel = releases.find((r) => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name));
  if (!rel) throw new Error(REPO + ': no v* release');
  const prefix = 'https://github.com/' + REPO + '/releases/download/';
  const name = new RegExp('^' + ID.replace(/\./g, '\\.') + '_(\\d+\\.\\d+\\.\\d+)_arm\\.ipk$');
  const ipk = rel.assets.find((a) => name.test(a.name) && a.browser_download_url.startsWith(prefix));
  const sums = rel.assets.find((a) => a.name === 'SHA256SUMS' && a.browser_download_url.startsWith(prefix));
  if (!ipk || !sums) throw new Error(REPO + ' ' + rel.tag_name + ': no ' + ID + ' .ipk and SHA256SUMS');
  const want = (await get(sums.browser_download_url)).toString('utf8').split(/\r?\n/)
    .map((l) => l.trim().split(/\s+\*?/)).find((p) => p[1] === ipk.name);
  if (!want || !/^[0-9a-f]{64}$/.test(want[0])) throw new Error(REPO + ': no SHA-256 for ' + ipk.name);
  const data = await get(ipk.browser_download_url);
  const got = crypto.createHash('sha256').update(data).digest('hex');
  if (got !== want[0]) throw new Error(REPO + ': ' + ipk.name + ' does not match its SHA-256');
  const version = name.exec(ipk.name)[1];
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'StremioClaude.ipk'), data);
  fs.writeFileSync(path.join(OUT, 'stremio.json'), JSON.stringify({ id: ID, version, sha256: got, release: rel.tag_name }));
  console.log('lg: StremioClaude.ipk ← ' + REPO + ' ' + rel.tag_name + ' (' + Math.round(data.length / 1024) + ' KB, SHA-256 checked)');
})().catch((e) => {
  console.error('lg: Stremio Claude: ' + e.message);
  process.exit(1);
});
