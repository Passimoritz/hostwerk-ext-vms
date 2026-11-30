'use strict';
/*
 * macOS as a guest (x86, up to macOS 26 – later versions run on Apple chips only).
 *
 * What a macOS VM needs beyond a normal PC VM:
 *  - a boot loader that starts Apple's kernel on PC firmware: OpenCore, as a small disk in front of the others. The
 *    ready-made image of the OSX-KVM project is used, fetched from a fixed commit and checked against its SHA-256.
 *  - the installer: Apple's own recovery image (about 900 MB), fetched from Apple's recovery servers the way a Mac's
 *    internet recovery does – no account. The download is plain HTTP, so every chunk is checked against Apple's
 *    chunk list, and the chunk list against Apple's signature. The recovery then loads macOS itself from Apple.
 *  - QEMU with KVM (Linux, or WSL2 on Windows – wsl.js) and the devices in qemu-args.js.
 *
 * Apple's licence allows macOS in a VM on Apple hardware only – the interface says so before a macOS VM is created.
 *
 *   list()                                    → versions for the interface
 *   recoveryInfo(version, { request })        → { product, url, token, chunkUrl, chunkToken }
 *   fetchRecovery(version, dir, { onProgress })→ path of the checked BaseSystem.dmg
 */
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const crypto = require('crypto');
const U = require('./util');

/*
 * The versions, newest first – 15, down to 10.7. macOS 26 is the last one for Intel/AMD, so no newer major version can
 * come; within a version Apple’s server always hands out its current image (fetchRecovery notices a new one by its
 * product number). Board ids, options and the board serials that pick an old version are those of OpenCore’s
 * macrecovery and OSX-KVM’s fetch-macOS; Apple’s server served all 15 on 2026-11-29. Only versions marked `tested`
 * were installed here. Older systems need older hardware: no virtio network driver before macOS 11 (vmxnet3), none for
 * vmxnet3 before 10.11 (Intel e1000), and no Skylake CPU before 10.11 (Penryn).
 */
const VERSIONS = [
  { id: 'tahoe', label: 'macOS Tahoe 26', board: 'Mac-CFF7D910A743CAAF', os: 'latest', sizeMb: 960 },
  { id: 'sequoia', label: 'macOS Sequoia 15', board: 'Mac-7BA5B2D9E42DDD94', os: 'default', sizeMb: 880, tested: true, prepareGb: 31 },
  { id: 'sonoma', label: 'macOS Sonoma 14', board: 'Mac-827FAC58A8FDFA22', os: 'default', sizeMb: 790 },
  { id: 'ventura', label: 'macOS Ventura 13', board: 'Mac-4B682C642B45593E', os: 'latest', sizeMb: 710 },
  { id: 'monterey', label: 'macOS Monterey 12', board: 'Mac-B809C3757DA9BB8D', os: 'latest', sizeMb: 650 },
  { id: 'bigsur', label: 'macOS Big Sur 11', board: 'Mac-2BD1B31983FE1663', os: 'default', sizeMb: 670 },
  { id: 'catalina', label: 'macOS Catalina 10.15', board: 'Mac-00BE6ED71E35EB86', os: 'default', sizeMb: 500, nic: 'vmxnet3' },
  { id: 'mojave', label: 'macOS Mojave 10.14', board: 'Mac-7BA5B2DFE22DDD8C', os: 'default', sizeMb: 480, mlb: '00000000000KXPG00', nic: 'vmxnet3' },
  { id: 'highsierra', label: 'macOS High Sierra 10.13', board: 'Mac-7BA5B2D9E42DDD94', os: 'default', sizeMb: 490, mlb: '00000000000J80300', nic: 'vmxnet3' },
  { id: 'sierra', label: 'macOS Sierra 10.12', board: 'Mac-77F17D7DA9285301', os: 'default', sizeMb: 480, mlb: '00000000000J0DX00', nic: 'vmxnet3', old: true },
  { id: 'elcapitan', label: 'OS X El Capitan 10.11', board: 'Mac-FFE5EF870D7BA81A', os: 'default', sizeMb: 480, mlb: '00000000000GQRX00', nic: 'vmxnet3', old: true },
  { id: 'yosemite', label: 'OS X Yosemite 10.10', board: 'Mac-E43C1C25D4880AD6', os: 'default', sizeMb: 510, mlb: '00000000000GDVW00', nic: 'e1000', cpu: 'penryn', old: true },
  { id: 'mavericks', label: 'OS X Mavericks 10.9', board: 'Mac-F60DEB81FF30ACF6', os: 'default', sizeMb: 490, mlb: '00000000000FNN100', nic: 'e1000', cpu: 'penryn', old: true },
  { id: 'mountainlion', label: 'OS X Mountain Lion 10.8', board: 'Mac-7DF2A3B5E5D671ED', os: 'default', sizeMb: 460, mlb: '00000000000F65100', nic: 'e1000', cpu: 'penryn', old: true },
  { id: 'lion', label: 'Mac OS X Lion 10.7', board: 'Mac-C3EC7CD22292981F', os: 'default', sizeMb: 460, mlb: '00000000000F0HM00', nic: 'e1000', cpu: 'penryn', old: true },
];
const MLB_ZERO = '00000000000000000';

