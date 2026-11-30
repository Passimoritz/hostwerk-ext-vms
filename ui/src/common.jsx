import { useEffect, useRef, useState } from 'react';
import { Monitor, Server, AppWindow, Box, Layers } from 'lucide-react';
import { SvcImage } from '@hostwerk/kit';
import { fmtBytes } from '@hostwerk/api';
import { toast } from '@hostwerk/ui';
import { t } from '@hostwerk/i18n';

export const BASE = '#/vms';
export const go = (p = '') => { location.hash = `${BASE.slice(1)}${p ? `/${p}` : ''}`; };

export const STATE = {
  running: { label: 'Running', pill: 'running' },
  paused: { label: 'Paused', pill: 'starting' },
  starting: { label: 'Starting', pill: 'starting' },
  stopping: { label: 'Shutting down', pill: 'starting' },
  stopped: { label: 'Off', pill: 'stopped' },
  saved: { label: 'Saved', pill: 'stopped' },
  error: { label: 'Error', pill: 'error' },
};
export const stateOf = (v) => (v.creating ? 'starting' : (v.status && v.status.state) || 'stopped');
/** Namen vergleichen wie ein Mensch: ohne Groß/Klein und Leerzeichen am Rand. */
export const nameKey = (n) => String(n || '').trim().toLowerCase();
/** Namen, die mehr als eine VM trägt (als nameKey). */
export function dupNames(vms) {
  const seen = new Map();
  for (const v of vms || []) { const k = nameKey(v.name); if (k) seen.set(k, (seen.get(k) || 0) + 1); }
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}
export const isOn = (s) => ['running', 'paused', 'starting', 'stopping'].includes(s);

export function OsIcon({ vm, size = 18 }) {
  const Icon = vm.template ? Box : vm.osType === 'windows' ? AppWindow : vm.osType === 'linux' ? Server : Monitor;
  return <Icon size={size} aria-hidden="true" />;
}

/** Colour of a VM's icon tile – by system, like the brand colours in Hostwerk's "New" menu. */
export function osColor(vm) {
  if (vm.template) return '#10b981';
  const label = String(vm.osLabel || '').toLowerCase();
  if (vm.osType === 'windows') return '#0078d4';
  if (/ubuntu/.test(label)) return '#e95420';
  if (/debian/.test(label)) return '#d70a53';
  if (/fedora/.test(label)) return '#3c6eb4';
  if (/alma|rocky|centos|red hat/.test(label)) return '#0f4266';
  if (/alpine/.test(label)) return '#0d597f';
  if (vm.osType === 'linux') return '#f59e0b';
  return '#64748b';
}

/**
 * Logo of the VM's system through Hostwerk's icon service (kind "vm", sources from server/logos.js – found once,
 * kept, changeable with the pencil like every service picture). Until one is found, or when there is none: the colour
 * tile of the system. small = the 30 px icon of a page title. VirtualBox VMs: vboxUuid + their OS type as hint.
 */
export function VmLogo({ vm, vboxUuid, osType, small = false }) {
  const c = vboxUuid ? '#2563eb' : osColor(vm);
  const tile = (
    <span className={`svc-icon${small ? ' vm-h1-icon' : ''}`} style={{ background: `linear-gradient(135deg, ${c}, ${c}aa)` }}>
      {vboxUuid ? <Layers size={small ? 18 : 20} aria-hidden="true" /> : <OsIcon vm={vm} size={small ? 18 : 20} />}
    </span>
  );
  return <SvcImage kind="vm" id={vboxUuid ? ["vbox", vboxUuid].join("-") : vm.id} hint={vboxUuid ? osType : undefined} size={small ? 30 : undefined} className={small ? 'ico' : 'svc-icon'} fallback={tile} />;
}

/** First IPv4 address the guest agent reports (not loopback) – null while the agent is quiet. */
export function ipOf(vm) {
  const a = vm.status && vm.status.agent;
  const x = a && a.ok && (a.addresses || []).find((y) => y.type === 'ipv4' && !/^127\./.test(y.ip));
  return x ? x.ip : null;
}

/** Breadcrumbs like Hostwerk's detail pages: Virtual machines / … / name. items: [[route|null, label], …] */
export function Crumbs({ items }) {
  return (
    <div className="crumbs small" style={{ marginBottom: 6 }}>
      <a href={BASE}>{t('Virtual machines')}</a>
      {items.map(([route, label], i) => <span key={i} style={{ display: 'contents' }}><span>/</span>{route ? <a href={`${BASE}/${route}`}>{label}</a> : <span>{label}</span>}</span>)}
    </div>
  );
}

export const mem = (mb) => (mb >= 1024 ? `${Math.round(mb / 102.4) / 10} GB` : `${mb} MB`);
/** How long since a moment (ms since 1970), short: “4 min”, “2 h 5 min”, “3 d 4 h”. */
export function since(time, now = Date.now()) {
  const min = Math.max(0, Math.floor((now - time) / 60000));
  if (min < 1) return t('less than a minute');
  if (min < 60) return t('{n} min', { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('{h} h {m} min', { h, m: min % 60 });
  return t('{d} d {h} h', { d: Math.floor(h / 24), h: h % 24 });
}
export const gb = (bytes) => (bytes == null ? '–' : fmtBytes(bytes));

export function copy(text) {
  navigator.clipboard.writeText(text).then(() => toast.success(t('Copied'))).catch(() => toast.error(t('Could not copy')));
}

/** Runs an API call; errors become a toast. → result, or false on error. */
/**
 * Settings save themselves: a moment after the last change `save()` runs (→ true when stored). A change that is still
 * waiting is stored when the form goes away (other tab, other VM). → 'idle' | 'pending' | 'saving' | 'saved' | 'error' |
 * 'invalid' for the small note next to the title (SaveNote).
 */
export function useAutoSave(value, { dirty, valid = true, save, delay = 800 }) {
  const [state, setState] = useState('idle');
  const saveRef = useRef(save); saveRef.current = save;
  const timer = useRef(null);
  // first, so its clean-up runs before the one below forgets the timer
  useEffect(() => {
    const flush = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; saveRef.current(); } };
    window.addEventListener('pagehide', flush); // the page is closed or loaded again while a change still waits
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, []);
  const key = JSON.stringify(value);
  useEffect(() => {
    if (!dirty) return undefined;
    if (!valid) { setState('invalid'); return undefined; }
    setState('pending');
    timer.current = setTimeout(async () => { timer.current = null; setState('saving'); setState((await saveRef.current()) ? 'saved' : 'error'); }, delay);
    return () => { clearTimeout(timer.current); timer.current = null; };
  }, [key, dirty, valid]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
/** What happened to the last change – in place of a Save button. */
export function SaveNote({ state, invalid }) {
  const text = state === 'pending' || state === 'saving' ? t('Saving …') : state === 'saved' ? t('Saved') : state === 'error' ? t('Not saved') : state === 'invalid' ? invalid || t('Not saved') : '';
  return text ? <span className={`small ${state === 'error' || state === 'invalid' ? 'vm-save-err' : 'muted'}`} role="status">{text}</span> : null;
}

export async function run(fn, ok) {
  try { const r = await fn(); if (ok) toast.success(t(ok)); return r ?? true; } catch (e) { toast.error(e.message); return false; }
}
