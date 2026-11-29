'use strict';
/*
 * New versions without an update of the extension. At most once a day Hostwerk reads the projects' own release lists,
 * adds what is newer than the built-in entries and keeps it in <vms>/.releases.json. Nothing from these lists is run or
 * trusted: they only give names that must look like names, the addresses are built here (official hosts), an entry is
 * taken only when its download and checksum can really be looked up, and every download is checked as before.
 *
 *   Debian     deb.debian.org  dists/stable and oldstable Release
 *   Ubuntu     changelogs.ubuntu.com meta-release-lts (supported LTS releases)
 *   AlmaLinux  repo.almalinux.org folder list
 *   macOS      the version list of OSX-KVM's fetch-macOS script – a newer one only if Apple's recovery server serves it
 *   Fedora, Alpine, virtio-win, the Debian installer already look their newest file up with every download.
 */
const fs = require('fs');
const path = require('path');
const catalog = require('./catalog');
const MAC = require('./macos');

const DAY = 24 * 3600000;
const SOURCES = {
  debian: 'https://deb.debian.org/debian/dists/',
  ubuntu: 'https://changelogs.ubuntu.com/meta-release-lts',
  alma: 'https://repo.almalinux.org/almalinux/',
  rocky: 'https://dl.rockylinux.org/pub/rocky/',
  centos: 'https://cloud.centos.org/centos/',
  suse: 'https://download.opensuse.org/distribution/leap/',
  mint: 'https://mirrors.kernel.org/linuxmint/stable/',
  freebsd: 'https://download.freebsd.org/releases/amd64/amd64/ISO-IMAGES/',
  macos: 'https://raw.githubusercontent.com/kholia/OSX-KVM/master/fetch-macOS-v2.py',
};
const CODE = /^[a-z]{3,20}$/;
const title = (s) => s[0].toUpperCase() + s.slice(1);

/** A Debian Release file → { version: 13, codename: 'trixie' } or null */
function parseDebian(text) {
  const v = /^Version:\s*(\d{1,3})(?:\.\d+)*\s*$/m.exec(String(text || ''));
  const c = /^Codename:\s*(\S+)\s*$/m.exec(String(text || ''));
  return v && c && CODE.test(c[1]) ? { version: Number(v[1]), codename: c[1] } : null;
}
function debianEntries({ version, codename }) {
  const base = `https://cloud.debian.org/images/cloud/${codename}/latest/`;
  const one = (arm) => ({
    id: `debian-${version}${arm ? '-arm64' : ''}`, kind: 'cloud', ...(arm ? { arch: 'aarch64' } : {}), label: `Debian ${version} (${title(codename)})${arm ? ' · ARM64' : ''}`,
    family: 'debian', user: 'debian', sizeMb: 350, url: `${base}debian-${version}-genericcloud-${arm ? 'arm64' : 'amd64'}.qcow2`, sums: `${base}SHA512SUMS`, algo: 'sha512',
  });
  return [one(false), one(true)];
}

/** meta-release-lts → supported LTS releases, newest first: [{ version: '24.04', codename: 'noble' }] */
function parseUbuntu(text) {
  const out = [];
  for (const block of String(text || '').split(/\r?\n\r?\n/)) {
    const get = (k) => { const m = new RegExp(`^${k}:\\s*(.+?)\\s*$`, 'm').exec(block); return m ? m[1] : ''; };
    const v = /^(\d\d\.\d\d)(?:\.\d+)? LTS$/.exec(get('Version'));
    if (v && CODE.test(get('Dist')) && get('Supported') === '1') out.push({ version: v[1], codename: get('Dist') });
  }
  return out.sort((a, b) => Number(b.version) - Number(a.version));
}
function ubuntuEntries({ version, codename }) {
  const base = `https://cloud-images.ubuntu.com/${codename}/current/`;
  const one = (arm) => ({
    id: `ubuntu-${version}${arm ? '-arm64' : ''}`, kind: 'cloud', ...(arm ? { arch: 'aarch64' } : {}), label: `Ubuntu ${version} LTS${arm ? ' · ARM64' : ''}`,
    family: 'ubuntu', user: 'ubuntu', sizeMb: 650, url: `${base}${codename}-server-cloudimg-${arm ? 'arm64' : 'amd64'}.img`, sums: `${base}SHA256SUMS`, algo: 'sha256',
  });
  return [one(false), one(true)];
}
/** The installers of the newest LTS take the place of the built-in ones (same id, newer release). */
function ubuntuInstallers({ version, codename }) {
  const esc = version.replace('.', '\\.');
  const one = (id, label, kind, sizeMb) => ({ id, kind: 'iso', label: `${label} ${version} LTS`, family: 'ubuntu', osType: 'linux', sizeMb, dir: `https://releases.ubuntu.com/${codename}/`, pattern: `^ubuntu-${esc}(\\.\\d+)?-${kind}-amd64\\.iso$`, algo: 'sha256' });
  return [one('ubuntu-server', 'Ubuntu Server', 'live-server', 3200), one('ubuntu-desktop', 'Ubuntu Desktop', 'desktop', 6200)];
}

