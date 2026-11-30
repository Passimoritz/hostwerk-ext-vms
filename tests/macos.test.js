'use strict';
/*
 * macOS guests: the VM description, the QEMU command line, WSL as the place QEMU runs in (paths, start script, what
 * wsl.exe answers), Apple's recovery protocol with a fake server (answers, chunk list with a signature, damaged
 * downloads, the cache) and the manager creating a macOS VM with fakes. No program runs, nothing is downloaded.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const S = require('../server/spec');
const { buildArgs, cpuFor } = require('../server/qemu-args');
const W = require('../server/wsl');
const M = require('../server/macos');
const { VmManager } = require('../server/manager');

const HOST = { cpus: 8, memoryMb: 16384 };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hw-vms-mac-'));
const macVm = (over = {}) => S.cleanVm({ id: 'mac', name: 'Mac', osType: 'macos', macos: { version: 'sequoia', opencore: 'opencore.qcow2', recovery: 'recovery.qcow2' }, disks: [{ id: 'disk0', file: 'disk0.qcow2', bus: 'sata', format: 'qcow2' }], ...over }, { host: HOST });

/* ---------------- spec ---------------- */
test('macos spec: defaults, what macOS has drivers for, and what is refused', () => {
  const v = macVm();
  assert.equal(v.firmware, 'uefi'); assert.equal(v.vga, 'vmware'); assert.equal(v.net.model, 'virtio'); assert.equal(v.cpus, 4); assert.equal(v.memoryMb, 8192);
  assert.deepEqual(v.macos, { version: 'sequoia', opencore: 'opencore.qcow2', recovery: 'recovery.qcow2' });
  // settings macOS cannot use are put right instead of stored
  const w = macVm({ firmware: 'bios', vga: 'qxl', sound: true, display: 'window', net: { model: 'e1000e' } });
  assert.equal(w.firmware, 'uefi'); assert.equal(w.vga, 'vmware'); assert.equal(w.sound, false); assert.equal(w.display, 'web'); assert.equal(w.net.model, 'virtio');
  assert.throws(() => macVm({ memoryMb: 2048 }), /4096/);
  assert.throws(() => macVm({ arch: 'aarch64' }), /Apple hardware/);
  assert.throws(() => macVm({ net: { mode: 'bridge', tap: 'tap0' } }), /bridge/);
  assert.throws(() => macVm({ nets: [{ net: 'lab' }] }), /Internal networks/);
  // file names inside the VM folder only
  assert.equal(macVm({ macos: { version: 'x', opencore: '..\\evil.qcow2', recovery: '/etc/passwd' } }).macos.opencore, 'opencore.qcow2');
  assert.equal(macVm({ macos: { version: 'x', opencore: 'opencore.qcow2', recovery: '/etc/passwd' } }).macos.recovery, null);
  // the stored description wins on updates; other systems carry no macOS field
  const upd = S.cleanVm({ cpus: 2, macos: { opencore: 'other.qcow2' } }, { prev: v, host: HOST });
  assert.equal(upd.macos.opencore, 'opencore.qcow2'); assert.equal(upd.cpus, 2);
  assert.equal(S.cleanVm({ id: 'l', name: 'Linux', macos: { opencore: 'x.qcow2' } }, { host: HOST }).macos, undefined);
  // boot disk, installer and CD drive take three of the six SATA ports
  const disks = (n) => [...Array(n).keys()].map((i) => ({ id: `disk${i}`, file: `disk${i}.qcow2`, bus: 'sata' }));
  assert.equal(macVm({ disks: disks(3) }).disks.length, 3);
  assert.throws(() => macVm({ disks: disks(4) }), /SATA/);
});

/* ---------------- QEMU command line ---------------- */
test('macos args: OpenCore first, Apple SMC, Intel CPU, USB keyboard, installer disk – and only with KVM', () => {
  const a = buildArgs(macVm(), { dir: '/vms/mac', accel: ['kvm', 'tcg'], firmware: { code: '/fw/code.fd' }, ports: { qmp: 47100, qga: 47101, serial: 47102, vnc: 5901 }, platform: 'linux' });
  const s = a.join(' ');
  assert.match(s, /-cpu Skylake-Client,-hle,-rtm,kvm=on,vendor=GenuineIntel,\+invtsc,vmware-cpuid-freq=on/);
  assert.match(s, /-smp 4,sockets=1,cores=4,threads=1/);
  assert.match(s, /-device isa-applesmc,osk=\S+ -smbios type=2/);
  assert.match(s, /-device ide-hd,drive=opencore,bus=ide\.0,bootindex=0,model=Hostwerk Boot /);
  assert.match(s, /-device ide-hd,drive=disk0,bus=ide\.1,bootindex=1/);
  assert.match(s, /-device ide-hd,drive=recovery,bus=ide\.2,model=macOS Installer /); // own names in Disk Utility – only the disk to erase is a "QEMU HARDDISK"
  assert.ok(!/drive=disk0,[^ ]*model=/.test(s));
  assert.match(s, /-device ide-cd,id=cdrom0,drive=cd0,bus=ide\.3/);
  assert.match(s, /-vga vmware/); assert.match(s, /-device usb-kbd,id=kbd0,bus=xhci\.0/); assert.match(s, /virtio-net-pci/);
  assert.ok(!/guest_agent|vdagent|ich9-intel-hda|-no-reboot/.test(s), 'no agent, no sound, no -no-reboot');
  assert.equal(cpuFor(['kvm'], { osType: 'macos' }), M.CPU);
  // installed: the installer disk is gone, the CD drive moves up
  const done = buildArgs(macVm({ macos: { version: 'sequoia', opencore: 'opencore.qcow2', recovery: null } }), { dir: '/vms/mac', accel: ['kvm'], firmware: { code: '/fw/code.fd' }, ports: { qmp: 1 } }).join(' ');
  assert.ok(!/drive=recovery/.test(done)); assert.match(done, /id=cdrom0,drive=cd0,bus=ide\.2/);
  // three disks fit next to boot disk, installer and CD drive
  const three = buildArgs(macVm({ disks: [0, 1, 2].map((i) => ({ id: `disk${i}`, file: `disk${i}.qcow2`, bus: 'sata' })) }), { dir: '/vms/mac', accel: ['kvm'], firmware: { code: '/fw/code.fd' }, ports: { qmp: 1 } }).join(' ');
  assert.match(three, /drive=recovery,bus=ide\.4/); assert.match(three, /drive=cd0,bus=ide\.5/);
  for (const accel of [['whpx,kernel-irqchip=off', 'tcg'], ['hvf'], ['tcg']]) assert.throws(() => buildArgs(macVm(), { dir: '/vms/mac', accel, firmware: { code: '/fw/code.fd' }, ports: { qmp: 1 } }), /KVM/);
  assert.throws(() => buildArgs({ ...macVm(), macos: null }, { dir: '/vms/mac', accel: ['kvm'], firmware: { code: '/fw/code.fd' }, ports: { qmp: 1 } }), /OpenCore/);
});

