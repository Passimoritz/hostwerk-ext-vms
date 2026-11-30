'use strict';
/*
 * Trial run: the VM works on throw-away layers over its disks. "Keep" writes the layers into the disks, "Discard"
 * deletes them – the disks (and the UEFI variables) are as before. Made for updates that may go wrong.
 *
 *   vm.trial = { at, disks: ['disk0', …], vars: true }     layer of disk0.qcow2 = disk0.qcow2.trial (same folder)
 *
 * The layer names its disk by file name only, so QEMU in WSL and qemu-img on Windows both find it.
 */
const fs = require('fs');
const path = require('path');
const U = require('./util');

const layerName = (file) => `${file}.trial`;
const VARS_SAVE = 'vars.fd.before-trial';

async function startTrial(m, id) {
  const vm = m.get(id);
  m.requireStopped(id, 'start a trial run');
  if (vm.trial) throw U.fail(409, 'A trial run is open already.');
  if (vm.template || vm.linkedTo || [...m.vms.values()].some((x) => x.linkedTo === id)) throw U.fail(409, 'Templates and linked clones have no trial run.');
  if (!vm.disks.length) throw U.fail(400, 'The VM has no disk.');
  if (vm.disks.some((k) => k.encrypted || k.inWsl || k.format !== 'qcow2')) throw U.fail(409, 'A trial run needs unencrypted qcow2 disks in the VM folder.');
  return m.withBusy(id, 'Starting a trial run', async () => {
    const dir = m.dirOf(id);
    const made = [];
    try {
      for (const k of vm.disks) {
        const layer = path.join(dir, layerName(k.file));
        fs.rmSync(layer, { force: true });
        await m.qhost.create(layer, null, { backing: k.file });
        made.push(layer);
      }
      const vars = path.join(dir, 'vars.fd');
      const hasVars = fs.existsSync(vars);
      if (hasVars) fs.copyFileSync(vars, path.join(dir, VARS_SAVE));
      m.save({ ...m.get(id), trial: { at: Date.now(), disks: vm.disks.map((k) => k.id), vars: hasVars } });
    } catch (e) { for (const f of made) fs.rmSync(f, { force: true }); throw e; }
    m.changed(id, 'updated');
    return { trial: true };
  });
}

/** keep: true writes the changes into the disks, false throws them away. */
async function endTrial(m, id, { keep } = {}) {
  const vm = m.get(id);
  if (!vm.trial) throw U.fail(409, 'No trial run is open.');
  m.requireStopped(id, 'end the trial run');
  if (typeof keep !== 'boolean') throw U.fail(400, 'Say whether the changes are kept.');
  return m.withBusy(id, 'Ending the trial run', async () => {
    const dir = m.dirOf(id);
    for (const k of vm.disks.filter((d) => vm.trial.disks.includes(d.id))) {
      const layer = path.join(dir, layerName(k.file));
      if (keep) {
        if (!fs.existsSync(layer)) continue; // written before an interrupted attempt
        await m.qhost.commit(layer);
      }
      fs.rmSync(layer, { force: true });
    }
    const saved = path.join(dir, VARS_SAVE);
    if (!keep && vm.trial.vars && fs.existsSync(saved)) fs.copyFileSync(saved, path.join(dir, 'vars.fd'));
    fs.rmSync(saved, { force: true });
    const { trial, ...rest } = m.get(id);
    m.save(rest);
    m.changed(id, 'updated');
    return { kept: keep };
  });
}

module.exports = { startTrial, endTrial, layerName, VARS_SAVE };
