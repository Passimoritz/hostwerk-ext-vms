'use strict';
/*
 * What the VMs take on this PC and what can go: backups of VMs that are deleted, downloaded images no VM uses,
 * leftovers of interrupted steps and Hostwerk's WSL distribution when no macOS VM needs it any more. Nothing here
 * runs by itself – the page shows the sizes, the user chooses.
 *
 *   report(m)                    → { vms, orphanBackups, images, leftovers, engine, total, free }
 *   cleanup(m, { orphanBackups: [ids], images, leftovers, engine }) → { freed, removed: [..] }
 */
const fs = require('fs');
const path = require('path');
const U = require('./util');

const LEFTOVER = /(\.compact|\.encrypt|\.restore|\.part)$|^\.ova(-export)?$/;
const MIN_AGE = 60 * 60000; // a leftover younger than an hour may belong to a step that still runs

/** Bytes of a file or a folder with everything in it; links are not followed. */
function bytes(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return 0; }
  if (!st.isDirectory()) return st.isFile() ? st.size : 0;
  return names(p).reduce((a, n) => a + bytes(path.join(p, n)), 0);
}
function names(d) { try { return fs.readdirSync(d); } catch { return []; } }
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const working = (m) => m.busy.size > 0 || [...m.vms.values()].some((v) => v.creating);

/** Backups whose VM is gone: neither known nor with a description on the disk (a VM that cannot be read is not gone). */
function orphanBackups(m) {
  const root = path.join(m.root, '.backups');
  return names(root).filter((id) => !m.vms.has(id) && !fs.existsSync(path.join(m.root, id, 'vm.json'))).map((id) => {
    const dir = path.join(root, id);
    const stamps = names(dir).sort().reverse();
    const vm = stamps.map((s) => readJson(path.join(dir, s, 'vm.json'))).find(Boolean);
    return { id, name: (vm && vm.name) || id, count: stamps.length, bytes: bytes(dir) };
  }).filter((b) => b.count);
}

function images(m) {
  const used = new Set([...m.vms.values()].filter((v) => v.cdrom).map((v) => path.resolve(v.cdrom).toLowerCase()));
  return m.listImages().map((i) => ({ file: i.file, label: i.label, bytes: i.size, used: used.has(path.resolve(i.path).toLowerCase()) }));
}

function leftovers(m, now = Date.now()) {
  if (working(m)) return [];
  const out = [];
  for (const dir of [m.imageDir, ...[...m.vms.keys()].map((id) => m.dirOf(id))]) {
    for (const n of names(dir)) {
      if (!LEFTOVER.test(n)) continue;
      const p = path.join(dir, n);
      let st;
      try { st = fs.lstatSync(p); } catch { continue; }
      if (now - st.mtimeMs >= MIN_AGE) out.push({ path: p, bytes: bytes(p) });
    }
  }
  return out;
}

function engine(m) {
  const dir = path.join(m.root, '.wsl');
  if (!fs.existsSync(dir)) return null;
  return { bytes: bytes(dir), used: [...m.vms.values()].some((v) => v.osType === 'macos') };
}

function report(m, { now } = {}) {
  const vms = [...m.vms.values()].map((v) => ({
    id: v.id, name: v.name, bytes: bytes(m.dirOf(v.id)) + (v.disks || []).filter((k) => k.inWsl).reduce((a, k) => a + bytes(m.diskFile(v, k)), 0), backups: m.listBackups(v.id).length,
    backupBytes: bytes(m.backupDir(v.id)), snapshots: Object.keys(v.snapshots || {}).length,
  })).sort((a, b) => (b.bytes + b.backupBytes) - (a.bytes + a.backupBytes));
  let free = null;
  try { const s = fs.statfsSync(m.root); free = s.bavail * s.bsize; } catch { /* unknown */ }
  return { vms, orphanBackups: orphanBackups(m), images: images(m), leftovers: leftovers(m, now), engine: engine(m), total: bytes(m.root), free };
}

async function cleanup(m, want = {}, { now } = {}) {
  const removed = [];
  let freed = 0;
  const drop = (p, size) => { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); freed += size; removed.push(p); };
  const orphans = orphanBackups(m);
  for (const id of want.orphanBackups || []) {
    const b = orphans.find((x) => x.id === id);
    if (!b) throw U.fail(409, 'These backups belong to a VM that still exists.');
    drop(path.join(m.root, '.backups', b.id), b.bytes);
  }
  if (want.images) {
    if (working(m)) throw U.fail(409, 'A VM is busy or being created – try again afterwards.');
    for (const i of images(m).filter((x) => !x.used)) { m.removeImage(i.file); freed += i.bytes; removed.push(i.file); }
  }
  if (want.leftovers) for (const l of leftovers(m, now)) drop(l.path, l.bytes);
  if (want.engine) {
    const e = engine(m);
    if (!e) throw U.fail(404, 'There is no macOS engine to remove.');
    if (e.used || working(m)) throw U.fail(409, 'A macOS VM still needs this engine.');
    if (!m.wsl || !(await m.wsl.remove())) throw U.fail(500, 'WSL could not remove the distribution.');
    drop(path.join(m.root, '.wsl'), e.bytes);
  }
  return { freed, removed };
}

module.exports = { report, cleanup, bytes, LEFTOVER };
