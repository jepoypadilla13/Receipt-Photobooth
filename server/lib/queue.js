// In-memory single-worker print queue. Jobs are processed serially so a slow
// printer can never block the HTTP path or interleave bytes from two prints.

let nextId = 1;
const jobs = [];
let active = null;
let workerRunning = false;
const listeners = new Set();

function snapshot() {
  return {
    active: active && { id: active.id, status: active.status, copies: active.copies, copyIndex: active.copyIndex },
    pending: jobs.map(j => ({ id: j.id, copies: j.copies })),
  };
}

function emit() {
  const snap = snapshot();
  for (const l of listeners) { try { l(snap); } catch {} }
}

function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

async function runWorker() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (jobs.length) {
      const job = jobs.shift();
      active = job;
      job.status = 'printing';
      emit();
      try {
        for (let i = 0; i < job.copies; i++) {
          job.copyIndex = i + 1;
          emit();
          await job.run();
        }
        job.status = 'done';
        job.resolve();
      } catch (err) {
        job.status = 'error';
        job.error = err.message;
        job.reject(err);
      }
      emit();
      active = null;
    }
  } finally {
    workerRunning = false;
    emit();
  }
}

function enqueue(run, { copies = 1, label = '' } = {}) {
  return new Promise((resolve, reject) => {
    const job = { id: nextId++, run, copies, copyIndex: 0, label, status: 'queued', resolve, reject };
    jobs.push(job);
    emit();
    runWorker();
  });
}

module.exports = { enqueue, snapshot, subscribe };
