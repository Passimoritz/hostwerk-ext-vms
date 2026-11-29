'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../server/storage');
const { VmManager } = require('../server/manager');

const write = (p, size = 10) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(size, 1)); return p; };
const vmJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };

/** Only what storage.js needs from the manager – with the manager's own remove(), removeImage(), listBackups(). */
function fake({ wsl = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwvms-storage-'));
  const m = Object.create(VmManager.prototype);
  Object.assign(m, { root, vms: new Map(), busy: new Map(), runtimes: new Map(), registry: null, wsl, changed: () => {}, isRunning: () => false });
  return m;
}
function addVm(m, id, extra = {}) {
  const vm = { id, name: id.toUpperCase(), osType: 'linux', cdrom: null, snapshots: {}, ...extra };
  vmJson(path.join(m.root, id, 'vm.json'), vm);
  write(path.join(m.root, id, 'disk0.qcow2'), 1000);
  m.vms.set(id, vm);
  return vm;
}
const addBackup = (m, id, stamp = '20260101-120000') => { vmJson(path.join(m.root, '.backups', id, stamp, 'vm.json'), { id, name: `Old ${id}` }); vmJson(path.join(m.root, '.backups', id, stamp, 'backup.json'), { t: 1, size: 500 }); write(path.join(m.root, '.backups', id, stamp, 'disk0.qcow2'), 500); };

test('remove: the VM folder goes completely, backups stay unless asked for', async () => {
  const m = fake();
  addVm(m, 'keep'); addBackup(m, 'keep');
  addVm(m, 'gone'); addBackup(m, 'gone');
  assert.deepStrictEqual(await m.remove('keep'), { ok: true, backupsKept: 1 });
  assert.ok(!fs.existsSync(path.join(m.root, 'keep')));
  assert.ok(fs.existsSync(path.join(m.root, '.backups', 'keep')));
  assert.deepStrictEqual(await m.remove('gone', { backups: true }), { ok: true, backupsKept: 0 });
  assert.ok(!fs.existsSync(path.join(m.root, 'gone')) && !fs.existsSync(path.join(m.root, '.backups', 'gone')));
});

test('report and cleanup: only backups of deleted VMs, unused images and old leftovers can go', async () => {
  const m = fake();
  const iso = write(path.join(m.root, '.images', 'used.iso'), 300);
  write(path.join(m.root, '.images', 'free.iso'), 400);
  write(path.join(m.root, '.images', 'half.iso.part'), 50);
  addVm(m, 'alive', { cdrom: iso }); addBackup(m, 'alive'); addBackup(m, 'dead');
  // a folder with a description that could not be loaded is not a deleted VM
  vmJson(path.join(m.root, 'broken', 'vm.json'), { id: 'broken' }); addBackup(m, 'broken');
  write(path.join(m.root, 'alive', 'disk0.qcow2.compact'), 70);
  const later = Date.now() + 2 * 3600000;
  const r = S.report(m, { now: later });
  assert.deepStrictEqual(r.orphanBackups.map((b) => [b.id, b.name, b.count]), [['dead', 'Old dead', 1]]);
  assert.deepStrictEqual(r.images.map((i) => [i.file, i.used]).sort(), [['free.iso', false], ['used.iso', true]]);
  assert.strictEqual(r.leftovers.length, 2);
  assert.strictEqual(S.report(m).leftovers.length, 0, 'a fresh file may belong to a running step');
  assert.strictEqual(r.vms[0].backups, 1);
  assert.ok(r.total > 2000);
  await assert.rejects(S.cleanup(m, { orphanBackups: ['alive'] }), /still exists/);
  await assert.rejects(S.cleanup(m, { orphanBackups: ['broken'] }), /still exists/);
  await assert.rejects(S.cleanup(m, { orphanBackups: ['..'] }), /still exists/);
  assert.throws(() => m.removeImage('used.iso'), /still inserted in: ALIVE/);
  const done = await S.cleanup(m, { orphanBackups: ['dead'], images: true, leftovers: true }, { now: later });
  assert.ok(done.freed >= 500 + 400 + 50 + 70);
  assert.ok(fs.existsSync(iso) && !fs.existsSync(path.join(m.root, '.images', 'free.iso')) && !fs.existsSync(path.join(m.root, '.backups', 'dead')));
  assert.ok(fs.existsSync(path.join(m.root, '.backups', 'alive')) && fs.existsSync(path.join(m.root, 'alive', 'disk0.qcow2')));
  m.busy.set('alive', 'Backing up');
  assert.deepStrictEqual(S.report(m, { now: later }).leftovers, []);
  await assert.rejects(S.cleanup(m, { images: true }), /busy/);
});

test('cleanup: the macOS engine goes only when no macOS VM is left', async () => {
  let removed = 0;
  const m = fake({ wsl: { remove: async () => { removed++; return true; } } });
  write(path.join(m.root, '.wsl', 'ext4.vhdx'), 800);
  addVm(m, 'mac', { osType: 'macos' });
  assert.strictEqual(S.report(m).engine.used, true);
  await assert.rejects(S.cleanup(m, { engine: true }), /still needs/);
  await m.remove('mac');
  assert.strictEqual((await S.cleanup(m, { engine: true })).freed, 800);
  assert.strictEqual(removed, 1);
  assert.strictEqual(S.report(m).engine, null);
});

test('disk inside WSL: both paths, moved with snapshots intact and back, nothing lost when the copy fails', async () => {
  const W = require('../server/wsl');
  assert.strictEqual(W.toWslPath(W.windowsDiskPath('hostwerk-vms', 'mac', 'disk0.qcow2')), '/var/lib/hostwerk-vms/mac/disk0.qcow2');
  assert.ok(W.windowsDiskPath('d', 'mac', 'disk0.qcow2').startsWith(['', '', 'wsl.localhost', 'd', 'var', 'lib', 'hostwerk-vms', 'mac', ''].join(String.fromCharCode(92))));
  const calls = [];
  const m = fake({ wsl: { distro: 'd', exec: async (a) => { calls.push(a.join(' ')); if (a[0] === 'rm') fs.rmSync(path.join(inside, 'mac'), { recursive: true, force: true }); else fs.mkdirSync(path.join(inside, 'mac'), { recursive: true }); return { code: 0 }; } } });
  const inside = fs.mkdtempSync(path.join(os.tmpdir(), 'hwvms-inwsl-'));
  m.wslPathOf = (id, file) => path.join(inside, id, file); // stands in for \wsl.localhost
  let broken = false;
  Object.assign(m, { platform: 'win32', requireStopped: () => {}, macEngine: async () => ({ ready: true }), qhost: { diskInfo: async () => { if (broken) throw new Error('damaged'); return {}; } },
    runJob: (title, fn) => fn({ status: () => {}, progress: () => {} }), withBusy: (id, what, fn) => fn() });
  m.save = (v) => { m.vms.set(v.id, v); };
  addVm(m, 'mac', { osType: 'macos', disks: [{ id: 'disk0', file: 'disk0.qcow2' }] });
  const here = path.join(m.root, 'mac', 'disk0.qcow2');
  const there = path.join(inside, 'mac', 'disk0.qcow2');
  broken = true;
  await assert.rejects(m.moveDisks('mac', { inWsl: true }), /damaged/);
  assert.ok(fs.existsSync(here) && !fs.existsSync(there) && !fs.existsSync(`${there}.moving`) && !m.get('mac').disks[0].inWsl);
  broken = false;
  await m.moveDisks('mac', { inWsl: true });
  assert.ok(!fs.existsSync(here) && fs.statSync(there).size === 1000 && m.get('mac').disks[0].inWsl === true);
  assert.strictEqual(m.diskFile(m.get('mac'), m.get('mac').disks[0]), there);
  assert.throws(() => m.copyDir('mac'), /inside WSL/);
  assert.ok(S.report(m).vms[0].bytes >= 1000);
  assert.throws(() => m.moveDisks('mac', { inWsl: true }), /there already/);
  await m.moveDisks('mac', { inWsl: false });
  assert.ok(fs.statSync(here).size === 1000 && !fs.existsSync(there) && !('inWsl' in m.get('mac').disks[0]));
  await m.moveDisks('mac', { inWsl: true });
  await m.remove('mac');
  assert.ok(!fs.existsSync(path.join(inside, 'mac')) && calls.some((c) => c === 'rm -rf /var/lib/hostwerk-vms/mac'));
});

test('disk inside WSL: macOS only, QEMU opens it by its Linux path', () => {
  const S2 = require('../server/spec');
  const { buildArgs } = require('../server/qemu-args');
  const base = { name: 'm', id: 'm', osType: 'macos', macos: { version: 'sequoia', opencore: 'opencore.qcow2', recovery: null }, disks: [{ id: 'disk0', file: 'disk0.qcow2', bus: 'sata', inWsl: true }] };
  const mac = S2.cleanVm(base, { host: { cpus: 8, memoryMb: 32000 } });
  assert.strictEqual(mac.disks[0].inWsl, true);
  const a = buildArgs({ ...mac, id: 'm' }, { dir: ['C:', 'v', 'm'].join(String.fromCharCode(92)), accel: ['kvm'], firmware: { code: '/fw' }, ports: { qmp: 1 }, platform: 'linux', mapPath: require('../server/wsl').toWslPath }).join(' ');
  assert.ok(a.includes('file=/var/lib/hostwerk-vms/m/disk0.qcow2,format=qcow2'));
  assert.ok(a.includes('file=/mnt/c/v/m/opencore.qcow2'));
  const linux = S2.cleanVm({ name: 'l', osType: 'linux', disks: [{ id: 'disk0', file: 'disk0.qcow2', bus: 'virtio', inWsl: true }] }, { host: { cpus: 8, memoryMb: 32000 } });
  assert.ok(!('inWsl' in linux.disks[0]));
});