test('macos args through WSL: every file path as QEMU inside WSL sees it', () => {
  const vm = { ...macVm(), cdrom: 'D:\\ISOs\\tools.iso' };
  const s = buildArgs(vm, { dir: 'C:\\Hostwerk\\vms\\mac', accel: ['kvm'], firmware: { code: W.FIRMWARE_CODE }, ports: { qmp: 47100, serial: 47102 }, platform: 'linux', mapPath: W.toWslPath }).join(' ');
  assert.match(s, /unit=0,readonly=on,file=\/usr\/share\/qemu\/edk2-x86_64-code\.fd/); // QEMU's own firmware inside WSL – not mapped
  for (const f of ['vars.fd', 'opencore.qcow2', 'disk0.qcow2', 'recovery.qcow2', 'serial.log', 'qemu.pid']) assert.ok(s.includes(`/mnt/c/Hostwerk/vms/mac/${f}`), f);
  assert.ok(s.includes('file=/mnt/d/ISOs/tools.iso'));
  assert.ok(!/[A-Z]:\\/.test(s), 'no Windows path left');
});

/* ---------------- WSL ---------------- */
test('wsl: paths, shell words, what wsl.exe prints', () => {
  assert.equal(W.toWslPath('C:\\Users\\me\\Hostwerk\\vms\\mac'), '/mnt/c/Users/me/Hostwerk/vms/mac');
  assert.equal(W.toWslPath('d:/vm dir/a b.qcow2'), '/mnt/d/vm dir/a b.qcow2');
  assert.equal(W.toWslPath('E:\\'), '/mnt/e');
  assert.equal(W.toWslPath('/usr/share/qemu/x.fd'), '/usr/share/qemu/x.fd');
  assert.throws(() => W.toWslPath('\\\\server\\share\\vm'), /WSL/);
  assert.equal(W.shq("it's"), "'it'\\''s'");
  const utf16 = (t) => Buffer.from(t, 'utf16le').toString('utf8'); // what Node reads from wsl.exe as UTF-8
  assert.deepEqual(W.parseDistros(utf16('Ubuntu\r\nhostwerk-vms\r\n\r\n')), ['Ubuntu', 'hostwerk-vms']);
  assert.deepEqual(W.parseProbe('QEMU emulator version 11.0.3\nKVM=1\nFW=1\nMEM=15945596\n'), { qemu: '11.0.3', kvm: true, firmware: true, memoryMb: 15572 });
  assert.deepEqual(W.parseProbe('MEM=8000000\n'), { qemu: null, kvm: false, firmware: false, memoryMb: 7813 });
  const sc = W.startScript(['-name', "guest=Mac's", '-device', 'isa-applesmc,osk=a(c)b', '-m', '8192']);
  assert.match(sc, /^#!\/bin\/sh\n/); assert.match(sc, /ignore_msrs/); assert.match(sc, /\nexport PATH=/);
  assert.ok(sc.includes("exec qemu-system-x86_64 '-name' 'guest=Mac'\\''s' '-device' 'isa-applesmc,osk=a(c)b' '-m' '8192'\n"));
});

test('wsl: info from wsl.exe – no WSL, no distribution, half set up, ready – and the launch command', async () => {
  const fake = (answers) => { const calls = []; return { calls, run: async (cmd, args) => { calls.push(args.join(' ')); for (const [re, r] of answers) if (re.test(args.join(' '))) return { code: 0, stdout: '', stderr: '', ...r }; return { code: 1, stdout: '', stderr: 'unexpected' }; } }; };
  assert.equal((await new W.WslHost({ platform: 'linux', run: async () => { throw new Error('must not run'); } }).info()).supported, false);
  assert.equal((await new W.WslHost({ platform: 'win32', run: fake([[/^-l -q$/, { code: -1, stderr: 'spawn wsl.exe ENOENT' }]]).run }).info()).note, 'no-wsl');
  assert.equal((await new W.WslHost({ platform: 'win32', run: fake([[/^-l -q$/, { stdout: 'Ubuntu\n' }]]).run }).info()).note, 'no-distro');
  const half = await new W.WslHost({ platform: 'win32', run: fake([[/^-l -q$/, { stdout: 'hostwerk-vms\n' }], [/-e sh -c/, { stdout: 'KVM=1\nMEM=16000000\n' }]]).run }).info();
  assert.equal(half.ready, false); assert.equal(half.note, 'no-qemu'); assert.equal(half.kvm, true);
  const f = fake([[/^-l -q$/, { stdout: 'hostwerk-vms\n' }], [/-e sh -c/, { stdout: 'QEMU emulator version 11.0.3\nKVM=1\nFW=1\nMEM=16000000\n' }]]);
  const w = new W.WslHost({ platform: 'win32', run: f.run });
  const i = await w.info();
  assert.equal(i.ready, true); assert.equal(i.qemu, '11.0.3'); assert.deepEqual(i.firmware, { code: W.FIRMWARE_CODE }); assert.equal(i.memoryMb, 15625);
  await w.info(); assert.equal(f.calls.length, 2, 'cached');
  assert.match(f.calls[1], /^-d hostwerk-vms -u root -e sh -c /);
  const dir = tmp();
  const l = w.launch(['-m', '8192'], dir);
  assert.equal(l.cmd, 'wsl.exe');
  assert.deepEqual(l.args.slice(0, 6), ['-d', 'hostwerk-vms', '-u', 'root', '-e', 'sh']);
  assert.ok(fs.readFileSync(path.join(dir, 'qemu-start.sh'), 'utf8').includes("exec qemu-system-x86_64 '-m' '8192'"));
});

test('wsl: setup imports the distribution once, installs QEMU, and says clearly what is missing', async () => {
  const state = { distro: false, qemu: false, kvm: true };
  const calls = [];
  const run = async (cmd, args) => {
    const a = args.join(' '); calls.push(a);
    if (a === '-l -q') return { code: 0, stdout: state.distro ? 'hostwerk-vms\n' : '', stderr: '' };
    if (/^--import hostwerk-vms /.test(a)) { state.distro = true; return { code: 0, stdout: '', stderr: '' }; }
    if (/apk add --no-cache qemu-system-x86_64 qemu-img ovmf/.test(a)) { state.qemu = true; return { code: 0, stdout: 'OK', stderr: '' }; }
    if (/-e sh -c/.test(a)) return { code: 0, stdout: `${state.qemu ? 'QEMU emulator version 11.0.3\nFW=1\n' : ''}${state.kvm ? 'KVM=1\n' : ''}MEM=16000000\n`, stderr: '' };
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  const dir = path.join(tmp(), '.wsl');
  const w = new W.WslHost({ platform: 'win32', run });
  const i = await w.setup({ tar: 'C:\\img\\alpine.tar.gz', dir });
  assert.equal(i.ready, true);
  assert.ok(calls.some((c) => c === `--import hostwerk-vms ${dir} C:\\img\\alpine.tar.gz --version 2`));
  // again: nothing is imported a second time
  calls.length = 0;
  await w.setup({ tar: 'x', dir });
  assert.ok(!calls.some((c) => /--import/.test(c)));
  // no KVM in WSL → a message that says what to switch on
  state.kvm = false;
  await assert.rejects(() => w.setup({ tar: 'x', dir }), /KVM/);
  // no WSL at all
  await assert.rejects(() => new W.WslHost({ platform: 'win32', run: async () => ({ code: -1, stdout: '', stderr: 'ENOENT' }) }).setup({ tar: 'x', dir }), /wsl --install/);
});

/* ---------------- Apple's recovery protocol ---------------- */
const KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KEY = BigInt(`0x${Buffer.from(KEYS.publicKey.export({ format: 'jwk' }).n, 'base64url').toString('hex')}`);
/** A chunk list like Apple's for `image`, signed with the test key. */
function chunklist(image, { chunk = 1000, key = KEYS.privateKey } = {}) {
  const parts = [];
  for (let o = 0; o < image.length; o += chunk) parts.push(image.subarray(o, Math.min(image.length, o + chunk)));
  const head = Buffer.alloc(0x24);
  head.write('CNKL', 0, 'latin1'); head.writeUInt32LE(0x24, 4); head[8] = 1; head[9] = 1; head[10] = 1;
  head.writeBigUInt64LE(BigInt(parts.length), 12); head.writeBigUInt64LE(0x24n, 20); head.writeBigUInt64LE(BigInt(0x24 + parts.length * 0x24), 28);
  const body = Buffer.concat([head, ...parts.map((p) => { const b = Buffer.alloc(0x24); b.writeUInt32LE(p.length, 0); crypto.createHash('sha256').update(p).digest().copy(b, 4); return b; })]);
  const sig = crypto.sign('sha256', body, { key, padding: crypto.constants.RSA_PKCS1_PADDING });
  return Buffer.concat([body, Buffer.from(sig).reverse()]); // the signature is stored little endian
}
/** Apple's recovery servers: session cookie, the image info, the two downloads (asked for with their tokens). */
function fakeApple({ image, list, product = '041-1111', status = 200, imageUrl = 'http://oscdn.apple.com/x/BaseSystem.dmg', down = false } = {}) {
  const seen = [];
  const res = (statusCode, body, headers = {}) => Object.assign(Readable.from([Buffer.isBuffer(body) ? body : Buffer.from(body)]), { statusCode, headers: { 'content-length': String(Buffer.byteLength(body)), ...headers } });
  const request = async (url, o = {}) => {
    seen.push({ url, headers: o.headers || {}, body: o.body || null });
    if (down) throw new Error('getaddrinfo ENOTFOUND osrecovery.apple.com');
    if (url === 'http://osrecovery.apple.com/') return res(200, '', { 'set-cookie': ['session=abc123; path=/'] });
    if (/RecoveryImage$/.test(url)) return res(status, `AP: ${product}\nAU: ${imageUrl}\nAH: 00\nAT: imgtoken\nCU: http://oscdn.apple.com/x/BaseSystem.chunklist\nCH: 00\nCT: cnktoken\n`);
    if (/chunklist$/.test(url)) return res(200, list);
    if (/BaseSystem\.dmg$/.test(url)) return res(200, image);
    return res(404, 'nope');
  };
  return { request, seen };
}

test('macos recovery: the request Apple gets, and answers that are not trusted blindly', async () => {
  const image = crypto.randomBytes(2500);
  const a = fakeApple({ image, list: chunklist(image) });
  const info = await M.recoveryInfo('sequoia', { request: a.request });
  assert.deepEqual(info, { product: '041-1111', url: 'http://oscdn.apple.com/x/BaseSystem.dmg', token: 'imgtoken', chunkUrl: 'http://oscdn.apple.com/x/BaseSystem.chunklist', chunkToken: 'cnktoken' });
  const post = a.seen[1];
  assert.equal(post.headers.Cookie, 'session=abc123');
  const fields = Object.fromEntries(post.body.split('\n').map((l) => l.split('=')));
  assert.equal(fields.bid, 'Mac-7BA5B2D9E42DDD94'); assert.equal(fields.sn, '00000000000000000'); assert.equal(fields.os, 'default');
  assert.match(fields.cid, /^[0-9A-F]{16}$/); assert.match(fields.k, /^[0-9A-F]{64}$/); assert.match(fields.fg, /^[0-9A-F]{64}$/);
  // Tahoe asks for the latest system of its board
  const t = fakeApple({ image, list: chunklist(image) });
  await M.recoveryInfo('tahoe', { request: t.request });
  assert.match(t.seen[1].body, /bid=Mac-CFF7D910A743CAAF/); assert.match(t.seen[1].body, /os=latest/);
  await assert.rejects(() => M.recoveryInfo('golden-gate', { request: a.request }), /Unknown macOS version/);
  await assert.rejects(() => M.recoveryInfo('sequoia', { request: fakeApple({ image, list: Buffer.alloc(0), status: 500 }).request }), /error \(500\)/);
  // a download address outside apple.com is refused
  await assert.rejects(() => M.recoveryInfo('sequoia', { request: fakeApple({ image, list: Buffer.alloc(0), imageUrl: 'http://evil.example/BaseSystem.dmg' }).request }), /unexpected address/);
  assert.throws(() => M.appleUrl('http://apple.com.evil.example/x'), /unexpected address/);
  assert.equal(M.appleUrl('https://oscdn.apple.com/a/b.dmg'), 'https://oscdn.apple.com/a/b.dmg');
  assert.deepEqual(M.list().map((v) => v.id), M.VERSIONS.map((v) => v.id));
});

test('macos recovery: chunk list signature and every chunk of the image are checked', () => {
  const image = crypto.randomBytes(2500);
  const list = chunklist(image);
  const chunks = M.parseChunklist(list, { key: TEST_KEY });
  assert.deepEqual(chunks.map((c) => c.size), [1000, 1000, 500]);
  // signed by somebody else, or changed after signing
  assert.throws(() => M.parseChunklist(list), /not signed by Apple/); // Apple's real key
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => M.parseChunklist(chunklist(image, { key: other.privateKey }), { key: TEST_KEY }), /not signed by Apple/);
  const changed = Buffer.from(list); changed[0x30] ^= 1;
  assert.throws(() => M.parseChunklist(changed, { key: TEST_KEY }), /not signed by Apple/);
  assert.throws(() => M.parseChunklist(list.subarray(0, list.length - 1), { key: TEST_KEY }), /damaged/);
  assert.throws(() => M.parseChunklist(Buffer.from('nope'), { key: TEST_KEY }), /damaged/);
  const dir = tmp();
  const f = path.join(dir, 'img');
  fs.writeFileSync(f, image);
  assert.equal(M.verifyImage(f, chunks), true);
  const bad = Buffer.from(image); bad[1500] ^= 1; fs.writeFileSync(f, bad);
  assert.throws(() => M.verifyImage(f, chunks), /damaged/);
  fs.writeFileSync(f, Buffer.concat([image, Buffer.from('x')])); // more than the chunk list covers
  assert.throws(() => M.verifyImage(f, chunks), /damaged/);
  fs.writeFileSync(f, image.subarray(0, 2000));
  assert.throws(() => M.verifyImage(f, chunks), /damaged/);
});

test('macos recovery: download once, keep it, fetch again when Apple names a new image', async () => {
  const dir = path.join(tmp(), '.images');
  const image = crypto.randomBytes(2500);
  const a = fakeApple({ image, list: chunklist(image) });
  const got = [];
  const f = await M.fetchRecovery('sequoia', dir, { request: a.request, key: TEST_KEY, onProgress: (n, total) => got.push([n, total]) });
  assert.equal(path.basename(f), 'macos-sequoia-BaseSystem.dmg');
  assert.ok(fs.readFileSync(f).equals(image));
  assert.deepEqual(got.at(-1), [2500, 2500]);
  assert.equal(JSON.parse(fs.readFileSync(`${f}.json`, 'utf8')).product, '041-1111');
  assert.equal(a.seen.find((s) => /dmg$/.test(s.url)).headers.Cookie, 'AssetToken=imgtoken');
  assert.equal(a.seen.find((s) => /chunklist$/.test(s.url)).headers.Cookie, 'AssetToken=cnktoken');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['macos-sequoia-BaseSystem.dmg', 'macos-sequoia-BaseSystem.dmg.json'], 'no temporary files left');
  // same product: from the cache; Apple not reachable: from the cache, too
  const again = fakeApple({ image, list: chunklist(image) });
  await M.fetchRecovery('sequoia', dir, { request: again.request, key: TEST_KEY });
  assert.ok(!again.seen.some((s) => /dmg$/.test(s.url)));
  assert.equal(await M.fetchRecovery('sequoia', dir, { request: fakeApple({ down: true }).request, key: TEST_KEY }), f);
  // a new product number: fetched again
  const image2 = crypto.randomBytes(1800);
  await M.fetchRecovery('sequoia', dir, { request: fakeApple({ image: image2, list: chunklist(image2), product: '041-2222' }).request, key: TEST_KEY });
  assert.ok(fs.readFileSync(f).equals(image2));
  // a damaged download leaves the good image where it is
  const image3 = crypto.randomBytes(1800);
  await assert.rejects(() => M.fetchRecovery('sequoia', dir, { request: fakeApple({ image: crypto.randomBytes(1800), list: chunklist(image3), product: '041-3333' }).request, key: TEST_KEY }), /damaged/);
  assert.ok(fs.readFileSync(f).equals(image2));
  assert.equal(fs.readdirSync(dir).length, 2);
  // nothing cached and Apple not reachable: the error
  await assert.rejects(() => M.fetchRecovery('sonoma', dir, { request: fakeApple({ down: true }).request, key: TEST_KEY }), /ENOTFOUND/);
});

