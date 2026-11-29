'use strict';
/*
 * Operating systems to start from – only official download servers, and every file is checked against the checksum
 * the project publishes next to it. File names with point releases (Ubuntu 24.04.3, Debian 13.2 …) are looked up in the
 * checksum list itself, so nothing goes stale.
 *
 *   kind 'cloud' – ready-made disk image with cloud-init: user, password/SSH key and guest agent are set on first start
 *   kind 'iso'   – installer; the VM boots from it once
 *   kind 'manual'– no automatic download (licence), a link to the official page
 *
 *   resolve(entry, { fetchText }) → { url, file, hash, algo }
 */
const ENTRIES = [
  { id: 'debian-13', kind: 'cloud', label: 'Debian 13 (Trixie)', family: 'debian', user: 'debian', sizeMb: 350,
    url: 'https://cloud.debian.org/images/cloud/trixie/latest/debian-13-genericcloud-amd64.qcow2', sums: 'https://cloud.debian.org/images/cloud/trixie/latest/SHA512SUMS', algo: 'sha512' },
  { id: 'debian-12', kind: 'cloud', label: 'Debian 12 (Bookworm)', family: 'debian', user: 'debian', sizeMb: 330,
    url: 'https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-genericcloud-amd64.qcow2', sums: 'https://cloud.debian.org/images/cloud/bookworm/latest/SHA512SUMS', algo: 'sha512' },
  { id: 'ubuntu-24.04', kind: 'cloud', label: 'Ubuntu 24.04 LTS', family: 'ubuntu', user: 'ubuntu', sizeMb: 600,
    url: 'https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img', sums: 'https://cloud-images.ubuntu.com/noble/current/SHA256SUMS', algo: 'sha256' },
  { id: 'ubuntu-22.04', kind: 'cloud', label: 'Ubuntu 22.04 LTS', family: 'ubuntu', user: 'ubuntu', sizeMb: 650,
    url: 'https://cloud-images.ubuntu.com/jammy/current/jammy-server-cloudimg-amd64.img', sums: 'https://cloud-images.ubuntu.com/jammy/current/SHA256SUMS', algo: 'sha256' },
  { id: 'alma-9', kind: 'cloud', label: 'AlmaLinux 9', family: 'rhel', user: 'almalinux', sizeMb: 550,
    url: 'https://repo.almalinux.org/almalinux/9/cloud/x86_64/images/AlmaLinux-9-GenericCloud-latest.x86_64.qcow2', sums: 'https://repo.almalinux.org/almalinux/9/cloud/x86_64/images/CHECKSUM', algo: 'sha256' },
  { id: 'fedora', kind: 'cloud', label: 'Fedora Cloud', family: 'fedora', user: 'fedora', sizeMb: 550, resolver: 'fedora', algo: 'sha256' },
  { id: 'rocky-10', kind: 'cloud', label: 'Rocky Linux 10', family: 'rhel', user: 'rocky', sizeMb: 570,
    url: 'https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2', sums: 'https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2.CHECKSUM', algo: 'sha256' },
  { id: 'centos-stream-10', kind: 'cloud', label: 'CentOS Stream 10', family: 'rhel', user: 'centos', sizeMb: 1100,
    url: 'https://cloud.centos.org/centos/10-stream/x86_64/images/CentOS-Stream-GenericCloud-10-latest.x86_64.qcow2', sums: 'https://cloud.centos.org/centos/10-stream/x86_64/images/CentOS-Stream-GenericCloud-10-latest.x86_64.qcow2.SHA256SUM', algo: 'sha256' },
  { id: 'opensuse-16.0', kind: 'cloud', label: 'openSUSE Leap 16.0', family: 'suse', user: 'opensuse', sizeMb: 350,
    url: 'https://download.opensuse.org/distribution/leap/16.0/appliances/Leap-16.0-Minimal-VM.x86_64-Cloud.qcow2', sums: 'https://download.opensuse.org/distribution/leap/16.0/appliances/Leap-16.0-Minimal-VM.x86_64-Cloud.qcow2.sha256', algo: 'sha256' },
  { id: 'arch', kind: 'cloud', label: 'Arch Linux', family: 'arch', user: 'arch', sizeMb: 550,
    url: 'https://geo.mirror.pkgbuild.com/images/latest/Arch-Linux-x86_64-cloudimg.qcow2', sums: 'https://geo.mirror.pkgbuild.com/images/latest/Arch-Linux-x86_64-cloudimg.qcow2.SHA256', algo: 'sha256' },
  // ARM (#22): 64-bit ARM cloud images – run emulated (TCG) on an x86 PC, so slow; same checksum lists as above.
  // Raspberry Pi OS is not listed: its images are made for Raspberry Pi boards (no UEFI) and do not boot on QEMU "virt".
  { id: 'debian-12-arm64', kind: 'cloud', arch: 'aarch64', label: 'Debian 12 (Bookworm) · ARM64', family: 'debian', user: 'debian', sizeMb: 325,
    url: 'https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-genericcloud-arm64.qcow2', sums: 'https://cloud.debian.org/images/cloud/bookworm/latest/SHA512SUMS', algo: 'sha512' },
  { id: 'debian-13-arm64', kind: 'cloud', arch: 'aarch64', label: 'Debian 13 (Trixie) · ARM64', family: 'debian', user: 'debian', sizeMb: 322,
    url: 'https://cloud.debian.org/images/cloud/trixie/latest/debian-13-genericcloud-arm64.qcow2', sums: 'https://cloud.debian.org/images/cloud/trixie/latest/SHA512SUMS', algo: 'sha512' },
  { id: 'ubuntu-24.04-arm64', kind: 'cloud', arch: 'aarch64', label: 'Ubuntu 24.04 LTS · ARM64', family: 'ubuntu', user: 'ubuntu', sizeMb: 590,
    url: 'https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-arm64.img', sums: 'https://cloud-images.ubuntu.com/noble/current/SHA256SUMS', algo: 'sha256' },
  { id: 'alpine-virt', kind: 'iso', label: 'Alpine Linux (virt)', family: 'alpine', osType: 'linux', sizeMb: 65, resolver: 'alpine', algo: 'sha256' },
  { id: 'debian-netinst', kind: 'iso', label: 'Debian (network installer)', family: 'debian', osType: 'linux', sizeMb: 750,
    dir: 'https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/', match: /^debian-[\d.]+-amd64-netinst\.iso$/, algo: 'sha256' },
  { id: 'ubuntu-server', kind: 'iso', label: 'Ubuntu Server 24.04 LTS', family: 'ubuntu', osType: 'linux', sizeMb: 3100,
    dir: 'https://releases.ubuntu.com/noble/', match: /^ubuntu-24\.04(\.\d+)?-live-server-amd64\.iso$/, algo: 'sha256' },
  { id: 'ubuntu-desktop', kind: 'iso', label: 'Ubuntu Desktop 24.04 LTS', family: 'ubuntu', osType: 'linux', sizeMb: 6000,
    dir: 'https://releases.ubuntu.com/noble/', match: /^ubuntu-24\.04(\.\d+)?-desktop-amd64\.iso$/, algo: 'sha256' },
  { id: 'fedora-workstation', kind: 'iso', label: 'Fedora Workstation', family: 'fedora', osType: 'linux', sizeMb: 2800, resolver: 'fedora-workstation', algo: 'sha256' },
  { id: 'linuxmint', kind: 'iso', label: 'Linux Mint 22.3 (Cinnamon)', family: 'mint', osType: 'linux', sizeMb: 3000,
    dir: 'https://mirrors.kernel.org/linuxmint/stable/22.3/', sumsFile: 'sha256sum.txt', match: /^linuxmint-[\d.]+-cinnamon-64bit\.iso$/, algo: 'sha256' },
  { id: 'kali-netinst', kind: 'iso', label: 'Kali Linux (network installer)', family: 'kali', osType: 'linux', sizeMb: 750,
    dir: 'https://cdimage.kali.org/current/', match: /^kali-linux-[\d.]+[a-z]?-installer-netinst-amd64\.iso$/, algo: 'sha256' },
  { id: 'proxmox-ve', kind: 'iso', label: 'Proxmox VE', family: 'proxmox', osType: 'linux', sizeMb: 1700,
    dir: 'https://enterprise.proxmox.com/iso/', match: /^proxmox-ve_[\d.]+-\d+\.iso$/, algo: 'sha256' },
  { id: 'freebsd', kind: 'iso', label: 'FreeBSD 15.1', family: 'bsd', osType: 'other', sizeMb: 1300,
    dir: 'https://download.freebsd.org/releases/amd64/amd64/ISO-IMAGES/15.1/', sumsFile: 'CHECKSUM.SHA256-FreeBSD-15.1-RELEASE-amd64', match: /^FreeBSD-[\d.]+-RELEASE-amd64-disc1\.iso$/, algo: 'sha256' },
  // Compressed images or no checksum to read cheaply: a link to the official page; the file can then be used as ISO or disk
  { id: 'opnsense', kind: 'manual', label: 'OPNsense (firewall)', family: 'bsd', osType: 'other', page: 'https://opnsense.org/download/' },
  { id: 'truenas', kind: 'manual', label: 'TrueNAS (network storage)', family: 'debian', osType: 'linux', page: 'https://www.truenas.com/download/' },
  { id: 'home-assistant', kind: 'manual', label: 'Home Assistant OS', family: 'linux', osType: 'linux', page: 'https://www.home-assistant.io/installation/' },
  { id: 'windows-11', kind: 'manual', label: 'Windows 11', family: 'windows', osType: 'windows', page: 'https://www.microsoft.com/software-download/windows11' },
  { id: 'windows-server', kind: 'manual', label: 'Windows Server (evaluation)', family: 'windows', osType: 'windows', page: 'https://www.microsoft.com/evalcenter' },
];

