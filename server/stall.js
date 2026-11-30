'use strict';
/*
 * A system that installs or updates itself writes and computes all the time. When it does next to nothing for a quarter
 * of an hour, it probably hangs (seen live: a macOS upgrade stood at the same progress bar – no disk traffic, a few
 * percent of one core). Pure bookkeeping; the runtime feeds it once a minute while a VM installs.
 *
 *   const s = new StallWatch();  s.add({ t, bytes, cores })  → minutes without activity (0 = busy or too early)
 */
const WINDOW = 15 * 60000;
const QUIET_BYTES = 2 * 1048576; // read + written in the whole window
const QUIET_CORES = 0.25; // average load, in cores

class StallWatch {
  constructor() { this.samples = []; }
  add(sample) {
    const last = this.samples[this.samples.length - 1];
    if (last && sample.bytes < last.bytes) this.samples = []; // QEMU started again: its counters start at zero
    this.samples.push(sample);
    // back from now: how long has it been quiet?
    let from = this.samples.length - 1;
    let load = sample.cores || 0;
    for (let i = from - 1; i >= 0; i--) {
      const n = this.samples.length - i;
      const avg = (load + (this.samples[i].cores || 0)) / n;
      if (sample.bytes - this.samples[i].bytes > QUIET_BYTES || avg > QUIET_CORES) break;
      load += this.samples[i].cores || 0;
      from = i;
    }
    const quiet = sample.t - this.samples[from].t;
    this.samples = this.samples.slice(-90);
    return quiet >= WINDOW ? Math.floor(quiet / 60000) : 0;
  }
}

module.exports = { StallWatch, WINDOW };