/* ---------------- manager ---------------- */
function make({ platform = 'win32', wsl = undefined, accel = 'whpx' } = {}) {
  const root = tmp();
  const calls = [];
  const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  const qhost = {
    info: async () => ({ installed: true, accel, accelArgs: [accel, 'tcg'], platform, version: '11.1.0', firmware: null }),
    create: async (f, bytes) => { calls.push(['create', path.basename(f), bytes]); fs.writeFileSync(f, JSON.stringify({ size: bytes, backing: null, snaps: [] })); },
    convert: async (src, dest, o = {}) => { calls.push(['convert', path.basename(src), path.basename(dest), o.srcFormat || null, !!o.compress]); if (o.onProgress) o.onProgress(100); fs.writeFileSync(dest, JSON.stringify({ size: 3 * 2 ** 30, backing: null, snaps: [] })); },
    diskInfo: async (f) => { const d = rd(f); return { format: 'qcow2', virtualSize: d.size, actualSize: 1000, backing: d.backing, snapshots: [] }; },
  };
  const jobs = [];
  const runJob = (title, fn) => { const job = { id: crypto.randomUUID(), title, texts: [], progress() {}, status(t) { this.texts.push(t); }, log(l) { this.texts.push(l); } }; job.promise = Promise.resolve().then(() => fn(job)); jobs.push(job); return job; };
  const OC = Buffer.from('fake opencore');
  const TAR = Buffer.from('fake alpine');
  const downloads = [];
  const downloadFile = async (url, dest, o = {}) => {
    downloads.push(url);
    const body = /OpenCore/.test(url) ? OC : TAR;
    if (o.sha256 && crypto.createHash('sha256').update(body).digest('hex') !== o.sha256) throw new Error('sha256 mismatch');
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, body); return dest;
  };
  const fetchText = async (url) => { if (url.endsWith('latest-releases.yaml')) return `-\n  flavor: "alpine-minirootfs"\n  version: "3.24.4"\n  file: "alpine-minirootfs-3.24.4-x86_64.tar.gz"\n  sha256: "${crypto.createHash('sha256').update(TAR).digest('hex')}"\n`; throw new Error(`offline: ${url}`); };
  const image = crypto.randomBytes(2500);
  const apple = fakeApple({ image, list: chunklist(image) });
  const wslState = { ready: false, setups: [] };
  const fakeWsl = wsl === undefined ? {
    info: async () => ({ supported: true, wsl: true, distro: wslState.ready, ready: wslState.ready, note: wslState.ready ? null : 'no-distro', memoryMb: 15000, firmware: wslState.ready ? { code: W.FIRMWARE_CODE } : null }),
    setup: async (o) => { wslState.setups.push(o); wslState.ready = true; },
  } : wsl;
  const m = new VmManager({ root, qhost, vbox: null, Proc: class {}, runJob, downloadFile, fetchText, broadcast: () => {}, host: HOST, platform, wsl: fakeWsl, macRequest: apple.request, macKey: TEST_KEY });
  return { m, root, calls, jobs, downloads, apple, wslState, OC };
}

