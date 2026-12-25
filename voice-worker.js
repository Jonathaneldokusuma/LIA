import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// One local worker retains HuBERT, pitch detection and Amiya weights between jobs.
export class VoiceWorker {
  constructor(executable, args, options = {}) {
    this.executable = executable; this.args = args; this.options = options;
    this.pending = new Map(); this.sequence = 0;
  }
  start() {
    if (this.child) return;
    const {label, ...spawnOptions} = this.options;
    const child = spawn(this.executable, this.args, {...spawnOptions, windowsHide:true, stdio:['pipe','pipe','pipe']});
    this.child = child; this.errors = '';
    this.armIdle();
    createInterface({input:child.stdout}).on('line', line => {
      if (line.startsWith('RVC_CHUNK ')) this.onProgress?.(line);
      if (!line.startsWith('LIA_RVC_RESULT ')) return;
      try {
        const result = JSON.parse(line.slice(15));
        const job = this.pending.get(result.id);
        if (!job) return;
        this.pending.delete(result.id); clearTimeout(job.timer);
        if (result.ok) job.resolve(result);
        else job.reject(Object.assign(new Error(result.error), {stderr:this.errors}));
        this.armIdle();
      } catch (error) { this.fail(error, child); }
    });
    child.stderr.on('data', bytes => { this.errors = (this.errors + bytes).slice(-16000); });
    child.stdin.on('error', error => this.fail(error, child));
    child.on('error', error => this.fail(error, child));
    child.on('exit', (code, signal) => this.fail(Object.assign(new Error(`Voice worker exited (${code ?? signal})`), {stderr:this.errors}), child));
  }
  armIdle() {
    clearTimeout(this.idle);
    if (!this.pending.size) { this.idle = setTimeout(() => this.close(), 300000); this.idle.unref(); }
  }
  fail(error, child = this.child) {
    if (child !== this.child) return;
    this.child = undefined; clearTimeout(this.idle);
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(error); }
    this.pending.clear();
    child?.stdin.destroy();
    if (child && child.exitCode == null && child.signalCode == null) {
      if (process.platform === 'win32') {
        // Windows virtualenv Python uses a launcher process; stop its child too.
        const stopper = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {windowsHide:true, stdio:'ignore'});
        stopper.on('error', () => child.kill()); stopper.unref();
      } else child.kill();
    }
  }
  run(args, timeout = 240000) {
    this.start(); clearTimeout(this.idle);
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => this.fail(new Error(`${this.options.label || 'Amiya voice conversion'} timed out`)), timeout);
      this.pending.set(id, {resolve,reject,timer});
      this.child.stdin.write(JSON.stringify({id,args}) + '\n');
    });
  }
  close() { this.fail(new Error('Voice worker stopped')); }
}
