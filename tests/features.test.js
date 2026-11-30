'use strict';
// Unknown VM kinds, trial runs, VM groups and the files of a macOS VM over SSH
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const S = require('../server/spec');
const T = require('../server/trial');
const G = require('../server/groups');
const F = require('../server/macfiles');
const { VmManager } = require('../server/manager');

const HOST = { cpus: 8, memoryMb: 16384 };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hwvms-features-'));
const newVm = (extra = {}) => S.cleanVm({ id: 'one', name: 'One', disks: [{ id: 'disk0', file: 'disk0.qcow2', bus: 'virtio', format: 'qcow2' }], ...extra }, { host: HOST });

/** The manager's own guards, save() and withBusy() – QEMU is only recorded. */
function fake() {
  const root = tmp();
  const calls = [];
  const m = Object.create(VmManager.prototype);
  Object.assign(m, {
    root, vms: new Map(), busy: new Map(), runtimes: new Map(), changed: () => {},
    qhost: {
      create: async (file, size, opts) => { calls.push(['create', path.basename(file), opts.backing]); fs.writeFileSync(file, 'layer'); },
      commit: async (file) => { calls.push(['commit', path.basename(file)]); },
    },
  });
  return { m, calls };
}
function addVm(m, vm) {
  m.save(vm);
  fs.writeFileSync(path.join(m.dirOf(vm.id), 'disk0.qcow2'), 'disk');
  fs.writeFileSync(path.join(m.dirOf(vm.id), 'vars.fd'), 'before');
  return vm;
}

test('a VM of a newer version is neither changed nor saved', () => {
  const vm = newVm();
  assert.ok(S.knows(vm));
  for (const change of [{ osType: 'plan9' }, { engine: 'other' }, { arch: 'riscv64' }, { format: 2 }, { disks: [{ bus: 'warp' }] }]) {
    const foreign = { ...vm, ...change };
    assert.ok(!S.knows(foreign), JSON.stringify(change));
    assert.throws(() => S.cleanVm({ name: 'X' }, { prev: foreign, host: HOST }), /newer version/);
    const { m } = fake();
    assert.throws(() => m.save(foreign), /newer version/);
  }
});

test('a client cannot open a trial run by describing a VM', () => {
  assert.strictEqual(newVm({ trial: { at: 1, disks: ['disk0'] } }).trial, undefined);
  const next = S.cleanVm({ trial: { at: 1, disks: ['disk0'] } }, { prev: newVm(), host: HOST });
  assert.strictEqual(next.trial, undefined);
});

test('trial run: discard restores the UEFI variables and leaves the disks alone', async () => {
  const { m, calls } = fake();
  addVm(m, newVm());
  const dir = m.dirOf('one');
  await T.startTrial(m, 'one');
  assert.deepStrictEqual(calls, [['create', 'disk0.qcow2.trial', 'disk0.qcow2']]);
  assert.deepStrictEqual(m.get('one').trial.disks, ['disk0']);
  await assert.rejects(T.startTrial(m, 'one'), /open already/);
  await assert.rejects(m.withBusy('one', 'Backing up', async () => {}), /trial run is open/);
  await m.withBusy('one', 'Setting up the macOS engine', async () => {}); // a start must stay possible
  fs.writeFileSync(path.join(dir, 'vars.fd'), 'changed');
  await assert.rejects(T.endTrial(m, 'one', {}), /whether/);
  await T.endTrial(m, 'one', { keep: false });
  assert.strictEqual(calls.length, 1, 'nothing is written into the disk');
  assert.ok(!fs.existsSync(path.join(dir, 'disk0.qcow2.trial')) && !fs.existsSync(path.join(dir, T.VARS_SAVE)));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'vars.fd'), 'utf8'), 'before');
  assert.strictEqual(m.get('one').trial, undefined);
});

test('trial run: keep writes the layers into the disks and keeps the variables', async () => {
  const { m, calls } = fake();
  addVm(m, newVm());
  await T.startTrial(m, 'one');
  fs.writeFileSync(path.join(m.dirOf('one'), 'vars.fd'), 'changed');
  await T.endTrial(m, 'one', { keep: true });
  assert.deepStrictEqual(calls[1], ['commit', 'disk0.qcow2.trial']);
  assert.ok(!fs.existsSync(path.join(m.dirOf('one'), 'disk0.qcow2.trial')));
  assert.strictEqual(fs.readFileSync(path.join(m.dirOf('one'), 'vars.fd'), 'utf8'), 'changed');
});

test('trial run: a failed commit keeps the trial open; templates and raw disks have none', async () => {
  const { m } = fake();
  addVm(m, newVm());
  await T.startTrial(m, 'one');
  m.qhost.commit = async () => { throw new Error('disk full'); };
  await assert.rejects(T.endTrial(m, 'one', { keep: true }), /disk full/);
  assert.ok(m.get('one').trial && fs.existsSync(path.join(m.dirOf('one'), 'disk0.qcow2.trial')));
  addVm(m, { ...newVm(), id: 'tpl', template: true });
  await assert.rejects(T.startTrial(m, 'tpl'), /no trial run/);
  addVm(m, { ...newVm(), id: 'raw', disks: [{ id: 'disk0', file: 'disk0.img', bus: 'virtio', format: 'raw' }] });
  await assert.rejects(T.startTrial(m, 'raw'), /qcow2/);
});