test('macos manager: creating a macOS VM sets the engine up, fetches boot disk and installer, builds the disks', async (t) => {
  const real = { ...M.OPENCORE };
  const x = make();
  M.OPENCORE.sha256 = crypto.createHash('sha256').update(x.OC).digest('hex'); // the fake boot disk instead of the real one
  t.after(() => Object.assign(M.OPENCORE, real));
  const e0 = await x.m.engines();
  assert.equal(e0.macos.supported, true); assert.equal(e0.macos.via, 'wsl'); assert.equal(e0.macos.ready, false);
  assert.deepEqual(e0.macos.versions.map((v) => v.id).slice(0, 3), ['tahoe', 'sequoia', 'sonoma']);
  assert.equal(e0.macos.versions.length, 15);

  const job = x.m.create({ source: 'macos', version: 'sequoia', name: 'Mein Mac', osType: 'linux', firmware: 'bios', encrypt: false, nets: [{ net: 'lab' }] });
  await job.promise;
  const vm = x.m.get(job.vmId);
  assert.equal(vm.osType, 'macos'); assert.equal(vm.osLabel, 'macOS Sequoia 15'); assert.equal(vm.firmware, 'uefi'); assert.equal(vm.memoryMb, 8192);
  assert.deepEqual(vm.macos, { version: 'sequoia', opencore: 'opencore.qcow2', recovery: 'recovery.qcow2' });
  assert.deepEqual(vm.disks, [{ id: 'disk0', file: 'disk0.qcow2', bus: 'sata', format: 'qcow2' }]);
  assert.deepEqual(vm.net.forwards, [], 'no SSH forwarding by default'); assert.deepEqual(vm.nets, []);
  const dir = x.m.dirOf(vm.id);
  assert.ok(fs.readFileSync(path.join(dir, 'opencore.qcow2')).equals(x.OC));
  assert.deepEqual(x.calls, [['convert', 'macos-sequoia-BaseSystem.dmg', 'recovery.qcow2', 'dmg', true], ['create', 'disk0.qcow2', 80 * 2 ** 30]]);
  // the engine was set up once, from the checked Alpine archive, into <root>/.wsl
  assert.equal(x.wslState.setups.length, 1);
  assert.equal(path.basename(x.wslState.setups[0].tar), 'alpine-minirootfs-3.24.4-x86_64.tar.gz'); assert.equal(x.wslState.setups[0].dir, path.join(x.root, '.wsl'));
  assert.ok(x.downloads.some((u) => u === M.OPENCORE.url));
  assert.equal((await x.m.engines()).macos.ready, true);
  // the images show up in the image cache with readable names
  const cache = x.m.listImages();
  assert.ok(cache.some((c) => c.id === 'macos-sequoia') && cache.some((c) => c.id === 'opencore'));

  // a second VM: nothing is set up or downloaded again
  x.downloads.length = 0;
  const seen = x.apple.seen.length;
  const j2 = x.m.create({ source: 'macos', version: 'sequoia', name: 'Zweiter Mac', diskGb: 60, cpus: 2 });
  await j2.promise;
  assert.equal(x.wslState.setups.length, 1); assert.deepEqual(x.downloads, []);
  assert.ok(!x.apple.seen.slice(seen).some((s) => /dmg$/.test(s.url)), 'installer from the cache');

  // a copy brings boot disk and installer along
  const j3 = x.m.create({ source: 'clone', from: vm.id, name: 'Kopie' });
  await j3.promise;
  const copy = x.m.get(j3.vmId);
  assert.equal(copy.osType, 'macos'); assert.deepEqual(copy.macos, vm.macos);
  for (const f of ['opencore.qcow2', 'recovery.qcow2', 'disk0.qcow2']) assert.ok(fs.existsSync(path.join(x.m.dirOf(copy.id), f)), f);

  // installed: the installer disk leaves the VM
  const v = await x.m.removeMacInstaller(vm.id);
  assert.equal(v.macos.recovery, null); assert.ok(!fs.existsSync(path.join(dir, 'recovery.qcow2')));
  await assert.rejects(() => x.m.removeMacInstaller(vm.id), /no macOS installer/);
  const j4 = x.m.create({ source: 'clone', from: vm.id, name: 'Kopie 2' });
  await j4.promise;
  assert.equal(x.m.get(j4.vmId).macos.recovery, null);
});

