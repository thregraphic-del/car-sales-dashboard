// Background jobs: a long upload or reading keeps running while the learner moves to another page.
// A small bar above the tabs shows what is running; tapping it opens the practice page.
let running = 0;
let text = '';
let bar = null;

function paint() {
  if (!running) {
    bar?.remove();
    bar = null;
    return;
  }
  if (!bar) {
    bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'bg-job';
    bar.addEventListener('click', () => { location.hash = '#/words?tab=practice'; });
    document.body.appendChild(bar);
  }
  bar.textContent = `⏳ ${text} — اضغط لتتدرّب وقت ما ينتظر`;
}

/** Start a job: set(msg) shows progress, done() ends it (also after an error). */
export function startJob(label) {
  running += 1;
  text = label;
  paint();
  let closed = false;
  // a job that never ends must not leave the bar (and its «go to practice» tap) on screen for ever
  const guard = setTimeout(() => job.done(), 4 * 60 * 1000);
  const job = {
    set(msg) {
      if (closed) return;
      text = `${label} · ${msg}`;
      paint();
    },
    done() {
      if (closed) return;
      closed = true;
      clearTimeout(guard);
      running -= 1;
      text = '';
      paint();
    },
  };
  return job;
}
