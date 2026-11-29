'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StallWatch } = require('../server/stall');
const { unpack, unpackedName } = require('../server/unpack');
const catalog = require('../server/catalog');

test('stall: reported after a quiet quarter of an hour, never while the disk or the CPU works', () => {
  const MB = 1048576;
  const s = new StallWatch();
  for (let m = 0; m < 30; m++) assert.strictEqual(s.add({ t: m * 60000, bytes: m * 50 * MB, cores: 0.1 }), 0, `writing, minute ${m}`);
  const got = [];
  for (let m = 30; m < 50; m++) got.push(s.add({ t: m * 60000, bytes: 29 * 50 * MB, cores: 0.08 }));
  assert.deepStrictEqual([got[13], got[14], got[19]], [0, 15, 20]);
  assert.strictEqual(s.add({ t: 50 * 60000, bytes: 29 * 50 * MB + 100 * MB, cores: 0.1 }), 0, 'busy again');
  const hot = new StallWatch();
  for (let m = 0; m < 30; m++) assert.strictEqual(hot.add({ t: m * 60000, bytes: 0, cores: 1.2 }), 0, 'computing');
  const again = new StallWatch();
  for (let m = 0; m < 14; m++) again.add({ t: m * 60000, bytes: 900, cores: 0 });
  assert.strictEqual(again.add({ t: 20 * 60000, bytes: 0, cores: 0 }), 0, 'counters start again after a restart of QEMU');
});

test('unpack: names, a tar through the system tool, single files through WSL, nothing half left behind', async () => {
  assert.deepStrictEqual(['a.qcow2.xz', 'b.iso.bz2', 'c-amd64.tar.xz'].map(unpackedName), ['a.qcow2', 'b.iso', 'c-amd64.raw']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwvms-unpack-'));
  const dest = path.join(dir, 'out.raw');
  await unpack('tar', 'x.tar.xz', dest, { platform: 'linux', run: async (c, a) => { fs.writeFileSync(path.join(a[3], 'disk.raw'), 'disk'); fs.writeFileSync(path.join(a[3], 'note'), 'n'); return { code: 0 }; } });
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'disk');
  let script = '';
  await assert.rejects(unpack('bz2', ['C:', 'x', 'a.iso.bz2'].join(String.fromCharCode(92)), path.join(dir, 'a.iso'), { platform: 'win32', wsl: { exec: async (a) => { script = a[2]; fs.writeFileSync(path.join(dir, 'a.iso.part'), 'half'); return { code: 1, stderr: 'bad data' }; } } }).catch((e) => { throw e; }), /bad data|cannot be used from WSL/);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f !== 'a.iso.part'), ['out.raw']);
  await assert.rejects(unpack('xz', 'a.xz', dest, { platform: 'win32', wsl: null }), /needs WSL/);
});

test('catalog: packed downloads – OPNsense and Home Assistant take the newest release that has the file', async () => {
  const sha = 'c'.repeat(64);
  const web = async (u) => {
    if (u === 'https://pkg.opnsense.org/releases/') return '<a href="26.1/">26.1/</a><a href="26.7/">26.7/</a><a href="27.1/">27.1/</a>';
    if (u.endsWith('26.7/OPNsense-26.7-checksums-amd64.sha256')) return `SHA256 (OPNsense-26.7-dvd-amd64.iso.bz2) = ${sha}`;
    if (u.includes('api.github.com')) return JSON.stringify([{ tag_name: '19.0.rc1', prerelease: true, assets: [] }, { tag_name: '18.5', assets: [{ name: 'haos_rpi5-64-18.5.img.xz' }] }, { tag_name: '18.4', assets: [{ name: 'haos_ova-18.4.qcow2.xz', digest: `sha256:${sha}`, browser_download_url: 'https://github.com/home-assistant/operating-system/releases/download/18.4/haos_ova-18.4.qcow2.xz' }] }]);
    throw new Error('404');
  };
  assert.strictEqual((await catalog.resolve(catalog.get('opnsense'), { fetchText: web })).file, 'OPNsense-26.7-dvd-amd64.iso.bz2');
  assert.strictEqual((await catalog.resolve(catalog.get('home-assistant'), { fetchText: web })).version, '18.4');
  assert.strictEqual(catalog.pickHaos([{ assets: [{ name: 'haos_ova-1.qcow2.xz', digest: `sha256:${sha}`, browser_download_url: 'https://evil.example/x' }] }]), null);
});

test('found live: Kali gets network and SSH from the seed; BSD under WHPX the plain processor', () => {
  const { seedFiles } = require('../server/cloudinit');
  const mac = '52:54:00:aa:bb:cc';
  const k = seedFiles({ hostname: 'k', user: 'kali', password: 'secret12', network: { mac, internal: [], always: true }, enableSsh: true });
  assert.match(k['network-config'], /dhcp4: true/);
  assert.match(k['user-data'], /systemctl enable --now ssh/);
  const d = seedFiles({ hostname: 'd', user: 'debian', password: 'secret12' });
  assert.ok(!d['network-config'] && !/enable --now ssh /.test(d['user-data']));
  const { cpuFor } = require('../server/qemu-args');
  assert.strictEqual(cpuFor(['whpx,kernel-irqchip=off', 'tcg'], { osType: 'other' }, 'amd'), 'qemu64');
  assert.strictEqual(cpuFor(['whpx', 'tcg'], { osType: 'linux' }, 'amd'), 'max');
  assert.strictEqual(cpuFor(['kvm'], { osType: 'other' }, 'amd'), 'host');
});