/** Every common checksum list: "hash  file", "hash *file", "SHA256 (file) = hash". → Map(file → hash) */
function parseSums(text) {
  const out = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    let m = line.match(/^([a-f0-9]{40,128})\s+\*?(\S+)\s*$/i);
    if (m) { out.set(m[2].replace(/^\.\//, ''), m[1].toLowerCase()); continue; }
    m = line.match(/^(?:SHA\d+|MD5)\s*\(([^)]+)\)\s*=\s*([a-f0-9]{32,128})\s*$/i);
    if (m) out.set(m[1].replace(/^\.\//, ''), m[2].toLowerCase());
  }
  return out;
}
const lengthOf = { sha256: 64, sha512: 128 };

/** Alpine's latest-releases.yaml: blocks "- title … flavor: alpine-virt … file: … sha256: …" */
function parseAlpineYaml(text, flavor = 'alpine-virt') {
  for (const block of String(text || '').split(/\n-\s+/)) {
    const get = (k) => { const m = block.match(new RegExp(`^\\s*${k}:\\s*"?([^"\\n]+)"?\\s*$`, 'm')); return m ? m[1].trim() : null; };
    if (get('flavor') === flavor && get('file') && get('sha256')) return { file: get('file'), hash: get('sha256').toLowerCase(), version: get('version') };
  }
  return null;
}

/** Fedora's releases.json: newest Cloud_Base qcow2 for x86_64. */
function pickFedora(list) {
  const items = (Array.isArray(list) ? list : []).filter((r) => r.arch === 'x86_64' && /cloud/i.test(r.variant || '') && /Cloud_Base/i.test(r.subvariant || '') && /\.qcow2$/.test(r.link || '') && r.sha256);
  items.sort((a, b) => Number(b.version) - Number(a.version) || 0);
  const r = items.find((x) => /^\d+$/.test(String(x.version)));
  return r ? { url: r.link, file: r.link.split('/').pop(), hash: String(r.sha256).toLowerCase(), version: r.version } : null;
}

/** The newest final Fedora Workstation live image for x86_64 (no beta). */
function pickFedoraWorkstation(list) {
  const items = (Array.isArray(list) ? list : []).filter((r) => r.arch === 'x86_64' && r.variant === 'Workstation' && /^\d+$/.test(String(r.version)) && /\/releases\/\d+\/.*\.iso$/.test(r.link || '') && r.sha256);
  const r = items.sort((a, b) => Number(b.version) - Number(a.version))[0];
  return r ? { url: r.link, file: r.link.split('/').pop(), hash: String(r.sha256).toLowerCase(), version: r.version } : null;
}

async function resolve(entry, { fetchText }) {
  if (!entry || entry.kind === 'manual') throw Object.assign(new Error('This system cannot be downloaded automatically.'), { status: 400 });
  if (entry.resolver === 'alpine') {
    const base = 'https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86_64/';
    const r = parseAlpineYaml(await fetchText(`${base}latest-releases.yaml`));
    if (!r) throw new Error('Alpine release list could not be read.');
    return { url: base + r.file, file: r.file, hash: r.hash, algo: 'sha256', version: r.version };
  }
  if (entry.resolver === 'fedora') {
    const r = pickFedora(JSON.parse(await fetchText('https://fedoraproject.org/releases.json')));
    if (!r) throw new Error('Fedora release list could not be read.');
    return { ...r, algo: 'sha256' };
  }
  if (entry.resolver === 'fedora-workstation') {
    const r = pickFedoraWorkstation(JSON.parse(await fetchText('https://fedoraproject.org/releases.json')));
    if (!r) throw new Error('Fedora release list could not be read.');
    return { ...r, algo: 'sha256' };
  }
  if (entry.dir) {
    const sums = parseSums(await fetchText(`${entry.dir}${entry.sumsFile || 'SHA256SUMS'}`));
    // the highest version: 9.10 comes after 9.3
    const file = [...sums.keys()].filter((f) => entry.match.test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop();
    if (!file) throw new Error(`No matching file in the checksum list of ${entry.label}.`);
    return { url: entry.dir + file, file, hash: sums.get(file), algo: entry.algo };
  }
  const file = entry.url.split('/').pop();
  const sums = parseSums(await fetchText(entry.sums));
  const hash = sums.get(file);
  if (!hash || hash.length !== lengthOf[entry.algo]) throw new Error(`Checksum for ${file} not found.`);
  return { url: entry.url, file, hash, algo: entry.algo };
}

/*
 * Entries found by releases.js: a new release stands in front of its family, an entry with a built-in id (the
 * installers of a newer Ubuntu) takes its place. Only the official hosts are accepted.
 */
const HOSTS = /^https:\/\/(cloud\.debian\.org|cloud-images\.ubuntu\.com|releases\.ubuntu\.com|repo\.almalinux\.org|dl\.rockylinux\.org|cloud\.centos\.org|download\.opensuse\.org|mirrors\.kernel\.org|download\.freebsd\.org)\//;
let extra = [];
/** A stored entry → usable entry (the file pattern was kept as text), or null when its addresses are not official. */
function revive(e) {
  if (!e || !/^[a-z0-9][a-z0-9.-]{0,40}$/.test(e.id || '') || !e.label || !['cloud', 'iso'].includes(e.kind)) return null;
  const urls = [e.url, e.sums, e.dir].filter(Boolean);
  if (!urls.length || !urls.every((u) => HOSTS.test(u))) return null;
  const { pattern, ...rest } = e;
  return pattern ? { ...rest, match: new RegExp(pattern) } : rest;
}
function setExtra(entries) { extra = (entries || []).map(revive).filter(Boolean); }
function all() {
  const out = ENTRIES.map((e) => extra.find((x) => x.id === e.id) || e);
  for (const x of extra.filter((x) => !ENTRIES.some((e) => e.id === x.id)).reverse()) {
    // beside the same product, in front of its older versions ("rocky-9" after "rocky-10")
    const product = (e) => e.id.replace(/-\d[\d.]*(?=-arm64$|$)/, '');
    const same = out.map((e, i) => [e, i]).filter(([e]) => product(e) === product(x));
    const older = same.find(([e]) => e.id.localeCompare(x.id, 'en', { numeric: true }) < 0);
    const family = out.findIndex((e) => e.family === x.family && e.kind === x.kind && (e.arch || '') === (x.arch || ''));
    out.splice(older ? older[1] : same.length ? same[same.length - 1][1] + 1 : family < 0 ? out.length : family, 0, x);
  }
  return out;
}
function list() { return all().map(({ match, ...e }) => ({ ...e, osType: e.osType || 'linux', arch: e.arch || 'x86_64' })); }
function get(id) { return all().find((e) => e.id === id) || null; }

module.exports = { setExtra, revive, ENTRIES, list, get, resolve, parseSums, parseAlpineYaml, pickFedora };
