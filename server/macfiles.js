'use strict';
/*
 * Files of a running macOS VM over SSH – macOS has no guest agent. Hostwerk makes a key of its own (once per PC, in
 * <vms>/.ssh), the user adds its public half to the Mac account with one line in the Terminal and switches on "Remote
 * Login". No password is ever asked for or stored. The connection goes through a port of this PC (127.0.0.1) that leads
 * to the VM's SSH; the VM's host key is remembered on the first contact.
 *
 *   const f = new MacFiles({ root, run })
 *   await f.publicKey()                 → makes the key pair when missing
 *   f.setupCommand(pub)                 → the line for the Mac's Terminal
 *   await f.exec(target, script)        → stdout   (target: { id, user, port })
 *   f.pipeIn / f.pipeOut                → upload / download as streams
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const U = require('./util');
const GF = require('./guest-files');

const USER_RE = /^[a-z_][a-z0-9_.-]{0,31}$/i;
const TAB_FORMAT = '%HT%t%z%t%m%t%N';

function checkUser(u) {
  const s = String(u ?? '').trim();
  if (!USER_RE.test(s)) throw U.fail(400, 'Mac user name: the short name (letters, digits, ".", "_" or "-").');
  return s;
}
/** One folder: its real path, then one line per entry – like guest-files.js, with the stat of macOS. */
function listCommand(dir) {
  return `cd -- ${GF.shq(dir || '/')} && pwd -P && { stat -f '${TAB_FORMAT}' -- .[!.]* ..?* * 2>/dev/null | head -n ${GF.MAX_ENTRIES + 1}; true; }`;
}
function parseListing(out) {
  const lines = String(out || '').split('\n');
  const real = lines.shift() || '';
  // macOS says "Directory", "Symbolic Link", "Regular File" – the shared parser expects small letters
  return GF.parseListing([real, ...lines.map((l) => { const i = l.indexOf('\t'); return i < 0 ? l : l.slice(0, i).toLowerCase() + l.slice(i); })].join('\n'), false);
}
const mkdirCommand = (dir, name) => `mkdir -- ${GF.shq(GF.joinPath(GF.checkPath(dir), GF.checkName(name, false), false))}`;
const KEEP = new Set(['/', '/Applications', '/Library', '/System', '/Users', '/Users/Shared', '/Volumes', '/bin', '/cores', '/etc', '/opt', '/private', '/sbin', '/tmp', '/usr', '/var']);
function deleteCommand(target) {
  const p = GF.checkPath(target).replace(/\/+$/, '') || '/';
  if (!p.startsWith('/') || KEEP.has(p) || /^\/Users\/[^/]+$/.test(p) || /(^|\/)\.\.?(\/|$)/.test(p) || p.startsWith('/System/')) throw U.fail(400, 'This folder belongs to the system of the VM – it is not deleted from here.');
  return `rm -rf -- ${GF.shq(p)}`;
}
/** What ssh printed → a message a person can act on. */
function explain(text) {
  const t = String(text || '');
  if (/Permission denied \(publickey|Permission denied, please/i.test(t)) return U.fail(409, 'The VM refused the key – run the line shown on this page in the Terminal of macOS (with this Mac user).', null, 'MAC_KEY');
  if (/Connection (refused|reset|closed)|timed out|banner exchange/i.test(t)) return U.fail(409, 'macOS does not answer over SSH – switch on “Remote Login” (System Settings → General → Sharing) and wait until macOS has started.', null, 'MAC_SSH_OFF');
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(t)) return U.fail(409, 'The VM shows another SSH identity than before (macOS installed again?). Press “Forget identity” and try once more.', null, 'MAC_HOSTKEY');
  if (/Operation not permitted/i.test(t)) return U.fail(403, 'macOS protects this folder. Allow it under System Settings → General → Sharing → Remote Login (ⓘ) → full disk access for remote users.');
  if (/No such file|not a directory/i.test(t)) return U.fail(404, 'File not found in the VM.');
  return U.fail(500, 'The VM answered: {text}', { text: t.trim().split('\n').pop().slice(0, 300) || 'no answer' });
}

