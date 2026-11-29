'use strict';
/*
 * QEMU with KVM inside WSL2 – the engine for macOS guests on Windows. WHPX hands the guest the real CPU maker
 * (tried on a Ryzen 7800X3D with QEMU 11.1: the macOS kernel stops right after the boot loader hands over); KVM can
 * show the guest an Intel CPU, and WSL2 offers KVM (nested virtualisation) on Windows 11.
 *
 * Hostwerk keeps its own small distribution ("hostwerk-vms", Alpine with QEMU) and touches no other one. The VM folder
 * stays where it is on Windows; QEMU reaches it under /mnt/<drive>/… . QEMU's sockets listen on 127.0.0.1 inside WSL,
 * which Windows reaches as its own 127.0.0.1 (WSL's localhost forwarding) – QMP, VNC, serial console and port
 * forwardings work unchanged. The Windows process is wsl.exe: when it ends, QEMU ends with it.
 *
 *   const w = new WslHost({ run })
 *   await w.info()                    → { supported, wsl, distro, qemu, kvm, firmware, memoryMb, ready, note }
 *   w.launch(args, dir)               → { cmd, args } for Hostwerk's process (writes <dir>/qemu-start.sh)
 *   toWslPath('C:\\a\\b')             → '/mnt/c/a/b'
 */
const fs = require('fs');
const path = require('path');
const U = require('./util');

const DISTRO = 'hostwerk-vms';
const PACKAGES = ['qemu-system-x86_64', 'qemu-img', 'ovmf'];
const FIRMWARE_CODE = '/usr/share/qemu/edk2-x86_64-code.fd';
// wsl.exe -e starts programs without a login shell – the search path is set here, not taken from the distribution
const PATH_LINE = 'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** 'C:\\Users\\x\\vm' → '/mnt/c/Users/x/vm'. Network paths have no place under /mnt. */
function toWslPath(p) {
  const s = String(p || '');
  if (s.startsWith('/')) return s; // already a path inside WSL
  const inside = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(\\.*)$/i.exec(s);
  if (inside) return inside[1].replace(/\\/g, '/');
  const m = /^([A-Za-z]):[\\/]*(.*)$/.exec(s);
  if (!m) throw U.fail(400, 'This path cannot be used from WSL: {path}', { path: s });
  const rest = m[2].replace(/\\/g, '/');
  return `/mnt/${m[1].toLowerCase()}${rest ? `/${rest}` : ''}`;
}

/*
 * Disks kept inside Hostwerk's distribution (optional for macOS VMs): QEMU reads them without the bridge to the Windows
 * drive. Windows reaches the same file through \\wsl.localhost\<distribution>\… (qemu-img, backups, the move back).
 */
const DISK_DIR = '/var/lib/hostwerk-vms';
const linuxDiskPath = (vmId, file) => `${DISK_DIR}/${vmId}/${file}`;
const windowsDiskPath = (distro, vmId, file) => ['', '', 'wsl.localhost', distro, ...linuxDiskPath(vmId, file).split('/').filter(Boolean)].join('\\');

/** One word for sh: in single quotes, a quote inside as '\'' . */
function shq(s) { return `'${String(s).replace(/'/g, "'\\''")}'`; }

/** wsl.exe prints its own messages as UTF-16 – read as UTF-8 that leaves a NUL after every character. */
function clean(text) { return String(text || '').replace(/\u0000/g, '').replace(/\r/g, ''); }

/** Names from `wsl.exe -l -q`. */
function parseDistros(text) { return clean(text).split('\n').map((l) => l.trim()).filter(Boolean); }

/** The answer of the probe script inside the distribution. */
function parseProbe(text) {
  const t = clean(text);
  const v = /QEMU emulator version\s+(\d+\.\d+(?:\.\d+)?)/.exec(t);
  const mem = /^MEM=(\d+)$/m.exec(t);
  return { qemu: v ? v[1] : null, kvm: /^KVM=1$/m.test(t), firmware: /^FW=1$/m.test(t), memoryMb: mem ? Math.round(Number(mem[1]) / 1024) : null };
}

/**
 * CPU time and memory of one Linux process from `cat /proc/<pid>/stat /proc/<pid>/statm`.
 * → { ticks (user + system, 100 per second), rss (bytes) } or null
 */
function parseProcStat(text) {
  const lines = clean(text).split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const rest = lines[0].slice(lines[0].lastIndexOf(')') + 1).trim().split(/\s+/); // the name may hold spaces and brackets
  const ticks = Number(rest[11]) + Number(rest[12]); // utime, stime (fields 14 and 15)
  const pages = Number(lines[1].split(/\s+/)[1]);
  if (!Number.isFinite(ticks) || !Number.isFinite(pages)) return null;
  return { ticks, rss: pages * 4096 };
}

// Newer WSL kernels (seen with WSL 3.0.5, kernel 6.18) bring KVM as a module nobody loads by itself: without this
// /dev/kvm is missing after every restart of WSL. Harmless where KVM is built in or already there.
const LOAD_KVM = '[ -c /dev/kvm ] || modprobe kvm_amd 2>/dev/null || modprobe kvm_intel 2>/dev/null';