// OpenCore boot disk of the OSX-KVM project (github.com/kholia/OSX-KVM) – a fixed commit, never "master"
const OPENCORE = {
  url: 'https://raw.githubusercontent.com/kholia/OSX-KVM/4c378a4b5e0b219783683012bec680325eb40719/OpenCore/OpenCore.qcow2',
  file: 'OpenCore-4c378a4b.qcow2',
  sha256: '6ed36c0c2a4206ccc695f6b1a734a1cc6f94d288b0517c705d351c63cb92a6f3',
  sizeMb: 19,
};

// The key the SMC of a Mac answers with – macOS does not start without it. Printed in Apple's own publications and
// part of QEMU's documentation of isa-applesmc.
const OSK = 'ourhardworkbythesewordsguardedpleasedontsteal(c)AppleComputerInc';
// A CPU macOS knows: Intel maker, no TSX; the hypervisor leaf tells macOS the clock speed instead of measuring it
const CPU = 'Skylake-Client,-hle,-rtm,kvm=on,vendor=GenuineIntel,+invtsc,vmware-cpuid-freq=on';

const CPU_PENRYN = 'Penryn,kvm=on,vendor=GenuineIntel,+invtsc,vmware-cpuid-freq=on,+ssse3,+sse4.2,+popcnt';

const UA = 'InternetRecovery/1.0';
const hex = (n) => crypto.randomBytes(n / 2).toString('hex').toUpperCase();

/** The version a new macOS VM gets when none is chosen: the newest one that was installed and run in a VM here. */
function defaultVersion(proven = []) { const v = all(); return v.find((x) => x.tested || proven.includes(x.id)) || v[0]; }
/** For the interface: newest first, the default marked – every version stays selectable. `proven`: installed on this PC. */
function list(proven = []) { const d = defaultVersion(proven); return all().map((v) => ({ id: v.id, label: v.label, sizeMb: v.sizeMb, tested: !!v.tested || proven.includes(v.id), here: proven.includes(v.id), old: !!v.old, recommended: v.id === d.id })); }
function get(id) { return all().find((v) => v.id === id) || null; }
/* Versions newer than the built-in ones (releases.js); the list never gets longer than 15 – the oldest leave it. */
let extra = [];
const numberOf = (v) => String(v.number || /(\d+(?:\.\d+)?)$/.exec(v.label)[1]).split('.').map(Number);
const newer = (a, b) => { const x = numberOf(a); const y = numberOf(b); return (x[0] - y[0] || (x[1] || 0) - (y[1] || 0)) > 0; };
/** Is this a version above every built-in one (and not one of them under its id)? */
function isNewer(v) { return !VERSIONS.some((x) => x.id === v.id) && newer(v, VERSIONS[0]); }
function setExtra(found) { extra = (found || []).filter((v) => v && /^[a-z0-9]{2,30}$/.test(v.id || '') && /^Mac-[0-9A-F]{16}$/.test(v.board || '') && /(\d+(?:\.\d+)?)$/.test(v.label || '') && isNewer(v)).sort((a, b) => (newer(a, b) ? -1 : 1)); }
function all() { return [...extra, ...VERSIONS].slice(0, 15); }
/** '26.7.3' → the id of that version ('tahoe'), or null. */
function idForRelease(release) {
  const [a, b] = String(release || '').split('.');
  const want = a === '10' ? `10.${b}` : a;
  const v = all().find((x) => numberOf(x).join('.') === want);
  return v ? v.id : null;
}
/** The virtual hardware this version of macOS has drivers for. */
function nicFor(id) { const v = get(id); return (v && v.nic) || 'virtio'; }
function cpuFor(id) { const v = get(id); return v && v.cpu === 'penryn' ? CPU_PENRYN : CPU; }

