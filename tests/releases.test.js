'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const R = require('../server/releases');
const catalog = require('../server/catalog');
const MAC = require('../server/macos');

const sum = (n) => 'a'.repeat(n);
/** The projects' servers as they could look in two years. */
const WEB = {
  'https://deb.debian.org/debian/dists/stable/Release': 'Origin: Debian\nSuite: stable\nVersion: 14.1\nCodename: forky\n',
  'https://deb.debian.org/debian/dists/oldstable/Release': 'Suite: oldstable\nVersion: 13.6\nCodename: trixie\n',
  'https://cloud.debian.org/images/cloud/forky/latest/SHA512SUMS': `${sum(128)}  debian-14-genericcloud-amd64.qcow2\n`,
  'https://cloud.debian.org/images/cloud/trixie/latest/SHA512SUMS': `${sum(128)}  debian-13-genericcloud-amd64.qcow2\n${sum(128)}  debian-13-genericcloud-arm64.qcow2\n`,
  'https://changelogs.ubuntu.com/meta-release-lts': 'Dist: noble\nVersion: 24.04.5 LTS\nSupported: 1\n\nDist: resolute\nVersion: 26.04 LTS\nSupported: 1\n\nDist: focal\nVersion: 20.04.6 LTS\nSupported: 0\n\nDist: ../evil\nVersion: 28.04 LTS\nSupported: 1\n',
  'https://cloud-images.ubuntu.com/resolute/current/SHA256SUMS': `${sum(64)} *resolute-server-cloudimg-amd64.img\n`,
  'https://releases.ubuntu.com/resolute/SHA256SUMS': `${sum(64)} *ubuntu-26.04.1-live-server-amd64.iso\n`,
  'https://repo.almalinux.org/almalinux/': '<a href="../">../</a><a href="8/">8/</a><a href="10/">10/</a><a href="9/">9/</a><a href="10.1/">10.1/</a>',
  'https://repo.almalinux.org/almalinux/10/cloud/x86_64/images/CHECKSUM': `${sum(64)}  AlmaLinux-10-GenericCloud-latest.x86_64.qcow2\n`,
  [R.SOURCES.macos]: '    products = [\n            {"name": "Sonoma (14) - RECOMMENDED", "b": "Mac-827FAC58A8FDFA22", "m": "00000000000000000", "short": "sonoma"},\n            {"name": "Redwood (27)", "b": "Mac-0123456789ABCDEF", "m": "00000000000000000", "os_type": "latest"},\n            {"name": "Nowhere (28)", "b": "Mac-FEDCBA9876543210", "m": "00000000000000000"},\n            {"name": "Evil (29)", "b": "x; rm -rf /", "m": "0"},\n    ]\n',
};
const fetchText = async (u) => { if (!(u in WEB)) throw new Error(`404 ${u}`); return WEB[u]; };
/** Apple's recovery server: serves Redwood's board, refuses the other new one. */
const macRequest = async (url, o = {}) => {
  const answer = (statusCode, text, headers = {}) => Object.assign((async function* body() { yield Buffer.from(text); }()), { statusCode, headers });
  if (url === 'http://osrecovery.apple.com/') return answer(200, '', { 'set-cookie': ['session=1; path=/'] });
  if (!o.body.includes('Mac-0123456789ABCDEF')) return answer(403, 'no');
  return answer(200, 'AP: 1\nAU: http://oscdn.apple.com/a.dmg\nAT: t\nCU: http://oscdn.apple.com/a.chunklist\nCT: t\n');
};
const reset = () => { catalog.setExtra([]); MAC.setExtra([]); };

test('releases: newer systems appear by themselves, only what can be downloaded, and stay after a restart', async (t) => {
  t.after(reset);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hwvms-rel-')), '.releases.json');
  let now = 10 * 24 * 3600000;
  const r = new R.Releases({ file, fetchText, macRequest, now: () => now });
  assert.strictEqual(await r.refresh(), true);
  const ids = catalog.list().map((e) => e.id);
  assert.ok(ids.indexOf('debian-14') >= 0 && ids.indexOf('debian-14') < ids.indexOf('debian-13'), 'newest first');
  assert.ok(!ids.includes('debian-14-arm64'), 'no checksum for it');
  assert.strictEqual(ids.filter((i) => i === 'debian-13').length, 1);
  assert.ok(ids.includes('ubuntu-26.04') && ids.includes('alma-10') && !ids.includes('ubuntu-28.04') && !ids.includes('alma-8'));
  assert.strictEqual(catalog.get('ubuntu-server').label, 'Ubuntu Server 26.04 LTS');
  assert.strictEqual(catalog.get('ubuntu-desktop').label, 'Ubuntu Desktop 24.04 LTS', 'the new desktop image is not there yet – the old one stays');
  assert.strictEqual((await catalog.resolve(catalog.get('ubuntu-server'), { fetchText })).file, 'ubuntu-26.04.1-live-server-amd64.iso');
  assert.deepStrictEqual(MAC.list().slice(0, 2).map((v) => v.id), ['redwood', 'tahoe']);
  assert.strictEqual(MAC.list().length, 15);
  assert.ok(!MAC.get('lion') && MAC.get('mountainlion'), 'the oldest leaves the list');
  assert.strictEqual(MAC.idForRelease('27.0.1'), 'redwood');
  assert.strictEqual(await r.refresh(), false, 'once a day');
  // a restart reads the stored result; a later look without network keeps it
  reset();
  now += 2 * 24 * 3600000;
  const again = new R.Releases({ file, fetchText: async () => { throw new Error('offline'); }, now: () => now });
  assert.ok(catalog.get('debian-14') && MAC.get('redwood'));
  await again.refresh();
  assert.ok(catalog.get('debian-14') && catalog.get('alma-10') && MAC.get('redwood'));
});

