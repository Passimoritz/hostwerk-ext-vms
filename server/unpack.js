'use strict';
/*
 * Images that only come packed. A .tar.xz goes through the tar of the system (Windows brings one that reads xz); a single
 * .xz or .bz2 file needs tools Windows lacks – there they run in Hostwerk's WSL distribution.
 *
 *   await unpack('tar' | 'xz' | 'bz2', src, dest, { platform, run, wsl })
 */
const fs = require('fs');
const path = require('path');
const U = require('./util');
const { toWslPath, shq } = require('./wsl');

const HOUR = 3600000;
const failed = (r) => new Error(U.T('The download could not be unpacked: {text}', { text: String(r.stderr || r.stdout || `code ${r.code}`).trim().split('\n').pop() }));

async function unpack(kind, src, dest, { platform = process.platform, run = U.run, wsl = null } = {}) {
  const part = `${dest}.part`;
  fs.rmSync(part, { recursive: true, force: true });
  try {
    if (kind === 'tar') {
      fs.mkdirSync(part, { recursive: true });
      const tar = platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
      const r = await run(tar, ['-xf', src, '-C', part], { timeout: HOUR });
      if (r.code !== 0) throw failed(r);
      // one disk image inside – the largest file is it
      const files = fs.readdirSync(part).map((n) => path.join(part, n)).filter((f) => fs.statSync(f).isFile()).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
      if (!files.length) throw new Error(U.T('The download could not be unpacked: {text}', { text: 'empty archive' }));
      fs.renameSync(files[0], dest);
      return dest;
    }
    const tool = kind === 'xz' ? 'unxz' : kind === 'bz2' ? 'bunzip2' : null;
    if (!tool) throw new Error(`unknown packing ${kind}`);
    let r;
    if (platform === 'win32') {
      if (!wsl) throw U.fail(428, 'This image only comes packed, and unpacking it on Windows needs WSL. Download it from its page, unpack it and use “Existing disk” or your own ISO.');
      const pkg = kind === 'xz' ? 'xz' : 'bzip2';
      r = await wsl.exec(['sh', '-c', `export PATH=/usr/sbin:/usr/bin:/sbin:/bin; command -v ${tool} >/dev/null || apk add --no-cache ${pkg} >/dev/null; ${tool} -c ${shq(toWslPath(src))} > ${shq(toWslPath(part))}`], { timeout: HOUR });
    } else {
      r = await run('sh', ['-c', `${kind === 'xz' ? 'xz' : 'bzip2'} -dc ${shq(src)} > ${shq(part)}`], { timeout: HOUR });
    }
    if (r.code !== 0) throw failed(r);
    fs.renameSync(part, dest);
    return dest;
  } finally { fs.rmSync(part, { recursive: true, force: true }); }
}

/** The name the unpacked file gets: 'x.qcow2.xz' → 'x.qcow2', 'x.iso.bz2' → 'x.iso', 'x.tar.xz' → 'x.raw'. */
const unpackedName = (file) => (/\.tar\.(xz|gz|bz2)$/i.test(file) ? file.replace(/\.tar\.(xz|gz|bz2)$/i, '.raw') : file.replace(/\.(xz|bz2)$/i, ''));

module.exports = { unpack, unpackedName };