test('macos manager: what is refused before anything is created', async () => {
  const x = make();
  assert.throws(() => x.m.create({ source: 'macos', version: 'golden-gate', name: 'a' }), /Unknown macOS version/);
  assert.throws(() => x.m.create({ source: 'macos', version: 'sequoia', name: 'a', memoryMb: 2048 }), /4096/);
  assert.throws(() => x.m.create({ source: 'macos', version: 'sequoia', name: 'a', diskGb: 20 }), /40 GB/);
  assert.throws(() => x.m.create({ source: 'macos', version: 'sequoia', name: 'a', encrypt: true }), /Encrypted/);
  assert.throws(() => x.m.create({ source: 'empty', osType: 'macos', name: 'a' }), /source “macOS”/);
  assert.equal(x.m.vms.size, 0);
  // a Mac as the host, a Linux PC without KVM, Windows without WSL
  assert.throws(() => make({ platform: 'darwin' }).m.create({ source: 'macos', version: 'sequoia', name: 'a' }), /Windows 11 \(WSL\) or Linux \(KVM\)/);
  assert.equal((await make({ platform: 'darwin' }).m.engines()).macos.supported, false);
  const lin = make({ platform: 'linux', accel: 'tcg', wsl: null });
  assert.deepEqual([(await lin.m.engines()).macos.via, (await lin.m.engines()).macos.ready], ['kvm', false]);
  await assert.rejects(() => lin.m.create({ source: 'macos', version: 'sequoia', name: 'a' }).promise, /KVM/);
  assert.equal(lin.m.vms.size, 0, 'a failed creation leaves no VM behind');
  assert.equal((await make({ platform: 'linux', accel: 'kvm', wsl: null }).m.engines()).macos.ready, true);
  const noWsl = make({ wsl: { info: async () => ({ supported: true, wsl: false, distro: false, ready: false, note: 'no-wsl', memoryMb: null }) } });
  await assert.rejects(() => noWsl.m.create({ source: 'macos', version: 'sequoia', name: 'a' }).promise, /wsl --install/);
});

