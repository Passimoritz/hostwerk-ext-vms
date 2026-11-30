import { useState } from 'react';
import { Layers, Plus, Play, Square, PenLine, Trash2, ArrowUp, ArrowDown, X } from 'lucide-react';
import { post, put, del, useApi, waitJob } from '@hostwerk/api';
import { Btn, Field, Modal, TileEmpty, confirmDialog, toast } from '@hostwerk/ui';
import { t } from '@hostwerk/i18n';
import { run } from './common';

/* VM groups (server/groups.js): start several VMs in order, shut them down in reverse. */
function Editor({ group, vms, onClose, onSaved }) {
  const [name, setName] = useState(group.name || '');
  const [ids, setIds] = useState(group.vms || []);
  const [delay, setDelay] = useState(group.delaySec ?? 10);
  const byId = new Map(vms.map((v) => [v.id, v]));
  const rest = vms.filter((v) => !v.template && !ids.includes(v.id));
  const move = (i, d) => setIds((x) => { const n = [...x]; const [it] = n.splice(i, 1); n.splice(i + d, 0, it); return n; });
  const save = async () => {
    const body = { name: name.trim(), vms: ids, delaySec: Number(delay) };
    if (await run(() => (group.id ? put(`/vms/groups/${group.id}`, body) : post('/vms/groups', body)), 'Saved')) onSaved();
  };
  return (
    <Modal title={group.id ? t('Edit group') : t('New group')} subtitle="Started from top to bottom, shut down from bottom to top." onClose={onClose}
      footer={<><div className="grow" /><Btn className="btn" onClick={onClose}>Cancel</Btn><Btn className="btn primary" disabled={!name.trim() || !ids.length} onClick={save}>Save</Btn></>}>
      <div className="stack">
        <Field label="Name"><input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Virtual machines">
          <div className="list-rows">{ids.map((id, i) => (
            <div key={id} className="list-row-item"><span className="grow">{i + 1}. {(byId.get(id) || {}).name || id}</span>
              <Btn className="btn xs ghost" icon={ArrowUp} disabled={i === 0} aria-label={t('Earlier')} title={t('Earlier')} onClick={() => move(i, -1)} />
              <Btn className="btn xs ghost" icon={ArrowDown} disabled={i === ids.length - 1} aria-label={t('Later')} title={t('Later')} onClick={() => move(i, 1)} />
              <Btn className="btn xs ghost" icon={X} aria-label={t('Remove')} title={t('Remove')} onClick={() => setIds((x) => x.filter((y) => y !== id))} />
            </div>))}</div>
          {rest.length > 0 && <select className="select" value="" aria-label={t('Add a VM')} onChange={(e) => { if (e.target.value) setIds((x) => [...x, e.target.value]); }}><option value="">{t('Add a VM')}</option>{rest.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>}
        </Field>
        <Field label="Pause between two starts (seconds)"><input className="input" type="number" min={0} max={600} value={delay} onChange={(e) => setDelay(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function GroupsCard() {
  const { data, reload } = useApi('/vms/groups', [], { live: false });
  const { data: vmData } = useApi('/vms', [], { live: false });
  const [edit, setEdit] = useState(null);
  const vms = (vmData && vmData.vms) || [];
  const list = (data && data.groups) || [];
  const act = async (g, what) => {
    const r = await run(() => post(`/vms/groups/${g.id}/${what}`));
    if (r && r.job) { await waitJob(r.job).then(() => toast.success(what === 'start' ? t('Group started') : t('Group shut down'))).catch((e) => toast.error(e.message)); reload(); }
  };
  const remove = async (g) => { if (await confirmDialog({ title: t('Delete group “{name}”?', { name: g.name }), text: t('The VMs stay.'), confirm: t('Delete'), danger: true })) { if (await run(() => del(`/vms/groups/${g.id}`))) reload(); } };
  return (
    <div className="card">
      <div className="card-head"><Layers size={16} aria-hidden="true" /><h3>{t('Groups')}</h3><span className="grow" /><Btn className="sm" icon={Plus} disabled={!vms.length} onClick={() => setEdit({})}>New …</Btn></div>
      {!list.length ? <TileEmpty icon={Layers} text="No group yet – start several VMs together, in order." /> : (
        <div className="list-rows">{list.map((g) => (
          <div key={g.id} className="list-row-item"><Layers size={16} aria-hidden="true" />
            <div className="grow"><div className="list-row-title">{g.name}{g.running > 0 && <span className="badge ok">{t('{n} running', { n: g.running })}</span>}</div><div className="list-row-sub small muted">{g.members.map((x) => x.name).join(' → ')}</div></div>
            <Btn className="btn xs" icon={Play} disabled={g.running === g.members.length} onClick={() => act(g, 'start')}>Start</Btn>
            <Btn className="btn xs" icon={Square} disabled={!g.running} onClick={() => act(g, 'stop')}>Shut down</Btn>
            <Btn className="btn xs ghost" icon={PenLine} aria-label={t('Edit group')} title={t('Edit group')} onClick={() => setEdit(g)} />
            <Btn className="btn xs ghost" icon={Trash2} aria-label={t('Delete')} title={t('Delete')} onClick={() => remove(g)} />
          </div>))}</div>
      )}
      {edit && <Editor group={edit} vms={vms} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