/** One HTTP(S) request → the response stream. Apple's recovery servers want these headers and nothing else. */
function request(url, { headers = {}, body = null, timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method: body == null ? 'GET' : 'POST', headers: { Host: u.hostname, Connection: 'close', 'User-Agent': UA, ...headers }, timeout }, resolve);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}
async function readText(res) { const c = []; for await (const d of res) c.push(d); return Buffer.concat(c).toString('utf8'); }

/** "AP: 041-1234\nAU: http://…\n…" → { AP, AU, … } */
function parseInfo(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) { const i = line.indexOf(': '); if (i > 0) out[line.slice(0, i)] = line.slice(i + 2).trim(); }
  return out;
}
/** Only Apple's own download servers, whatever the answer says. */
function appleUrl(u) {
  let x; try { x = new URL(u); } catch { x = null; }
  if (!x || !/^https?:$/.test(x.protocol) || !/(^|\.)apple\.com$/i.test(x.hostname)) throw new Error(U.T('Apple’s recovery server named an unexpected address.'));
  return x.toString();
}

/** Asks Apple's recovery server for the recovery image of a version. */
async function recoveryInfo(version, { request: rq = request } = {}) {
  const v = typeof version === 'string' ? get(version) : version;
  if (!v) throw U.fail(400, 'Unknown macOS version.');
  const s = await rq('http://osrecovery.apple.com/');
  await readText(s);
  const cookie = [].concat(s.headers['set-cookie'] || []).map((c) => String(c).split('; ')[0]).find((c) => c.startsWith('session='));
  if (!cookie) throw new Error(U.T('Apple’s recovery server did not answer as expected.'));
  const post = { cid: hex(16), sn: v.mlb || MLB_ZERO, bid: v.board, k: hex(64), fg: hex(64), os: v.os || 'default' };
  const body = Object.entries(post).map(([k, x]) => `${k}=${x}`).join('\n');
  const r = await rq('http://osrecovery.apple.com/InstallationPayload/RecoveryImage', { headers: { Cookie: cookie, 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body) }, body });
  const text = await readText(r);
  if (r.statusCode !== 200) throw new Error(U.T('Apple’s recovery server answered with an error ({code}).', { code: r.statusCode }));
  const i = parseInfo(text);
  for (const k of ['AP', 'AU', 'AT', 'CU', 'CT']) if (!i[k]) throw new Error(U.T('Apple’s recovery server did not answer as expected.'));
  return { product: i.AP, url: appleUrl(i.AU), token: i.AT, chunkUrl: appleUrl(i.CU), chunkToken: i.CT };
}

async function save(url, token, dest, { request: rq = request, onProgress = null } = {}) {
  const res = await rq(url, { headers: { Cookie: `AssetToken=${token}` }, timeout: 60000 });
  if (res.statusCode !== 200) { res.resume(); throw new Error(U.T('Download from Apple failed ({code}).', { code: res.statusCode })); }
  const total = Number(res.headers['content-length'] || 0);
  let got = 0;
  const out = fs.createWriteStream(dest);
  res.on('data', (d) => { got += d.length; if (onProgress) onProgress(got, total); });
  await new Promise((resolve, reject) => { res.pipe(out); out.on('finish', resolve); out.on('error', reject); res.on('error', reject); });
  if (total && got !== total) throw new Error(U.T('The download from Apple broke off – please try again.'));
  return got;
}

/* ---- Chunk list: "CNKL" header (0x24 bytes), then (size, sha256) per chunk, then Apple's RSA signature ---- */
// Apple's public key for chunk lists (the same one OpenCore's macrecovery checks against)
const APPLE_KEY = BigInt('0xC3E748CAD9CD384329E10E25A91E43E1A762FF529ADE578C935BDDF9B13F2179D4855E6FC89E9E29CA12517D17DFA1EDCE0BEBF0EA7B461FFE61D94E2BDF72C196F89ACD3536B644064014DAE25A15DB6BB0852ECBD120916318D1CCDEA3C84C92ED743FC176D0BACA920D3FCF3158AFF731F88CE0623182A8ED67E650515F75745909F07D415F55FC15A35654D118C55A462D37A3ACDA08612F3F3F6571761EFCCBCC299AEE99B3A4FD6212CCFFF5EF37A2C334E871191F7E1C31960E010A54E86FA3F62E6D6905E1CD57732410A3EB0C6B4DEFDABE9F59BF1618758C751CD56CEF851D1C0EAA1C558E37AC108DA9089863D20E2E7E4BF475EC66FE6B3EFDCF');
function modPow(base, exp, mod) { let r = 1n; let b = base % mod; let e = exp; while (e > 0n) { if (e & 1n) r = (r * b) % mod; b = (b * b) % mod; e >>= 1n; } return r; }