/* ---------------- installation progress ---------------- */
test('macos progress: phases, percent and time left from what the guest wrote', () => {
  const GB = 2 ** 30; const MB = 2 ** 20;
  assert.equal(M.installProgress({ written: 10 * MB, total: 15 * GB }).phase, 'waiting');
  const d = M.installProgress({ written: 6 * GB, total: 15 * GB, rate: 5 * MB });
  assert.deepEqual([d.phase, d.percent, d.etaSec], ['download', 40, Math.round((9 * GB) / (5 * MB))]);
  // a line that almost stands still, or no rate yet: no time is claimed
  assert.equal(M.installProgress({ written: 6 * GB, total: 15 * GB, rate: 1000 }).etaSec, null);
  assert.equal(M.installProgress({ written: 6 * GB, total: 15 * GB }).etaSec, null);
  assert.equal(M.installProgress({ written: 14.99 * GB, total: 15 * GB, rate: MB }).percent, 99);
  const i = M.installProgress({ written: 16 * GB, total: 15 * GB, rate: MB });
  assert.deepEqual([i.phase, i.percent, i.etaSec], ['install', 100, null]);
  // a version without a known size: bytes and rate only
  const u = M.installProgress({ written: 6 * GB, rate: MB });
  assert.deepEqual([u.phase, u.percent, u.etaSec], ['download', null, null]);
  assert.equal(M.get('sequoia').prepareGb, 31); // measured; versions not installed here show bytes and rate only
});

test('macos progress: the manager measures the rate over the last minute and starts again with QEMU', async () => {
  const x = make();
  const GB = 2 ** 30; const MB = 2 ** 20;
  const vm = S.cleanVm({ id: 'mac', name: 'Mac', osType: 'macos', macos: { version: 'sequoia', opencore: 'opencore.qcow2', recovery: 'recovery.qcow2' }, disks: [{ id: 'disk0', file: 'disk0.qcow2', bus: 'sata' }] }, { host: HOST });
  x.m.save(vm);
  assert.deepEqual(await x.m.macInstallProgress('mac'), { active: false }, 'not running');
  let written = 1 * GB; let running = true;
  x.m.runtimes.set('mac', { vm, isRunning: () => running, status: () => ({ state: 'running' }), diskStats: async () => ({ written, read: 0 }) });
  const t0 = 1e12;
  const a = await x.m.macInstallProgress('mac', t0);
  assert.deepEqual([a.phase, a.percent, a.rate, a.etaSec], ['download', 3, null, null], 'first sample: no rate yet');
  written += 100 * MB;
  const b = await x.m.macInstallProgress('mac', t0 + 20000);
  assert.equal(b.rate, 5 * MB); assert.equal(b.etaSec, Math.round((31 * GB - written) / (5 * MB)));
  // samples older than a minute fall out: the rate follows the line
  for (let s = 40; s <= 140; s += 20) { written += 20 * MB; await x.m.macInstallProgress('mac', t0 + s * 1000); }
  assert.equal((await x.m.macInstallProgress('mac', t0 + 141000)).rate, Math.round((40 * MB) / 41)); // oldest sample kept: 100 s
  // QEMU started again: its counter is back at zero – no negative rate
  written = 200 * MB;
  const c = await x.m.macInstallProgress('mac', t0 + 160000);
  assert.deepEqual([c.phase, c.rate], ['download', null]);
  // installer removed, VM off, another system
  running = false;
  assert.deepEqual(await x.m.macInstallProgress('mac', t0 + 170000), { active: false });
  x.m.save(S.cleanVm({ id: 'lin', name: 'Lin' }, { host: HOST }));
  await assert.rejects(() => x.m.macInstallProgress('lin'), /not a macOS VM/);
});

