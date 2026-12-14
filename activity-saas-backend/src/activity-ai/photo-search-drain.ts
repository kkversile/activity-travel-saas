import type { RequestHandler } from 'express';

// A systemd restart must not tear down an in-flight paid lookup. Keep the
// other routes available during the drain, but reject new searches before
// the controller consumes quota. Release on completion or client disconnect.
export function photoSearchDrain(): { track: RequestHandler; drain: () => Promise<void> } {
  let stopping = false;
  const pending = new Set<Promise<void>>();
  const track: RequestHandler = (req, res, next) => {
    if (req.method !== 'POST') return next();
    if (stopping) {
      res.status(503).json({ code: 'PHOTO_SEARCH_RESTARTING', message: 'Photo search is restarting. Try again shortly.' });
      return;
    }
    const done = new Promise<void>(resolve => {
      res.once('finish', resolve);
      res.once('close', resolve);
    });
    pending.add(done);
    void done.then(() => pending.delete(done));
    next();
  };

  async function drain() {
    stopping = true;
    // 30s for OpenAI plus two 9.5s Commons attempts, within systemd's 90s.
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([Promise.all(pending), new Promise<void>(resolve => {
        timer = setTimeout(resolve, 52_000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { track, drain };
}
