'use strict';
// The whole LG install against a pretend TV (test/fake-tv.js), with the real FreeTV packages from bundle/
// (build them first: bash scripts/build-bundle.sh).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const fakeTv = require('./fake-tv');
const lg = require('../src/lg');
const ipk = require('../src/ipk');

const crypto = require('crypto');
const B = path.join(__dirname, '..', 'bundle');
// Stremio Claude's package: a small stand-in (the real one is bundle/lg/StremioClaude.ipk), with its SHA-256 as the bundle has it.
const STREMIO_IPK = Buffer.from('!<arch>\nStremio Claude 1.6.4 stand-in\n');
const bundle = {
  info: JSON.parse(fs.readFileSync(path.join(B, 'bundle.json'), 'utf8')),
  launcher: fs.readFileSync(path.join(B, 'launcher.ipk')),
  native: fs.readFileSync(path.join(B, 'nativehome.ipk')),
  stremio: { ipk: STREMIO_IPK, id: 'tv.stremioorigin.app', version: '1.6.4', sha256: crypto.createHash('sha256').update(STREMIO_IPK).digest('hex') },
};
const SETTINGS = { city: 'Sevilla', latitude: 37.3891, longitude: -5.9845, country: 'ES', hideServices: ['disney', 'nope'], store: true };
const KEY = '/media/developer/apps/usr/palm/services/com.gathin.tvhome.store/state/key.pem';

async function install(tvOpts, passphrase, settings, withBundle) {
  const tv = await fakeTv.start(tvOpts);
  const job = new lg.Job('127.0.0.1', settings);
  try { await lg.run(job, withBundle || bundle, passphrase === undefined ? tv.passphrase : passphrase, settings); } finally { await tv.stop(); }
  return { tv, job };
}

test('the Store is checked on the TV: a problem is said, and does not stop the install', async () => {
  const good = await install({}, undefined, SETTINGS);
  assert.strictEqual(good.job.step('store').note, 'activada y comprobada');
  const bad = await install({ storeCheck: 'FREETV_RUN=0\ncurl: (6) no host\nFREETV_NET=6\n' }, undefined, SETTINGS);
  assert.strictEqual(bad.job.state, 'done', JSON.stringify(bad.job.error));
  assert.strictEqual(bad.job.step('store').note, 'activada, con avisos');
  assert.ok(bad.job.log.some((l) => /no pudo descargar de GitHub/.test(l.text)));
  const mute = await install({ storeCheck: '' }, undefined, SETTINGS);
  assert.strictEqual(mute.job.step('store').note, 'activada');
});

test('a passphrase typed in small letters still unlocks the key', async () => {
  const { job } = await install({}, 'a1b2c3', SETTINGS);
  assert.strictEqual(job.state, 'done', JSON.stringify(job.error));
});

test('installs FreeTV, the Store and Stremio Claude with the settings and the TV apps, and configures the helper', async () => {
  const { tv, job } = await install({}, undefined, SETTINGS);
  assert.strictEqual(job.state, 'done', JSON.stringify(job.error));
  assert.deepStrictEqual(tv.installed.map((i) => i.name), ['com.local.nativehome.ipk', 'com.gathin.tvhome.ipk', 'tv.stremioorigin.app.ipk']);
  assert.ok(tv.installed[2].data.equals(STREMIO_IPK), 'Stremio Claude goes as the bundle has it');
  assert.ok(tv.installed[0].data.equals(bundle.native), 'the helper goes as it was built');
  const files = await ipk.appFiles(tv.installed[1].data, 'com.gathin.tvhome');
  const config = JSON.parse(files['config.js'].toString().match(/window\.CONFIG = (.*);/)[1]);
  assert.strictEqual(config.city, 'Sevilla');
  assert.ok(/^\d+\.\d+\.\d+$/.test(config.version), 'FreeTV knows its own version (without it the TV says "FreeTV ?")');
  assert.strictEqual(config.version, bundle.info.config.version || bundle.info.launcher.version);
  assert.strictEqual(config.latitude, '37.3891');
  assert.deepStrictEqual(config.hideServices, ['disney']);
  assert.strictEqual(config.tmdbRegion, 'ES');
  const apps = JSON.parse(files['apps.js'].toString().match(/window\.TV_APPS = ([\s\S]*);\n$/)[1]);
  assert.deepStrictEqual(apps.apps.map((a) => a.id), ['netflix', 'youtube.leanback.v4']);
  assert.strictEqual(apps.inputs[0].appId, 'com.webos.app.hdmi1');
  assert.strictEqual(files['icons/netflix.png'].toString(), 'PNG/netflix-big.png');
  assert.ok(files['home.js'].length > 1000, 'the rest of the app is still there');
  const state = '/media/developer/apps/usr/palm/applications/com.local.nativehome/state/';
  assert.deepStrictEqual(JSON.parse(tv.files[state + 'ssap-key.json']), { key: 'fake-client-key' });
  assert.deepStrictEqual(JSON.parse(tv.files[state + 'apps.json']), ['netflix', 'youtube.leanback.v4']);
  assert.ok(tv.eim);
  assert.deepStrictEqual(tv.launched, ['com.local.nativehome']);
  assert.ok(!Object.keys(tv.files).some((f) => f.startsWith('/media/developer/temp/')), 'temporary packages removed');
  assert.strictEqual(job.step('store').state, 'done');
  assert.strictEqual(job.step('stremio').state, 'done');
  assert.strictEqual(job.step('stremio').note, 'v1.6.4');
});