test('releases: stored entries with foreign addresses are ignored', (t) => {
  t.after(reset);
  catalog.setExtra([{ id: 'debian-99', kind: 'cloud', label: 'x', family: 'debian', url: 'https://evil.example/x.qcow2', sums: 'https://evil.example/s', algo: 'sha256' }, { id: '../x', kind: 'cloud', label: 'x', url: 'https://cloud.debian.org/x' }]);
  assert.strictEqual(catalog.get('debian-99'), null);
  assert.strictEqual(catalog.list().length, catalog.ENTRIES.length);
});

test('releases: "recommended" moves to the newest version tested here or installed on this PC', (t) => {
  t.after(reset);
  const rec = (p) => MAC.list(p).find((v) => v.recommended).id;
  assert.strictEqual(rec([]), 'sequoia');
  assert.strictEqual(rec(['sonoma']), 'sequoia');
  assert.strictEqual(rec(['tahoe']), 'tahoe');
  assert.deepStrictEqual(MAC.list(['tahoe']).find((v) => v.id === 'tahoe'), { id: 'tahoe', label: 'macOS Tahoe 26', sizeMb: 960, tested: true, here: true, old: false, recommended: true });
  assert.strictEqual(MAC.idForRelease('26.7.3'), 'tahoe');
  assert.strictEqual(MAC.idForRelease('10.15.7'), 'catalina');
  assert.strictEqual(MAC.idForRelease('9.0'), null);
  assert.ok(MAC.helperCommand().includes('echo hostwerk \\$(sw_vers -productVersion)'));
});

test('catalog: the new systems – highest version wins, no betas, final releases only', async (t) => {
  t.after(reset);
  const sha = 'b'.repeat(64);
  const fetchList = async (u) => {
    if (u === 'https://enterprise.proxmox.com/iso/SHA256SUMS') return `${sha}  proxmox-ve_9.3-1.iso\n${sha}  proxmox-ve_9.10-1.iso\n${sha}  proxmox-ve_9.10-1-arm64.iso\n`;
    if (u === 'https://fedoraproject.org/releases.json') return JSON.stringify([['46 Beta', '/releases/test/46_Beta/'], ['44', '/releases/44/'], ['45', '/releases/45/']].map(([version, dir]) => ({ arch: 'x86_64', variant: 'Workstation', version, sha256: sha, link: `https://download.fedoraproject.org/pub/fedora/linux${dir}Workstation/x86_64/iso/F-${version.slice(0, 2)}.iso` })));
    if (u.endsWith('CHECKSUM.SHA256-FreeBSD-15.1-RELEASE-amd64')) return `SHA256 (FreeBSD-15.1-RELEASE-amd64-disc1.iso) = ${sha}\n`;
    throw new Error(`404 ${u}`);
  };
  assert.strictEqual((await catalog.resolve(catalog.get('proxmox-ve'), { fetchText: fetchList })).file, 'proxmox-ve_9.10-1.iso');
  assert.strictEqual((await catalog.resolve(catalog.get('fedora-workstation'), { fetchText: fetchList })).file, 'F-45.iso');
  assert.strictEqual((await catalog.resolve(catalog.get('freebsd'), { fetchText: fetchList })).hash, sha);
  const ids = catalog.list().map((e) => e.id);
  for (const id of ['rocky-10', 'centos-stream-10', 'opensuse-16.0', 'arch', 'fedora-workstation', 'linuxmint', 'kali-netinst', 'proxmox-ve', 'freebsd', 'opnsense', 'truenas', 'home-assistant']) assert.ok(ids.includes(id), id);
  for (const e of catalog.list().filter((x) => x.kind === 'manual')) assert.match(e.page, /^https:\/\//);
  // a folder with only release candidates is skipped, the last final release stays
  const web = { [R.SOURCES.freebsd]: '<a href="15.1/">15.1/</a><a href="15.2/">15.2/</a>', 'https://download.freebsd.org/releases/amd64/amd64/ISO-IMAGES/15.1/CHECKSUM.SHA256-FreeBSD-15.1-RELEASE-amd64': `SHA256 (FreeBSD-15.1-RELEASE-amd64-disc1.iso) = ${sha}\n`, [R.SOURCES.rocky]: '<a href="9/">9/</a><a href="10/">10/</a><a href="10.1/">10.1/</a><a href="11/">11/</a>', 'https://dl.rockylinux.org/pub/rocky/11/images/x86_64/Rocky-11-GenericCloud-Base.latest.x86_64.qcow2.CHECKSUM': `SHA256 (Rocky-11-GenericCloud-Base.latest.x86_64.qcow2) = ${sha}\n` };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hwvms-rel2-')), 'r.json');
  await new R.Releases({ file, fetchText: async (u) => { if (u in web) return web[u]; throw new Error('404'); } }).refresh({ force: true });
  assert.strictEqual(catalog.get('freebsd').label, 'FreeBSD 15.1');
  assert.ok(catalog.get('rocky-11'));
});

test('catalog: found versions stand beside their own system, newest first', (t) => {
  t.after(reset);
  const url = (n) => `https://dl.rockylinux.org/pub/rocky/${n}/x.qcow2`;
  catalog.setExtra([9, 11].map((n) => ({ id: `rocky-${n}`, kind: 'cloud', label: `Rocky ${n}`, family: 'rhel', url: url(n), sums: url(n), algo: 'sha256' })));
  assert.deepStrictEqual(catalog.list().map((e) => e.id).filter((i) => i.startsWith('rocky')), ['rocky-11', 'rocky-10', 'rocky-9']);
  const ids = catalog.list().map((e) => e.id);
  assert.strictEqual(ids.indexOf('rocky-9'), ids.indexOf('rocky-10') + 1);
});
