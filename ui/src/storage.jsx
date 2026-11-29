import { HardDrive, Trash2, RotateCw } from 'lucide-react';
import { post, useApi, fmtBytes } from '@hostwerk/api';
import { Btn, TileEmpty, confirmDialog, toast } from '@hostwerk/ui';
import { t } from '@hostwerk/i18n';
import { go, run } from './common';

/* Disk space (server/storage.js): what the VMs take and what can go – nothing is deleted without a question. */
export function StorageCard() {
  const { data, reload } = useApi('/vms/storage', [], { live: false });
  const clean = async (what, title, text) => {
    if (!(await confirmDialog({ title, text, confirm: t('Delete'), danger: true }))) return;
    const r = await run(() => post('/vms/storage/cleanup', what));
    if (r) toast.success(t('{size} given back', { size: fmtBytes(r.freed) }));
    reload();
  };
  const unused = data ? data.images.filter((i) => !i.used) : [];
  const sum = (list) => list.reduce((a, x) => a + x.bytes, 0);
  const row = (key, title, sub, button) => (
    <div key={key} className="list-row-item">
      <HardDrive size={16} aria-hidden="true" />
      <div className="grow"><div className="list-row-title">{title}</div><div className="list-row-sub small muted">{sub}</div></div>
      {button}
    </div>
  );
  const del = (onClick) => <Btn className="btn xs" icon={Trash2} onClick={onClick}>Delete …</Btn>;
  return (
    <div className="card">
      <div className="card-head"><HardDrive size={16} aria-hidden="true" /><h3>{t('Disk space')}</h3><span className="grow" />{data && <span className="small muted">{data.free != null ? t('{used} used · {free} free', { used: fmtBytes(data.total), free: fmtBytes(data.free) }) : fmtBytes(data.total)}</span>}<Btn className="xs ghost" icon={RotateCw} onClick={reload} aria-label={t('Measure again')} title={t('Measure again')} /></div>
      {!data ? <TileEmpty icon={HardDrive} text="Measuring …" /> : (
        <div className="list-rows">
          {data.orphanBackups.map((b) => row(`b-${b.id}`, t('Backups of the deleted VM “{name}”', { name: b.name }), `${t('{n} backups', { n: b.count })} · ${fmtBytes(b.bytes)}`,
            del(() => clean({ orphanBackups: [b.id] }, t('Delete the backups of “{name}”?', { name: b.name }), t('The VM does not exist any more – without these backups nothing of it stays.')))))}
          {unused.length > 0 && row('images', t('Downloaded images no VM uses'), `${unused.map((i) => i.label).join(', ')} · ${fmtBytes(sum(unused))}`,
            del(() => clean({ images: true }, t('Delete the unused images?'), t('Hostwerk downloads them again when a new VM needs them.'))))}
          {data.leftovers.length > 0 && row('leftovers', t('Leftovers of interrupted steps'), `${data.leftovers.length} · ${fmtBytes(sum(data.leftovers))}`,
            del(() => clean({ leftovers: true }, t('Delete the leftovers?'), t('Half-written files of downloads, exports or conversions that did not finish.'))))}
          {data.engine && !data.engine.used && row('engine', t('macOS engine (WSL distribution)'), `${t('No macOS VM needs it.')} · ${fmtBytes(data.engine.bytes)}`,
            del(() => clean({ engine: true }, t('Remove the macOS engine?'), t('Hostwerk sets it up again with the next macOS VM.'))))}
          {data.vms.map((v) => row(`v-${v.id}`, v.name,
            [fmtBytes(v.bytes), v.backups ? t('backups {size}', { size: fmtBytes(v.backupBytes) }) : null, v.snapshots ? t('{n} snapshots', { n: v.snapshots }) : null].filter(Boolean).join(' · '),
            <Btn className="btn xs ghost" onClick={() => go(`${v.id}/hardware`)}>Disks</Btn>))}
          <div className="list-row-item"><div className="small muted">{t('To make a VM smaller: delete snapshots and backups you do not need, run “Free unused blocks” while it runs, then shut it down and use “Compact …” on its disk (with “Compress too” it shrinks further). Backups are always compressed.')}</div></div>
        </div>
      )}
    </div>
  );
}
