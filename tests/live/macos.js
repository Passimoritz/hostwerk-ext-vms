'use strict';
/*
 * Real-life test for macOS guests through a real Hostwerk (port 7868): the engine (on Windows Hostwerk's own WSL
 * distribution with QEMU and KVM – here under the test name "hostwerk-vms-test", so a real one stays untouched), the
 * OpenCore boot disk, Apple's recovery image (downloaded from Apple, chunk list and signature checked – or taken from
 * the image cache of the work folder), a macOS VM created through the API, started, and driven with the keyboard from
 * OpenCore's picker into Apple's recovery. Screenshots land in <work>/report-macos.
 *
 *   node tests/live/macos.js <work folder> [--keep] [--version sequoia]
 *
 * --keep leaves Hostwerk and the VM running (address and token in <work>/report-macos/server.json) until the file
 * <work>/stop exists – for installing macOS by hand or by script. Needs ~3 GB for the test, ~40 GB with an installation.
 */
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '..', '..');
const HW = process.env.HW_CORE || path.join(EXT, '..', '..', 'hostwerk');
const WORK = path.resolve(process.argv[2]);
const KEEP = process.argv.includes('--keep');
const VERSION = process.argv.includes('--version') ? process.argv[process.argv.indexOf('--version') + 1] : 'sequoia';
const OUT = path.join(WORK, 'report-macos');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const t0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
async function step(name, fn) {
  const s = Date.now();
  try { const d = await fn(); results.push({ name, ok: true, ms: Date.now() - s, detail: d == null ? '' : String(d) }); log('✓', name, d ? `– ${d}` : ''); return true; } catch (e) { results.push({ name, ok: false, ms: Date.now() - s, detail: e.message }); log('✗', name, '–', e.message); return false; }
}
const must = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  process.env.HW_TEST = '1'; process.env.HW_NO_AUTOUPDATE = '1';
  process.env.APPDATA = path.join(WORK, 'appdata-mac'); process.env.LOCALAPPDATA = path.join(WORK, 'localappdata-mac');
  process.env.HW_VMS_DIR = path.join(WORK, 'vms');
  process.env.HW_VMS_WSL_DISTRO = process.env.HW_VMS_WSL_DISTRO || 'hostwerk-vms-test';

  const { createServer } = require(path.join(HW, 'server', 'index'));
  const jobs = require(path.join(HW, 'server', 'core', 'jobs'));
  const server = await createServer({ baseDir: path.join(WORK, 'hw-mac'), port: 7868 });
  const H = { 'x-hostwerk-token': server.token, 'Content-Type': 'application/json' };
  const raw = (method, p, body) => fetch(`http://127.0.0.1:${server.port}/api${p}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const api = async (method, p, body) => {
    const res = await raw(method, p, body);
    const j = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(`${method} ${p} → ${res.status}: ${(j && j.error) || ''}`), { status: res.status, body: j });
    return j;
  };
  const waitJob = async (jid, ms = 60 * 60000) => { const until = Date.now() + ms; for (;;) { const j = jobs.listJobs().find((x) => x.id === jid); if (j && j.state === 'done') return j; if (j && j.state === 'error') throw new Error(j.error); if (Date.now() > until) throw new Error('job: timeout'); await sleep(1000); } };
  const shot = async (id, name) => { const r = await raw('GET', `/vms/${id}/screen`); must(r.ok, `screen → ${r.status}`); const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(path.join(OUT, `${name}.png`), b); return b; };
  // like a real key press: down, a moment, up – OpenCore's picker misses a press that is released in the same instant
  const key = async (id, code) => { await api('POST', `/vms/${id}/input`, { events: [{ t: 'k', c: code, d: true }] }); await sleep(80); await api('POST', `/vms/${id}/input`, { events: [{ t: 'k', c: code, d: false }] }); };
  const serial = async (id) => (await api('GET', `/vms/${id}/serial?since=0`)).text || '';
  const waitFor = async (what, fn, ms, every = 3000) => { const until = Date.now() + ms; let last; while (Date.now() < until) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(every); } throw new Error(`${what}: timeout (${typeof last === 'string' ? last : 'no answer'})`); };
  const ID = 'mac-test';

  let ext = null;
  let ok = true;
  try {
    ok = await step('Hostwerk test instance with the extension (port 7868)', async () => { ext = server.ctx.extMarket.installFromDir(EXT, 'live-macos', { trusted: true }); await sleep(1500); return ext.dir; }) && ok;
    fs.writeFileSync(path.join(OUT, 'server.json'), JSON.stringify({ url: `http://127.0.0.1:${server.port}/api`, token: server.token, vm: ID, pid: process.pid }));
    for (const v of (await api('GET', '/vms')).vms) if (v.id === ID && !KEEP) { await api('POST', `/vms/${v.id}/poweroff`).catch(() => {}); await sleep(2000); await api('DELETE', `/vms/${v.id}`); }
    const have = (await api('GET', '/vms')).vms.some((v) => v.id === ID);

    ok = await step('Engines: this PC can run macOS guests', async () => {
      const e = await api('GET', '/vms/engines?fresh=1');
      must(e.macos && e.macos.supported, JSON.stringify(e.macos));
      must(e.macos.versions.some((v) => v.id === VERSION), 'version missing');
      return `via ${e.macos.via}, ready: ${e.macos.ready}${e.macos.note ? ` (${e.macos.note})` : ''}`;
    }) && ok;

    ok = await step('Refused: unknown version, too little memory, too small a disk', async () => {
      for (const [b, re] of [[{ version: 'lion' }, /Unknown macOS version|Unbekannte macOS-Version/], [{ version: VERSION, memoryMb: 2048 }, /4096/], [{ version: VERSION, diskGb: 20 }, /40 GB/]]) {
        const r = await raw('POST', '/vms', { source: 'macos', name: 'nope', ...b });
        const j = await r.json();
        must(r.status === 400 && re.test(j.error), `${JSON.stringify(b)} → ${r.status} ${j.error}`);
      }
    }) && ok;

    if (!have) {
      ok = await step(`Create a macOS VM (${VERSION}): engine, OpenCore, Apple’s recovery image`, async () => {
        const r = await api('POST', '/vms', { source: 'macos', version: VERSION, name: 'Mac Test', cpus: 4, memoryMb: 8192, diskGb: 80, start: false });
        must(r.id === ID, `id ${r.id}`);
        await waitJob(r.job);
        const v = await api('GET', `/vms/${ID}`);
        must(v.osType === 'macos' && v.firmware === 'uefi' && v.macos && v.macos.recovery === 'recovery.qcow2', JSON.stringify(v.macos));
        for (const f of ['opencore.qcow2', 'recovery.qcow2', 'disk0.qcow2']) must(fs.existsSync(path.join(v.dir, f)), `${f} missing`);
        const e = await api('GET', '/vms/engines');
        must(e.macos.ready, JSON.stringify(e.macos));
        return `${v.osLabel}, ${Math.round(fs.statSync(path.join(v.dir, 'recovery.qcow2')).size / 1048576)} MB installer`;
      }) && ok;
    }

    if (!(await api('GET', `/vms/${ID}`)).status.state.startsWith('run')) {
      ok = await step('Start: QEMU with KVM, OpenCore’s picker on the screen', async () => {
        const s = await api('POST', `/vms/${ID}/start`);
        must(s.state === 'running', JSON.stringify(s));
        const v = await api('GET', `/vms/${ID}`);
        must(v.status.accel === 'kvm', `accel ${v.status.accel}`);
        await waitFor('boot loader', async () => /BdsDxe: starting/.test(await serial(ID)), 60000, 1500);
        await sleep(6000);
        const png = await shot(ID, '1-picker');
        must(png.length > 5000, `picture only ${png.length} bytes`);
        return `accelerator ${v.status.accel}, picture ${png.length} bytes`;
      }) && ok;

      ok = await step('Keyboard: choose “macOS Base System” – Apple’s kernel takes over', async () => {
        await key(ID, 'ArrowRight'); await sleep(400); await key(ID, 'Enter');
        await waitFor('kernel', async () => /HANDOFF TO XNU/.test(await serial(ID)), 60000, 1500);
        return 'HANDOFF TO XNU';
      }) && ok;

      ok = await step('Recovery: the picture changes from the logo to the recovery window', async () => {
        // the Apple logo is a small, mostly black picture (PNG < 20 kB); the recovery window is much bigger
        const big = await waitFor('recovery', async () => { const b = await shot(ID, '2-recovery'); return b.length > 60000 ? b.length : null; }, 6 * 60000, 5000);
        return `picture ${big} bytes`;
      }) && ok;
    }

    if (!KEEP) {
      ok = await step('Power off, remove the installer, delete the VM', async () => {
        await api('POST', `/vms/${ID}/poweroff`);
        await waitFor('stopped', async () => (await api('GET', `/vms/${ID}`)).status.state === 'stopped', 30000, 1000);
        const v = await api('POST', `/vms/${ID}/macos/remove-installer`);
        must(v.macos.recovery === null && !fs.existsSync(path.join(v.dir, 'recovery.qcow2')), 'installer still there');
        await api('DELETE', `/vms/${ID}`);
      }) && ok;
    }
  } catch (e) { ok = false; log('✗ aborted –', e.message); }

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ ok, results }, null, 2));
  log(ok ? 'ALL OK' : 'FAILED', `– ${results.filter((r) => r.ok).length}/${results.length} steps`);
  if (KEEP) {
    log(`keeping Hostwerk on port ${server.port} – create the file ${path.join(WORK, 'stop')} to end`);
    while (!fs.existsSync(path.join(WORK, 'stop'))) await sleep(2000);
    fs.rmSync(path.join(WORK, 'stop'), { force: true });
  }
  await server.close().catch(() => {});
  process.exit(ok ? 0 : 1);
})();