test('groups: start in order, stop in reverse, the first failed start ends the run', async () => {
  const { m } = fake();
  for (const id of ['db', 'app', 'web']) m.vms.set(id, { ...newVm(), id, name: id });
  const running = new Set(); const log = []; const jobs = [];
  Object.assign(m, {
    isRunning: (id) => running.has(id),
    start: async (id) => { if (id === 'app' && m.failApp) throw new Error('no memory'); running.add(id); log.push(`+${id}`); },
    stop: async (id) => { running.delete(id); log.push(`-${id}`); },
    runJob: (title, fn) => { jobs.push(fn({ status() {}, progress() {}, log() {} })); return { job: 'j1' }; },
  });
  assert.throws(() => G.add(m, { name: '', vms: ['db'] }), /1–40/);
  assert.throws(() => G.add(m, { name: 'x', vms: ['nope'] }), /at least one/);
  const { id } = G.add(m, { name: 'Stack', vms: ['db', 'app', 'web', 'db'], delaySec: 5 });
  const waits = [];
  G.start(m, id, { sleep: async (ms) => waits.push(ms) });
  await jobs.pop();
  assert.deepStrictEqual(log.splice(0), ['+db', '+app', '+web']);
  assert.deepStrictEqual(waits, [5000, 5000]);
  G.stop(m, id);
  await jobs.pop();
  assert.deepStrictEqual(log.splice(0), ['-web', '-app', '-db']);
  m.failApp = true;
  G.start(m, id, { sleep: async () => {} });
  await assert.rejects(jobs.pop(), /app/);
  assert.deepStrictEqual(log, ['+db']);
  G.remove(m, id);
  assert.strictEqual(G.list(m).length, 0);
});

test('macOS files: listing, delete guard and readable SSH errors', () => {
  const l = F.parseListing('/Users/me\nDirectory\t96\t1700000000\tDesktop\nRegular File\t5\t1700000000\ta b.txt\n');
  assert.strictEqual(l.path, '/Users/me');
  assert.deepStrictEqual(l.entries.map((e) => e.name), ['Desktop', 'a b.txt']);
  assert.match(F.mkdirCommand('/Users/me', "it's"), /^mkdir -- '/);
  for (const bad of ['/', '/Users', '/Users/me', '/Users/me/', '/System/Library', '/Applications', '/Users/me/../..', 'relative']) assert.throws(() => F.deleteCommand(bad), undefined, bad);
  assert.strictEqual(F.deleteCommand('/Users/me/Desktop/old'), "rm -rf -- '/Users/me/Desktop/old'");
  assert.strictEqual(F.explain('Permission denied (publickey,password).').code, 'MAC_KEY');
  assert.strictEqual(F.explain('ssh: connect to host 127.0.0.1 port 1: Connection refused').code, 'MAC_SSH_OFF');
  assert.strictEqual(F.explain('Host key verification failed.').code, 'MAC_HOSTKEY');
  assert.strictEqual(F.explain('ls: Operation not permitted').status, 403);
  for (const bad of ['', '-oProxyCommand=x', 'a b', 'a;b', 'x@y']) assert.throws(() => F.checkUser(bad), undefined, bad);
});

test('macOS files: one key per PC, strict ssh options, a broken upload is an error', async () => {
  const root = tmp(); const made = [];
  const run = async (cmd, args) => { made.push(cmd); const f = args[args.indexOf('-f') + 1]; fs.writeFileSync(f, 'private'); fs.writeFileSync(`${f}.pub`, 'ssh-ed25519 AAAA hostwerk-vms\n'); return { code: 0 }; };
  let child;
  const spawnFn = () => { child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {} }); return child; };
  const f = new F.MacFiles({ root, run, spawnFn, platform: 'linux' });
  const pub = await f.publicKey();
  await f.publicKey();
  assert.strictEqual(made.length, 1);
  assert.match(f.setupCommand(pub), /authorized_keys/);
  const args = f.args({ id: 'mac', user: 'me', port: 2222 }, 'true');
  for (const o of ['BatchMode=yes', 'IdentitiesOnly=yes', 'StrictHostKeyChecking=accept-new']) assert.ok(args.includes(o), o);
  assert.deepStrictEqual(args.slice(-2), ['me@127.0.0.1', "/bin/sh -c 'true'"]); // never the login shell (zsh)
  const source = new PassThrough();
  const up = f.pipeIn({ id: 'mac', user: 'me', port: 2222 }, '/Users/me/x', source);
  source.end('abc');
  child.stderr.write('Connection reset by peer');
  setImmediate(() => child.emit('close', 255));
  await assert.rejects(up, (e) => e.code === 'MAC_SSH_OFF');
});

test('macOS keeps the chosen resolution, its card and the Mac user', () => {
  const mac = S.cleanVm({ id: 'mac', name: 'Mac', osType: 'macos', macos: { version: 'sequoia' }, resolution: '1920x1080', vga: 'std', disks: [] }, { host: HOST });
  assert.strictEqual(mac.vga, 'std');
  assert.ok(mac.resolution);
  const kept = S.cleanVm({ name: 'Mac 2' }, { prev: { ...mac, macUser: 'me' }, host: HOST });
  assert.strictEqual(kept.macUser, 'me');
});