/** The start script: load KVM, let MSRs macOS reads that KVM does not know pass, then QEMU in place of sh. */
function startScript(args) {
  return ['#!/bin/sh', '# Written by Hostwerk for every start – changes are lost.', PATH_LINE, LOAD_KVM, 'echo 1 > /sys/module/kvm/parameters/ignore_msrs 2>/dev/null',`exec qemu-system-x86_64 ${args.map(shq).join(' ')}`, ''].join('\n');
}

const PROBE = PATH_LINE + '; ' + LOAD_KVM + '; qemu-system-x86_64 --version 2>/dev/null | head -n 1; [ -c /dev/kvm ] && echo KVM=1; [ -f /usr/share/qemu/edk2-x86_64-code.fd ] && echo FW=1; echo MEM=$(awk \'/MemTotal/ {print $2}\' /proc/meminfo)';

class WslHost {
  constructor({ run = U.run, platform = process.platform, distro = DISTRO } = {}) {
    this.runFn = run; this.platform = platform; this.distro = distro; this.cache = null;
  }

  /** Runs a program as root inside Hostwerk's distribution (no Linux shell in between: -e). */
  exec(argv, opts) { return this.runFn('wsl.exe', ['-d', this.distro, '-u', 'root', '-e', ...argv], { timeout: 60000, ...opts }); }

  async info({ fresh = false } = {}) {
    if (this.cache && !fresh) return this.cache;
    const out = { supported: this.platform === 'win32', wsl: false, distro: false, name: this.distro, qemu: null, kvm: false, firmware: null, memoryMb: null, ready: false, note: null };
    if (!out.supported) { this.cache = out; return out; }
    const l = await this.runFn('wsl.exe', ['-l', '-q'], { timeout: 20000 });
    // no distribution at all → exit code ≠ 0, but WSL itself is there; wsl.exe missing → code -1
    out.wsl = l.code !== -1 && !/is not recognized|nicht erkannt|ENOENT/i.test(clean(l.stderr));
    if (!out.wsl) { out.note = 'no-wsl'; this.cache = out; return out; }
    out.distro = parseDistros(l.stdout).includes(this.distro);
    if (!out.distro) { out.note = 'no-distro'; this.cache = out; return out; }
    const p = parseProbe((await this.exec(['sh', '-c', PROBE], { timeout: 60000 })).stdout);
    out.qemu = p.qemu; out.kvm = p.kvm; out.memoryMb = p.memoryMb;
    out.firmware = p.firmware ? { code: FIRMWARE_CODE } : null;
    out.ready = !!(p.qemu && p.kvm && p.firmware);
    out.note = !p.qemu ? 'no-qemu' : !p.kvm ? 'no-kvm' : !p.firmware ? 'no-firmware' : null;
    this.cache = out;
    return out;
  }

  /**
   * Sets the distribution up: imports the Alpine root file system `tar` into `dir` (WSL keeps its disk there) and
   * installs QEMU. Safe to call again – an existing distribution only gets the packages.
   */
  async setup({ tar, dir, log = () => {} }) {
    let i = await this.info({ fresh: true });
    if (!i.wsl) throw U.fail(428, 'WSL is not installed on this PC. Open a terminal as administrator, run “wsl --install --no-distribution” and restart Windows.', null, 'NO_WSL');
    if (!i.distro) {
      fs.mkdirSync(dir, { recursive: true });
      const r = await this.runFn('wsl.exe', ['--import', this.distro, dir, tar, '--version', '2'], { timeout: 5 * 60000 });
      log(clean(`${r.stdout}\n${r.stderr}`).trim());
      if (r.code !== 0) throw new Error(U.T('WSL could not create the distribution: {text}', { text: clean(r.stderr || r.stdout).trim().split('\n').pop() || `code ${r.code}` }));
    }
    const a = await this.exec(['sh', '-c', `${PATH_LINE}; apk add --no-cache ${PACKAGES.join(' ')}`], { timeout: 15 * 60000 });
    log(clean(`${a.stdout}\n${a.stderr}`).trim().slice(-2000));
    if (a.code !== 0) throw new Error(U.T('QEMU could not be installed in WSL: {text}', { text: clean(a.stderr || a.stdout).trim().split('\n').pop() || `code ${a.code}` }));
    i = await this.info({ fresh: true });
    if (!i.kvm) throw U.fail(500, 'WSL offers no KVM on this PC. It needs Windows 11, virtualisation switched on in the BIOS/UEFI and nested virtualisation in WSL (the default; “nestedVirtualization=false” in .wslconfig switches it off).', null, 'NO_KVM');
    if (!i.ready) throw new Error(U.T('QEMU in WSL is not complete ({note}).', { note: i.note }));
    return i;
  }

  /** Removes Hostwerk's distribution with everything in it (VM folders live on Windows and stay). */
  async remove() {
    const r = await this.runFn('wsl.exe', ['--unregister', this.distro], { timeout: 2 * 60000 });
    this.cache = null;
    return r.code === 0;
  }

  /** What Hostwerk's process starts: wsl.exe running the start script of this VM. */
  launch(args, dir) {
    const script = path.join(dir, 'qemu-start.sh');
    fs.writeFileSync(script, startScript(args));
    return { cmd: 'wsl.exe', args: ['-d', this.distro, '-u', 'root', '-e', 'sh', toWslPath(script)] };
  }
}

module.exports = { DISK_DIR, linuxDiskPath, windowsDiskPath, parseProcStat, WslHost, toWslPath, shq, clean, parseDistros, parseProbe, startScript, DISTRO, PACKAGES, FIRMWARE_CODE };
