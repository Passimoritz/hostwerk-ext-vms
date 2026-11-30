'use strict';
/*
 * VM groups: several VMs started together in their order (with a pause in between, so a firewall or database is there
 * before the others) and shut down in reverse order. Stored in <vms>/.config.json beside the networks.
 *
 *   { id, name, vms: [ids in start order], delaySec }
 */
const crypto = require('crypto');
const fs = require('fs');
const U = require('./util');

const MAX = 20;
const stored = (m) => (Array.isArray(m.config().groups) ? m.config().groups : []);
function write(m, groups) {
  fs.mkdirSync(m.root, { recursive: true });
  fs.writeFileSync(m.configFile, `${JSON.stringify({ ...m.config(), groups }, null, 2)}\n`);
  m.changed(null, 'config');
}
function clean(m, input, old = {}) {
  const name = String((input.name ?? old.name) || '').trim();
  if (!/^[^\u0000-\u001f<>"]{1,40}$/.test(name)) throw U.fail(400, 'Group name: 1–40 characters.');
  const vms = [...new Set((Array.isArray(input.vms) ? input.vms : old.vms || []).map(String))].filter((id) => m.vms.has(id) && !m.vms.get(id).template);
  if (!vms.length) throw U.fail(400, 'A group needs at least one VM.');
  const delay = Math.round(Number(input.delaySec ?? old.delaySec ?? 10));
  return { name, vms: vms.slice(0, 20), delaySec: Number.isFinite(delay) ? Math.min(600, Math.max(0, delay)) : 10 };
}
const list = (m) => stored(m).map((g) => {
  const members = g.vms.filter((id) => m.vms.has(id)).map((id) => ({ id, name: m.vms.get(id).name, running: m.isRunning(id) }));
  return { ...g, members, running: members.filter((x) => x.running).length };
});
function add(m, input = {}) {
  const all = stored(m);
  if (all.length >= MAX) throw U.fail(400, 'At most 20 groups.');
  const g = { id: `g-${crypto.randomBytes(3).toString('hex')}`, ...clean(m, input) };
  write(m, [...all, g]);
  return g;
}
function find(m, gid) { const g = stored(m).find((x) => x.id === gid); if (!g) throw U.fail(404, 'Group not found.'); return g; }
function update(m, gid, input = {}) {
  const old = find(m, gid);
  const g = { id: old.id, ...clean(m, input, old) };
  write(m, stored(m).map((x) => (x.id === gid ? g : x)));
  return g;
}
function remove(m, gid) { find(m, gid); write(m, stored(m).filter((x) => x.id !== gid)); return { ok: true }; }

/** Starts in order; the first VM that cannot start ends it (the ones after it may depend on it). */
function start(m, gid, { sleep = U.sleep } = {}) {
  const g = find(m, gid);
  return m.runJob(U.T('Start group “{name}”', { name: g.name }), async (job) => {
    const started = [];
    const ids = g.vms.filter((id) => m.vms.has(id));
    for (const [i, id] of ids.entries()) {
      if (m.isRunning(id)) continue;
      job.status(U.T('Starting {name} …', { name: m.get(id).name }));
      try { await m.start(id); } catch (e) { throw new Error(U.T('“{name}” did not start: {text}', { name: m.get(id).name, text: e.message })); }
      started.push(id);
      job.progress(((i + 1) / ids.length) * 100);
      if (i < ids.length - 1 && g.delaySec) await sleep(g.delaySec * 1000);
    }
    return { started };
  });
}
/** Shuts down in reverse order; a VM that does not shut down is named, the others still do. */
function stop(m, gid) {
  const g = find(m, gid);
  return m.runJob(U.T('Shut down group “{name}”', { name: g.name }), async (job) => {
    const failed = [];
    const ids = g.vms.filter((id) => m.vms.has(id)).reverse();
    for (const [i, id] of ids.entries()) {
      if (!m.isRunning(id)) continue;
      job.status(U.T('Shutting down {name} …', { name: m.get(id).name }));
      try { await m.stop(id); } catch (e) { failed.push(`${m.get(id).name}: ${e.message}`); }
      job.progress(((i + 1) / ids.length) * 100);
    }
    if (failed.length) throw new Error(failed.join(' · '));
    return { ok: true };
  });
}

module.exports = { list, add, update, remove, start, stop };