/** The folder list of the AlmaLinux server → major numbers, newest first */
function parseAlma(html) {
  return [...new Set([...String(html || '').matchAll(/href="(\d{1,2})\/"/g)].map((m) => Number(m[1])))].sort((a, b) => b - a);
}
function almaEntry(n) {
  const base = `https://repo.almalinux.org/almalinux/${n}/cloud/x86_64/images/`;
  return { id: `alma-${n}`, kind: 'cloud', label: `AlmaLinux ${n}`, family: 'rhel', user: 'almalinux', sizeMb: 550, url: `${base}AlmaLinux-${n}-GenericCloud-latest.x86_64.qcow2`, sums: `${base}CHECKSUM`, algo: 'sha256' };
}

/** Folder names of a server's list (`href="10/"`, `href="./16.1/"`, `href="10-stream/"`) that look like versions, newest first. */
function folders(html, pattern) {
  const found = [...String(html || '').matchAll(/href="(?:\.\/)?([^"/]{1,20})\/"/g)].map((m) => m[1]).map((n) => (pattern.exec(n) || [])[1]).filter(Boolean);
  return [...new Set(found)].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}
function rockyEntry(n) {
  const url = `https://dl.rockylinux.org/pub/rocky/${n}/images/x86_64/Rocky-${n}-GenericCloud-Base.latest.x86_64.qcow2`;
  return { id: `rocky-${n}`, kind: 'cloud', label: `Rocky Linux ${n}`, family: 'rhel', user: 'rocky', sizeMb: 570, url, sums: `${url}.CHECKSUM`, algo: 'sha256' };
}
function centosEntry(n) {
  const url = `https://cloud.centos.org/centos/${n}-stream/x86_64/images/CentOS-Stream-GenericCloud-${n}-latest.x86_64.qcow2`;
  return { id: `centos-stream-${n}`, kind: 'cloud', label: `CentOS Stream ${n}`, family: 'rhel', user: 'centos', sizeMb: 1100, url, sums: `${url}.SHA256SUM`, algo: 'sha256' };
}
function suseEntry(v) {
  const url = `https://download.opensuse.org/distribution/leap/${v}/appliances/Leap-${v}-Minimal-VM.x86_64-Cloud.qcow2`;
  return { id: `opensuse-${v}`, kind: 'cloud', label: `openSUSE Leap ${v}`, family: 'suse', user: 'opensuse', sizeMb: 350, url, sums: `${url}.sha256`, algo: 'sha256' };
}
function mintEntry(v) {
  return { id: 'linuxmint', kind: 'iso', label: `Linux Mint ${v} (Cinnamon)`, family: 'mint', osType: 'linux', sizeMb: 3000, dir: `https://mirrors.kernel.org/linuxmint/stable/${v}/`, sumsFile: 'sha256sum.txt', pattern: '^linuxmint-[\\d.]+-cinnamon-64bit\\.iso$', algo: 'sha256' };
}
/** Only final releases: the checksum list is named after "…-RELEASE-…", betas and candidates have other names. */
function freebsdEntry(v) {
  return { id: 'freebsd', kind: 'iso', label: `FreeBSD ${v}`, family: 'bsd', osType: 'other', sizeMb: 1300, dir: `https://download.freebsd.org/releases/amd64/amd64/ISO-IMAGES/${v}/`, sumsFile: `CHECKSUM.SHA256-FreeBSD-${v}-RELEASE-amd64`, pattern: '^FreeBSD-[\\d.]+-RELEASE-amd64-disc1\\.iso$', algo: 'sha256' };
}

/** `{"name": "Tahoe (26)", "b": "Mac-…", "m": "…", "os_type": "latest"}` lines → macOS versions */
function parseMacos(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const get = (k) => { const m = new RegExp(`"${k}":\\s*"([^"]{1,80})"`).exec(line); return m ? m[1] : ''; };
    const name = /^([A-Za-z][A-Za-z ]{1,30}?) \((\d{1,2}(?:\.\d{1,2})?)\)/.exec(get('name'));
    const board = get('b'); const mlb = get('m');
    if (!name || !/^Mac-[0-9A-F]{16}$/.test(board) || !/^[0-9A-Z]{17}$/.test(mlb)) continue;
    const number = name[2].startsWith('10.') ? name[2] : name[2].split('.')[0];
    out.push({ id: name[1].toLowerCase().replace(/ /g, ''), number, label: `macOS ${name[1]} ${number}`, board, mlb, os: get('os_type') === 'latest' ? 'latest' : 'default', sizeMb: 1000 });
  }
  return out;
}