test('the Store always gets its key, even when the page says nothing about it (without it, it can never install)', async () => {
  const { tv, job } = await install({}, undefined, { city: 'Sevilla' });
  assert.strictEqual(job.state, 'done', JSON.stringify(job.error));
  const pem = tv.files[KEY].toString();
  assert.match(pem, /^-----BEGIN RSA PRIVATE KEY-----/);
  assert.doesNotMatch(pem, /ENCRYPTED/);
  assert.ok(!/\(/.test(job.step('store').title), 'no "not turned on" store step any more');
});

test('a FreeTV package without the Store service stops with a clear message (never a Store that cannot install)', async () => {
  const { job } = await install({ store: false }, undefined, SETTINGS);
  assert.strictEqual(job.state, 'failed');
  assert.strictEqual(job.error.code, 'store');
  assert.strictEqual(job.step('store').state, 'failed');
});

test('Stremio Claude already there and as new: left as it is', async () => {
  const apps = { 'tv.stremioorigin.app': { vendor: 'Stremio Claude', version: '1.7.0' } };
  const { tv, job } = await install({ apps }, undefined, SETTINGS);
  assert.strictEqual(job.state, 'done', JSON.stringify(job.error));
  assert.deepStrictEqual(tv.installed.map((i) => i.name), ['com.local.nativehome.ipk', 'com.gathin.tvhome.ipk']);
  assert.strictEqual(job.step('stremio').note, 'ya estaba');
});

test('an older Stremio Claude is updated, and the original Stremio Origin is replaced by Stremio Claude', async () => {
  for (const now of [{ vendor: 'Stremio Claude', version: '1.5.9' }, { vendor: 'Stremio Origin', version: '9.0.0' }]) {
    const { tv, job } = await install({ apps: { 'tv.stremioorigin.app': now } }, undefined, SETTINGS);
    assert.strictEqual(job.state, 'done', JSON.stringify(job.error));
    assert.strictEqual(tv.installed.pop().name, 'tv.stremioorigin.app.ipk', now.vendor);
  }
});

test('a damaged or missing Stremio Claude package stops with a clear message', async () => {
  const damaged = Object.assign({}, bundle, { stremio: Object.assign({}, bundle.stremio, { sha256: '0'.repeat(64) }) });
  let r = await install({}, undefined, SETTINGS, damaged);
  assert.strictEqual(r.job.error.code, 'stremio');
  r = await install({}, undefined, SETTINGS, Object.assign({}, bundle, { stremio: null }));
  assert.strictEqual(r.job.error.code, 'stremio');
});

test('versions compare as numbers', () => {
  assert.strictEqual(lg.compareVersions('1.6.4', '1.10.0'), -1);
  assert.strictEqual(lg.compareVersions('1.6.4', '1.6.4'), 0);
  assert.strictEqual(lg.compareVersions('2.0.0', '1.99.99'), 1);
});

test('a wrong passphrase stops before touching the TV', async () => {
  const { tv, job } = await install({}, 'ZZZZZZ', SETTINGS);
  assert.strictEqual(job.state, 'failed');
  assert.strictEqual(job.error.code, 'passphrase');
  assert.strictEqual(tv.commands.length, 0);
});

test('a rejected pairing prompt is explained', async () => {
  const { tv, job } = await install({ rejectPairing: true }, undefined, SETTINGS);
  assert.strictEqual(job.state, 'failed');
  assert.strictEqual(job.error.code, 'pairing');
  assert.strictEqual(tv.installed.length, 0);
});

test('no Key Server: a clear message', async () => {
  const job = new lg.Job('127.0.0.1', SETTINGS);
  await lg.run(job, bundle, 'A1B2C3', SETTINGS);
  assert.strictEqual(job.error.code, 'keyserver');
});

test('the rewritten package keeps owners and modes (python tarfile reads it like the TV would)', async () => {
  const out = await ipk.withAppFiles(bundle.launcher, 'com.gathin.tvhome', { 'config.js': 'x', 'icons/a.png': Buffer.from('a') });
  const file = path.join(require('os').tmpdir(), 'freetv-test.ipk');
  fs.writeFileSync(file, out);
  const listing = execFileSync('python3', ['-c', `
import io, sys, tarfile
b = open(sys.argv[1], 'rb').read()
i = 8
while i < len(b):
    h = b[i:i+60]; size = int(h[48:58]); name = h[:16].decode().strip().rstrip('/')
    if name == 'data.tar.gz':
        for e in tarfile.open(fileobj=io.BytesIO(b[i+60:i+60+size]), mode='r:gz'):
            print(e.name, oct(e.mode), e.uname, e.gname, e.type.decode() if isinstance(e.type, bytes) else e.type)
    i += 60 + size + (size & 1)
`, file]).toString();
  assert.match(listing, /com\.gathin\.tvhome\.store\/state 0o770 prisoner jailer/);
  assert.match(listing, /applications\/com\.gathin\.tvhome\/icons 0o777/);
  assert.match(listing, /applications\/com\.gathin\.tvhome\/icons\/a\.png 0o644/);
  assert.strictEqual(ipk.readAr(out).map((m) => m.name).join(','), 'debian-binary,control.tar.gz,data.tar.gz');
});

test('settings are checked one by one', () => {
  const c = lg.makeConfig(bundle.info.config, { latitude: 'x', longitude: 2, city: '<b>Hi</b>', country: 'es', tmdbKey: 'a b', language: 'zz' });
  assert.strictEqual(c.latitude, bundle.info.config.latitude);
  assert.strictEqual(c.city, 'bHi/b');
  assert.strictEqual(c.tmdbRegion, bundle.info.config.tmdbRegion);
  assert.strictEqual(c.tmdbKey, '');
  assert.strictEqual(c.language, 'auto');
});