test('macos progress: bytes written come from QEMU’s block statistics of the VM’s own disks', async () => {
  const { Runtime } = require('../server/runtime');
  const vm = { id: 'mac', name: 'Mac', disks: [{ id: 'disk0' }, { id: 'disk1' }] };
  const rt = new Runtime(vm, { qhost: null, Proc: class {}, dir: tmp() });
  rt.proc = { isRunning: () => true };
  rt.qmp = { exec: async (cmd) => { assert.equal(cmd, 'query-blockstats'); return [{ device: 'opencore', stats: { wr_bytes: 999, rd_bytes: 5 } }, { device: 'disk0', stats: { wr_bytes: 1000, rd_bytes: 10 } }, { device: 'disk1', stats: { wr_bytes: 24, rd_bytes: 1 } }, { device: 'recovery', stats: { wr_bytes: 7, rd_bytes: 7 } }, { 'node-name': 'x' }]; } };
  assert.deepEqual(await rt.diskStats(), { written: 1024, read: 11 });
});

test('macos manager: a macOS VM that was moved here sets the engine up with its first start', async () => {
  const x = make();
  const vm = S.cleanVm({ id: 'mac', name: 'Mac', osType: 'macos', macos: { version: 'sequoia', opencore: 'opencore.qcow2', recovery: null }, disks: [{ id: 'disk0', file: 'disk0.qcow2', bus: 'sata' }] }, { host: HOST });
  x.m.save(vm);
  const started = [];
  x.m.runtimes.set('mac', { vm, isRunning: () => false, status: () => ({ state: 'stopped' }), start: async () => { started.push(x.wslState.ready); return { state: 'running' }; } });
  await x.m.start('mac');
  assert.equal(x.wslState.setups.length, 1); assert.deepEqual(started, [true], 'the engine was ready before QEMU was started');
  assert.equal(x.m.busy.has('mac'), false);
  await x.m.start('mac');
  assert.equal(x.wslState.setups.length, 1, 'only once');
});

test('wsl: CPU time and memory of QEMU from /proc – the load Hostwerk shows for a VM that runs inside WSL', async () => {
  const stat = '9 (qemu-system-x86) S 8 9 8 0 -1 4194560 2274000 0 12 0 150000 50000 0 0 20 0 9 0 2300 9300000000 2200000 18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 3 0 0 0 0 0';
  assert.deepEqual(W.parseProcStat(`${stat}\n2270000 2200000 3000 4000 0 2250000 0\n`), { ticks: 200000, rss: 2200000 * 4096 });
  assert.deepEqual(W.parseProcStat('16 (a (odd) name) R 1 1 1 0 -1 0 0 0 0 0 7 3 0 0 20 0 1 0 5 1 1\r\n10 20 3 4 0 5 0\r\n').ticks, 10); // brackets and spaces in the name
  assert.equal(W.parseProcStat('cat: /proc/9/stat: No such file or directory\n'), null);
  assert.equal(W.parseProcStat(''), null);
  // the runtime turns two samples into percent of this PC and keeps a history; nothing is waited for
  const { Runtime } = require('../server/runtime');
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'qemu.pid'), '9\n');
  let ticks = 1000; const asked = [];
  const wsl = { exec: async (argv) => { asked.push(argv.join(' ')); return { code: 0, stdout: `9 (qemu) S 8 9 8 0 -1 0 0 0 0 0 ${ticks} 0 0 0 20 0 9 0 1 1 1\n100 2048 0 0 0 0 0\n` }; } };
  const rt = new Runtime({ id: 'mac', name: 'Mac', disks: [] }, { qhost: null, Proc: class {}, dir, wsl });
  rt.proc = { isRunning: () => true, info: () => ({ state: 'running', pid: 4711, stats: { cpu: 0.1, memory: 20480 } }) };
  assert.equal(rt.status().wsl, undefined); assert.deepEqual(rt.status().stats, { cpu: 0.1, memory: 20480 }, 'a VM on this PC’s own QEMU keeps Hostwerk’s numbers');
  rt.viaWsl = true;
  assert.deepEqual(rt.status().stats, { cpu: 0, memory: 0 }, 'first call: asked, nothing known yet');
  await rt.wslSampling;
  assert.match(asked[0], /cat \/proc\/9\/stat \/proc\/9\/statm/);
  assert.deepEqual(rt.status().stats, { cpu: 0, memory: 2048 * 4096 });
  // one second later QEMU used 4 cores' worth of time
  rt.wslSample.at -= 6000; ticks += 4 * 100 * 6;
  rt.status(); await rt.wslSampling;
  const s = rt.status();
  assert.equal(s.wsl, true);
  const cores = os.cpus().length;
  assert.ok(Math.abs(s.stats.cpu - Math.min(100, 400 / cores)) < 100 / cores / 2, `cpu ${s.stats.cpu}`);
  assert.equal(rt.wslHistory.length, 2); assert.equal(asked.length, 2, 'at most one question every 5 s');
  rt.cleanup = Runtime.prototype.cleanup; rt.onChange = () => {}; rt.cleanup();
  assert.deepEqual(rt.wslHistory, []);
});

test('macos versions: newest first, the default is the newest one that ran in a VM, any version can be chosen', async () => {
  assert.equal(M.defaultVersion().id, 'sequoia');
  assert.deepEqual(M.list().slice(0, 3).map((v) => [v.id, v.recommended]), [['tahoe', false], ['sequoia', true], ['sonoma', false]]);
  assert.equal(M.list().length, 15);
  assert.equal(new Set(M.VERSIONS.map((v) => v.id)).size, 15);
  assert.equal(new Set(M.VERSIONS.map((v) => `${v.board}/${v.mlb || ''}/${v.os}`)).size, 15, 'every version asks Apple for something else');
  for (const v of M.VERSIONS) assert.match(v.mlb || '0'.repeat(17), /^[0-9A-Z]{17}$/);
  assert.deepEqual(['tahoe', 'bigsur', 'catalina', 'elcapitan', 'yosemite', 'lion', 'unknown'].map(M.nicFor), ['virtio', 'virtio', 'vmxnet3', 'vmxnet3', 'e1000', 'e1000', 'virtio']);
  assert.match(M.cpuFor('elcapitan'), /^Skylake-Client,/);
  assert.match(M.cpuFor('yosemite'), /^Penryn,.*vendor=GenuineIntel/);
  for (const [version, nic, cpu] of [['sequoia', 'virtio-net-pci', 'Skylake-Client'], ['mojave', 'vmxnet3', 'Skylake-Client'], ['mavericks', 'e1000-82545em', 'Penryn']]) {
    const a = buildArgs(macVm({ macos: { version, opencore: 'opencore.qcow2', recovery: null } }), { dir: '/vms/mac', accel: ['kvm'], firmware: { code: '/fw/code.fd' }, ports: { qmp: 1 } }).join(' ');
    assert.ok(a.includes(`${nic},netdev=n0`) && a.includes(`-cpu ${cpu},`), `${version}: ${nic} and ${cpu}`);
  }
  const x = make();
  const real = { ...M.OPENCORE }; M.OPENCORE.sha256 = crypto.createHash('sha256').update(x.OC).digest('hex');
  try {
    const a = x.m.create({ source: 'macos', name: 'Ohne Wahl' }); await a.promise;
    assert.equal(x.m.get(a.vmId).macos.version, 'sequoia'); assert.equal(x.m.get(a.vmId).osLabel, 'macOS Sequoia 15');
    const b = x.m.create({ source: 'macos', version: 'tahoe', name: 'Gewaehlt' }); await b.promise;
    assert.equal(x.m.get(b.vmId).macos.version, 'tahoe');
  } finally { Object.assign(M.OPENCORE, real); }
});