class Releases {
  constructor({ file, fetchText, macRequest, now = Date.now }) {
    this.file = file; this.fetchText = fetchText; this.macRequest = macRequest; this.now = now; this.running = null;
    this.data = { t: 0, linux: [], macos: [] };
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (d && Array.isArray(d.linux) && Array.isArray(d.macos)) this.data = d; } catch { /* first run */ }
    this.apply();
  }
  apply() { catalog.setExtra(this.data.linux); MAC.setExtra(this.data.macos); }

  /** Looks for new versions when the last look is older than a day (or `force`). A source that fails keeps its old entries. */
  refresh({ force = false } = {}) {
    if (this.running) return this.running;
    if (!force && this.now() - this.data.t < DAY) return Promise.resolve(false);
    this.running = this.look().finally(() => { this.running = null; });
    return this.running;
  }
  async look() {
    const old = this.data;
    /** Only what can really be downloaded: file and checksum are looked up. */
    const usable = async (entries) => {
      const out = [];
      for (const e of entries) {
        try { const x = catalog.revive(e); if (!x) continue; await catalog.resolve(x, { fetchText: this.fetchText }); out.push(e); } catch { /* not there (yet) */ }
      }
      return out;
    };
    const source = async (prefix, work) => { try { const found = await work(); if (found.length) return found; } catch { /* offline or changed */ } return old.linux.filter((e) => e.id.startsWith(prefix)); };
    /** The newest `n` versions of a folder list that can be downloaded. */
    const newest = async (url, pattern, entry, n) => {
      const out = [];
      for (const v of folders(await this.fetchText(url), pattern).slice(0, n + 3)) { out.push(...await usable([entry(v)])); if (out.length >= n) break; }
      return out;
    };
    const debian = await source('debian', async () => {
      const found = [];
      for (const s of ['stable', 'oldstable']) { const r = parseDebian(await this.fetchText(`${SOURCES.debian}${s}/Release`)); if (r) found.push(...debianEntries(r)); }
      return usable(found);
    });
    const ubuntu = await source('ubuntu', async () => {
      const lts = parseUbuntu(await this.fetchText(SOURCES.ubuntu)).slice(0, 3);
      if (!lts.length) return [];
      return usable([...lts.flatMap(ubuntuEntries), ...ubuntuInstallers(lts[0])]);
    });
    const alma = await source('alma-', async () => usable(parseAlma(await this.fetchText(SOURCES.alma)).slice(0, 2).map(almaEntry)));
    const more = [
      ...await source('rocky-', () => newest(SOURCES.rocky, /^(\d{1,2})$/, rockyEntry, 2)),
      ...await source('centos-', () => newest(SOURCES.centos, /^(\d{1,2})-stream$/, centosEntry, 1)),
      ...await source('opensuse-', () => newest(SOURCES.suse, /^(1[6-9]\.\d|[23]\d\.\d)$/, suseEntry, 2)),
      ...await source('linuxmint', () => newest(SOURCES.mint, /^(\d{2}(?:\.\d)?)$/, mintEntry, 1)),
      ...await source('freebsd', () => newest(SOURCES.freebsd, /^(\d{2}\.\d)$/, freebsdEntry, 1)),
    ];
    let macos = old.macos;
    try {
      const listed = parseMacos(await this.fetchText(SOURCES.macos));
      if (listed.length) {
        const found = [];
        for (const v of listed.filter((x) => MAC.isNewer(x))) {
          try { await MAC.recoveryInfo(v, this.macRequest ? { request: this.macRequest } : {}); found.push(v); } catch { /* Apple does not serve it */ }
        }
        macos = found;
      }
    } catch { /* offline or changed */ }
    this.data = { t: this.now(), linux: [...debian, ...ubuntu, ...alma, ...more], macos };
    this.apply();
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, `${JSON.stringify(this.data, null, 2)}\n`); } catch { /* next time again */ }
    return true;
  }
}

module.exports = { Releases, SOURCES, parseDebian, parseUbuntu, parseAlma, parseMacos, debianEntries, ubuntuEntries, ubuntuInstallers, almaEntry };
