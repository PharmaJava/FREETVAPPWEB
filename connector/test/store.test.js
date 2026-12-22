'use strict';
/*
 * The Store inside the packages people are about to download (connector/bundle/launcher.ipk), before they are published.
 * It has been published twice unable to install a single app while every other test passed, because the pretend TV answers anything:
 *   - `timeout -t N`, gone from BusyBox 1.36 (newer webOS): the install command never ran,
 *   - older TVs do not trust GitHub's certificates: nothing was downloaded.
 * So here the packaged Store itself installs an app, its commands run by a real shell with a `timeout` and a `curl` like an old TV's
 * and a new one's.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const ipk = require('../src/ipk');
const lg = require('../src/lg');

const B = path.join(__dirname, '..', 'bundle');
const SERVICE = 'usr/palm/services/com.gathin.tvhome.store/';
let files;
async function service() {
  if (files) return files;
  const data = ipk.readAr(fs.readFileSync(path.join(B, 'launcher.ipk'))).find((m) => m.name === 'data.tar.gz');
  files = {};
  for (const e of await ipk.readTarGz(data.data)) {
    const name = e.header.name.replace(/^\.\//, '');
    if (name.startsWith(SERVICE)) files[name.slice(SERVICE.length).replace(/\/$/, '')] = e.data;
  }
  return files;
}

// `timeout` before BusyBox 1.36 (only `-t SECONDS`) and since (only `SECONDS`).
const TIMEOUT = {
  old: 'if [ "$1" = -t ]; then shift 2; exec "$@"; fi\necho "timeout: can\'t execute \'$1\'" >&2; exit 127\n',
  new: 'if [ "$1" = -t ]; then echo "timeout: invalid option -- \'t\'" >&2; exit 1; fi\nshift; exec "$@"\n',
};
const APP = { id: 'org.example.app', title: 'Example', manifest: { id: 'org.example.app', version: '1.0.0', rootRequired: false,
  ipkUrl: 'https://github.com/example/app/releases/download/v1/app.ipk', ipkHash: { sha256: crypto.createHash('sha256').update('PACKAGE').digest('hex') } } };
// curl on the TV: writes the package to -o. `trusts`: whether the TV's own certificates are enough.
const curl = (trusts) => 'ca=0; out=\nfor a in "$@"; do\n  [ "$p" = --cacert ] && [ -s "$a" ] && ca=1\n  [ "$p" = -o ] && out=$a\n  p=$a\ndone\n' +
  (trusts ? '' : '[ $ca = 1 ] || { echo "curl: (60) SSL certificate problem" >&2; exit 60; }\n') + 'printf PACKAGE > "$out"\n';
const LUNA = 'case "$*" in\n' +
  '  *dev/install*) echo \'{"details":{"state":"installed"}}\'; echo org.example.app > "$TV/installed" ;;\n' +
  '  *listApps*) echo "{\\"apps\\":[{\\"id\\":\\"$(cat "$TV/installed" 2>/dev/null)\\"}]}" ;;\n' +
  '  *) echo \'{"returnValue":true}\' ;;\nesac\n';

/** A folder that stands for the TV, with the package's own Store service in it, and a shell whose /media/developer is that folder. */
async function pretendTv(tools) {
  const tv = fs.mkdtempSync(path.join(os.tmpdir(), 'freetv-store-'));
  const bin = path.join(tv, 'bin');
  fs.mkdirSync(bin);
  for (const name of Object.keys(tools)) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + tools[name], { mode: 0o755 });
  const f = await service(), dir = path.join(tv, 'media/developer/apps', SERVICE);
  for (const name of Object.keys(f)) {
    if (!f[name].length) continue;
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), f[name]);
  }
  const sh = (command) => {
    const c = command.split('/media/developer').join(tv + '/media/developer').split('/usr/bin/luna-send-pub').join('luna-send-pub');
    const r = spawnSync('/bin/sh', ['-c', c], { env: { PATH: bin + ':/usr/bin:/bin', TV: tv }, encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return { dir, sh, remove: () => fs.rmSync(tv, { recursive: true, force: true }) };
}

/** Installs an app with the packaged Store itself: its code, its commands. Returns its job. */
async function installWithStore(tools) {
  const tv = await pretendTv(tools);
  try {
    const { Store } = require(path.join(tv.dir, 'store.js'));
    const store = new Store({ log: () => {} });
    store.connect = async () => ({ end() {} });
    store.catalogue = async () => [APP];
    store.exec = async (conn, command, onData) => { const r = tv.sh(command); if (onData) onData(r.out); return r; };
    await store.run(APP.id, '', {});
    return store.job;
  } finally { tv.remove(); }
}

const unix = { skip: process.platform === 'win32' && 'needs /bin/sh' };

test('the package carries the whole Store: service, curl.sh, certificates, SSH library, and no key', async () => {
  const f = await service();
  for (const name of ['service.js', 'store.js', 'services.json', 'package.json', 'curl.sh', 'cacert.pem', 'node_modules/ssh2/package.json']) {
    assert.ok(f[name] && f[name].length, name + ' is in the package');
  }
  assert.ok('state' in f, 'the folder for its key');
  assert.ok(!f['state/key.pem'], 'nobody\'s key goes in the package');
  assert.ok((f['cacert.pem'].toString().match(/BEGIN CERTIFICATE/g) || []).length >= 100, 'Mozilla\'s certificates');
});

for (const kind of ['old', 'new']) {
  for (const trusts of [true, false]) {
    test('the Store installs an app on a TV with ' + kind + ' BusyBox that ' + (trusts ? 'trusts' : 'does not trust') + ' GitHub\'s certificates', unix, async () => {
      const job = await installWithStore({ timeout: TIMEOUT[kind], curl: curl(trusts), 'luna-send-pub': LUNA });
      assert.strictEqual(job.phase, 'done', job.message);
    });
  }
}

test('a download that fails for real is not hidden, and the certificate check is never turned off', unix, async () => {
  const job = await installWithStore({ timeout: TIMEOUT.new, curl: 'echo "curl: (22) 404" >&2; exit 22\n', 'luna-send-pub': LUNA });
  assert.strictEqual(job.phase, 'failed');
  assert.match(job.message, /404/);
  const f = await service();
  assert.ok(!/\s(-k|--insecure)\s/.test(f['curl.sh'].toString() + f['store.js'].toString()));
});

test('the installer\'s own check of the Store runs on old and new TVs, and says what fails', unix, async () => {
  const check = async (kind, code) => {
    const tv = await pretendTv({ timeout: TIMEOUT[kind], curl: 'exit ' + code + '\n', 'luna-send-pub': 'echo \'{"returnValue":true,"provisioned":true,"ready":true}\'\n' });
    try { return lg.storeCheck(tv.sh(lg.STORE_CHECK).out); } finally { tv.remove(); }
  };
  for (const kind of ['old', 'new']) {
    assert.strictEqual((await check(kind, 0)).note, 'activada y comprobada', kind);
    const bad = await check(kind, 6);
    assert.strictEqual(bad.note, 'activada, con avisos', kind);
    assert.match(bad.say, /no pudo descargar de GitHub \(curl, código 6\)/);
  }
  assert.strictEqual(lg.storeCheck('').note, 'activada', 'a TV that says nothing is not called broken');
  assert.match(lg.storeCheck('FREETV_RUN=1\nFREETV_NET=0\n').say, /no ejecuta la orden/);
  assert.match(lg.storeCheck('FREETV_RUN=0\nFREETV_NET=0\n{"provisioned":true,"ready":false,"error":"x"}\n').say, /no está lista: x/);
});

test('FreeTV knows its version (without it, "FreeTV ?" and no updates)', () => {
  const info = JSON.parse(fs.readFileSync(path.join(B, 'bundle.json'), 'utf8'));
  assert.match(info.config.version || '', /^\d+\.\d+\.\d+$/);
  assert.strictEqual(info.config.version, info.launcher.version);
});