/** Checks the chunk list itself (structure and Apple's signature) → [{ size, hash }]. `key` only for the tests. */
function parseChunklist(buf, { key = APPLE_KEY } = {}) {
  const bad = () => new Error(U.T('Apple’s chunk list is damaged or not signed by Apple.'));
  if (!Buffer.isBuffer(buf) || buf.length < 0x24 || buf.subarray(0, 4).toString('latin1') !== 'CNKL') throw bad();
  const headerSize = buf.readUInt32LE(4); const fileVersion = buf[8]; const chunkMethod = buf[9]; const sigMethod = buf[10];
  const count = Number(buf.readBigUInt64LE(12)); const chunkOffset = Number(buf.readBigUInt64LE(20)); const sigOffset = Number(buf.readBigUInt64LE(28));
  if (headerSize !== 0x24 || fileVersion !== 1 || chunkMethod !== 1 || sigMethod !== 1 || !(count > 0 && count < 1e6) || chunkOffset !== 0x24 || sigOffset !== 0x24 + count * 0x24 || buf.length !== sigOffset + 256) throw bad();
  const digest = crypto.createHash('sha256').update(buf.subarray(0, sigOffset)).digest('hex');
  const sig = BigInt(`0x${Buffer.from(buf.subarray(sigOffset)).reverse().toString('hex')}`); // little endian
  const want = BigInt(`0x1${'f'.repeat(404)}003031300d060960864801650304020105000420${digest}`); // PKCS#1 v1.5, SHA-256
  if (modPow(sig, 0x10001n, key) !== want) throw bad();
  const chunks = [];
  for (let i = 0; i < count; i++) { const o = 0x24 + i * 0x24; chunks.push({ size: buf.readUInt32LE(o), hash: buf.subarray(o + 4, o + 0x24) }); }
  return chunks;
}

/** Every chunk of the image against the chunk list. */
function verifyImage(file, chunks) {
  const bad = () => new Error(U.T('The download is damaged (checksum does not match) – please try again.'));
  const fd = fs.openSync(file, 'r');
  try {
    let pos = 0;
    for (const c of chunks) {
      const b = Buffer.alloc(c.size);
      if (fs.readSync(fd, b, 0, c.size, pos) !== c.size) throw bad();
      if (!crypto.createHash('sha256').update(b).digest().equals(c.hash)) throw bad();
      pos += c.size;
    }
    if (pos !== fs.fstatSync(fd).size) throw bad();
  } finally { fs.closeSync(fd); }
  return true;
}

/**
 * The recovery image of a version in `dir` (the image cache): downloaded once, checked, kept for later VMs. Apple
 * names a new product number when the image changes – then it is fetched again.
 */
async function fetchRecovery(version, dir, { request: rq = request, onProgress = null, log = () => {}, key = APPLE_KEY } = {}) {
  const v = typeof version === 'string' ? get(version) : version;
  if (!v) throw U.fail(400, 'Unknown macOS version.');
  const dest = path.join(dir, `macos-${v.id}-BaseSystem.dmg`);
  const metaFile = `${dest}.json`;
  let known = null; try { known = JSON.parse(fs.readFileSync(metaFile, 'utf8')); } catch { known = null; }
  let info;
  try { info = await recoveryInfo(v, { request: rq }); } catch (e) {
    if (known && fs.existsSync(dest)) { log(U.T('Apple’s recovery server is not reachable – using the image from the cache.')); return dest; }
    throw e;
  }
  if (known && known.product === info.product && fs.existsSync(dest)) { log(U.T('Using the image from the cache: {file}', { file: path.basename(dest) })); return dest; }
  fs.mkdirSync(dir, { recursive: true });
  const part = `${dest}.part`;
  const cnk = `${dest}.chunklist`;
  try {
    await save(info.chunkUrl, info.chunkToken, cnk, { request: rq });
    const chunks = parseChunklist(fs.readFileSync(cnk), { key });
    await save(info.url, info.token, part, { request: rq, onProgress });
    verifyImage(part, chunks);
    fs.rmSync(dest, { force: true });
    fs.renameSync(part, dest);
    fs.writeFileSync(metaFile, `${JSON.stringify({ id: `macos-${v.id}`, label: `${v.label} (Recovery)`, product: info.product, url: info.url, t: Date.now() }, null, 2)}\n`);
  } finally {
    fs.rmSync(part, { force: true });
    fs.rmSync(cnk, { force: true });
  }
  return dest;
}