class MacFiles {
  constructor({ root, run = U.run, spawnFn = spawn, platform = process.platform }) {
    this.dir = path.join(root, '.ssh'); this.run = run; this.spawnFn = spawnFn; this.platform = platform;
  }
  get keyFile() { return path.join(this.dir, 'hostwerk_ed25519'); }
  knownFile(id) { return path.join(this.dir, `known_${U.checkId(id)}`); }
  tool(name) {
    if (this.platform !== 'win32') return name;
    const own = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'OpenSSH', `${name}.exe`);
    return fs.existsSync(own) ? own : name;
  }
  async publicKey() {
    const pub = `${this.keyFile}.pub`;
    if (!fs.existsSync(this.keyFile) || !fs.existsSync(pub)) {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.rmSync(this.keyFile, { force: true });
      const r = await this.run(this.tool('ssh-keygen'), ['-q', '-t', 'ed25519', '-N', '', '-C', 'hostwerk-vms', '-f', this.keyFile], { timeout: 30000 });
      if (r.code !== 0) throw U.fail(501, 'OpenSSH is missing on this PC (ssh-keygen). On Windows: Settings → System → Optional features → OpenSSH client.');
    }
    return fs.readFileSync(pub, 'utf8').trim();
  }
  setupCommand(pub) {
    return `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${String(pub).replace(/'/g, '')}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;
  }
  args({ id, user, port }, script) {
    return ['-i', this.keyFile, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new',
      '-o', `UserKnownHostsFile=${this.knownFile(id)}`, '-o', 'ConnectTimeout=8', '-p', String(port), `${checkUser(user)}@127.0.0.1`, `/bin/sh -c ${GF.shq(script)}`]; // not the login shell: zsh fails on a pattern without a match
  }
  async exec(target, script, { timeout = 60000 } = {}) {
    await this.publicKey();
    const r = await this.run(this.tool('ssh'), this.args(target, script), { timeout });
    if (r.code !== 0) throw explain(r.stderr || r.stdout);
    return r.stdout;
  }
  forget(id) { fs.rmSync(this.knownFile(id), { force: true }); fs.rmSync(`${this.knownFile(id)}.old`, { force: true }); }
  /** A stream into a file of the VM (written next to it and renamed, so a broken upload leaves nothing half). */
  pipeIn(target, file, source) {
    const part = `${file}.hostwerk-part`;
    const child = this.spawnFn(this.tool('ssh'), this.args(target, `cat > ${GF.shq(part)} && mv -f -- ${GF.shq(part)} ${GF.shq(file)}`), { windowsHide: true });
    return new Promise((resolve, reject) => {
      let err = ''; let bytes = 0;
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(bytes) : reject(explain(err))));
      source.on('data', (d) => { bytes += d.length; });
      source.on('aborted', () => child.kill());
      source.on('error', () => child.kill());
      child.stdin.on('error', () => {});
      source.pipe(child.stdin);
    });
  }
  /** A file of the VM into a writable stream. `onStart` runs before the first byte (headers). */
  pipeOut(target, file, sink, onStart = () => {}) {
    const child = this.spawnFn(this.tool('ssh'), this.args(target, `cat -- ${GF.shq(file)}`), { windowsHide: true });
    return new Promise((resolve, reject) => {
      let err = ''; let started = false;
      const begin = () => { if (!started) { started = true; onStart(); } };
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      child.stdout.on('data', (d) => { begin(); if (!sink.write(d)) { child.stdout.pause(); sink.once('drain', () => child.stdout.resume()); } });
      sink.once('close', () => child.kill());
      child.on('close', (code) => { if (code === 0) { begin(); sink.end(); resolve(); } else reject(explain(err)); });
    });
  }
}

module.exports = { MacFiles, listCommand, parseListing, mkdirCommand, deleteCommand, explain, checkUser };