const MAC = require('../server/macos');

test('shutdown service: the port is forwarded for macOS only, and the install line is one typable command', () => {
  const ports = { qmp: 47100, qga: 47101, serial: 47102, vnc: 5901, mac: 47103 };
  const a = buildArgs(macVm(), { dir: '/vms/mac', accel: ['kvm'], firmware: { code: '/fw/code.fd' }, ports, platform: 'linux' }).join(' ');
  assert.match(a, new RegExp(`hostfwd=tcp:127\.0\.0\.1:47103-:${MAC.HELPER_PORT}`));
  const none = buildArgs(macVm(), { dir: '/vms/mac', accel: ['kvm'], firmware: { code: '/fw/code.fd' }, ports: { qmp: 1 }, platform: 'linux' }).join(' ');
  assert.doesNotMatch(none, new RegExp(`-:${MAC.HELPER_PORT}`));
  const c = MAC.helperCommand();
  assert.ok(!c.includes('\n') && c.startsWith("sudo sh -c '") && c.endsWith("'"));
  assert.strictEqual(c.slice(12, -1).includes("'"), false, 'no single quote inside the quoted script');
  assert.ok(c.includes('case \\$l in down) echo ok; /sbin/shutdown -h now;;'), 'the dollar sign is escaped for the outer shell');
  assert.match(MAC.helperPlist(), /<string>47800<\/string>/);
  for (const layout of ['us', 'de']) assert.ok(require('../server/keys').textToKeys(`${c}\n`, layout).length > c.length);
});

test('shutdown of a macOS guest: asks the service, no power button; without the service a clear refusal', async () => {
  const net = require('net');
  const { Runtime } = require('../server/runtime');
  const serve = (answer) => new Promise((resolve) => { const s = net.createServer((c) => { c.on('data', (d) => { s.got = String(d); if (answer) c.end(`${answer}\n`); else c.end(); }); }); s.listen(0, '127.0.0.1', () => resolve(s)); });
  const make = (port) => {
    const r = Object.create(Runtime.prototype);
    const calls = [];
    Object.assign(r, { vm: { osType: 'macos' }, ports: { mac: port }, restartTask: null, qmp: { exec: async (c) => { calls.push(c); } }, calls,
      proc: { isRunning: () => true, stop: async (o) => { calls.push(`stop:${o.timeout}`); await o.graceful(); } } });
    return r;
  };
  const yes = await serve('ok');
  const a = make(yes.address().port);
  await a.shutdown({ strict: true });
  assert.strictEqual(yes.got, 'down\n');
  assert.deepStrictEqual(a.calls, ['stop:90000'], 'no system_powerdown for macOS');
  assert.strictEqual(a.stopRequested, true);
  yes.close();
  const no = await serve(null); // QEMU takes the connection and closes it: nothing listens in the guest
  const b = make(no.address().port);
  await assert.rejects(() => b.shutdown({ strict: true }), (e) => e.code === 'MAC_NO_HELPER' && e.status === 409);
  assert.deepStrictEqual(b.calls, []);
  assert.strictEqual(await b.macHelper('ping'), '');
  no.close();
});

test('wsl: KVM is loaded before it is looked for – newer WSL kernels bring it as a module', async () => {
  const script = W.startScript(['-m', '1']);
  assert.ok(script.indexOf('modprobe kvm_amd') > 0 && script.indexOf('modprobe kvm_amd') < script.indexOf('exec qemu'));
  assert.match(script, /\[ -c \/dev\/kvm \] \|\| modprobe kvm_amd 2>\/dev\/null \|\| modprobe kvm_intel/);
  let probe = '';
  const w = new W.WslHost({ platform: 'win32', run: async (cmd, args) => (args.includes('-l') ? { code: 0, stdout: 'hostwerk-vms\n', stderr: '' } : (probe = args[args.length - 1], { code: 0, stdout: '', stderr: '' })) });
  await w.info();
  assert.ok(probe.indexOf('modprobe kvm_amd') >= 0 && probe.indexOf('modprobe kvm_amd') < probe.indexOf('echo KVM=1'));
});

test('macos: the status says whether the shutdown service answers – the buttons are greyed out while it does not', async () => {
  const { Runtime } = require('../server/runtime');
  let answer = '';
  let changes = 0;
  const r = Object.create(Runtime.prototype);
  Object.assign(r, { vm: { id: 'm', osType: 'macos' }, ports: { qga: 1 }, detached: false, proc: { isRunning: () => true, info: () => ({ state: 'running' }) }, macHelper: async () => answer, onChange: () => { changes++; }, wsl: null });
  await r.pollAgent();
  assert.strictEqual(r.status().macShutdown, false);
  answer = 'hostwerk 26.7.3';
  await r.pollAgent();
  assert.strictEqual(r.status().macShutdown, true);
  assert.strictEqual(changes, 2);
  clearTimeout(r.agentTimer);
  r.vm = { id: 'l', osType: 'linux' };
  assert.ok(!('macShutdown' in r.status()));
});