/**
 * How far the installer is, measured from outside: Apple's installer shows a remaining time that jumps with the speed
 * of the line, and macOS has no guest agent to ask. What QEMU knows is how much the guest wrote to its disks since it
 * started. Until its first restart the installer downloads macOS (18 GB for Sequoia) and unpacks it next to that – it
 * wrote about 31 GB by then in the test run. `total` = that amount, known only for versions that were installed here, `rate` = bytes per second over the last minute.
 *   phase 'waiting'  – nothing written yet (recovery, Disk Utility)
 *         'download' – loading and preparing, up to the first restart: percent, rate and the time left
 *         'install'  – past that amount; the restarts and the rest cannot be measured from outside
 */
function installProgress({ written = 0, total = null, rate = null } = {}) {
  const w = Math.max(0, Number(written) || 0);
  const r = rate != null && rate > 0 ? Math.round(rate) : null;
  if (w < 64 * 2 ** 20) return { active: true, phase: 'waiting', written: w, total, percent: 0, rate: null, etaSec: null };
  if (!total) return { active: true, phase: 'download', written: w, total: null, percent: null, rate: r, etaSec: null };
  if (w >= total) return { active: true, phase: 'install', written: w, total, percent: 100, rate: r, etaSec: null };
  // a line that almost stands still gives no honest time
  const eta = r && r >= 50 * 1024 ? Math.round((total - w) / r) : null;
  return { active: true, phase: 'download', written: w, total, percent: Math.min(99, Math.floor((w / total) * 100)), rate: r, etaSec: eta };
}

/*
 * Shutting macOS down from outside. There is no guest agent for macOS, and it does not answer the ACPI power button in
 * this VM (tried on Sequoia: nothing happens, with "Sleep On Power Button" and with PowerButtonSleepsSystem off – and
 * the login window took no password afterwards). So macOS gets a service of its own: launchd listens on a port and
 * starts a one-line script for every connection ("down" → shutdown, anything else → its name). QEMU forwards a port of
 * this PC (127.0.0.1 only) to it. Tried live: "down" → SHUTDOWN (guest-shutdown) after 6 seconds.
 */
const HELPER_PORT = 47800;
const HELPER_PLIST = '/Library/LaunchDaemons/app.hostwerk.shutdown.plist';
const HELPER_SCRIPT = 'read l; case $l in down) echo ok; /sbin/shutdown -h now;; *) echo hostwerk $(sw_vers -productVersion);; esac';
/** The property list of the service – without quotes, so that it fits into one command line. */
function helperPlist() {
  return `<plist><dict><key>Label</key><string>app.hostwerk.shutdown</string><key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>${HELPER_SCRIPT}</string></array><key>inetdCompatibility</key><dict><key>Wait</key><false/></dict><key>Sockets</key><dict><key>Listeners</key><dict><key>SockServiceName</key><string>${HELPER_PORT}</string><key>SockFamily</key><string>IPv4</string></dict></dict></dict></plist>`;
}
/** One line for the Terminal of macOS that installs the service (asks for the password of the Mac user). */
function helperCommand() {
  return `sudo sh -c 'printf %s "${helperPlist().replace(/\$/g, '\\$')}" > ${HELPER_PLIST}; launchctl bootout system ${HELPER_PLIST} 2>/dev/null; launchctl bootstrap system ${HELPER_PLIST}'`;
}

module.exports = { setExtra, isNewer, idForRelease, nicFor, cpuFor, HELPER_PORT, HELPER_PLIST, helperPlist, helperCommand, defaultVersion, installProgress, VERSIONS, OPENCORE, OSK, CPU, list, get, request, parseInfo, appleUrl, recoveryInfo, parseChunklist, verifyImage, fetchRecovery, modPow, APPLE_KEY };
