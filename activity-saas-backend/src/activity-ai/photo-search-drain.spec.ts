import express from 'express';
import request from 'supertest';
import { EventEmitter } from 'node:events';
import { photoSearchDrain } from './photo-search-drain';

it('finishes an in-flight search on restart and gates new searches before charging', async () => {
  const app = express();
  const { track, drain } = photoSearchDrain();
  let finish!: () => void;
  let started!: () => void;
  const called = new Promise<void>(resolve => { started = resolve; });
  const paidSearch = jest.fn();
  app.post('/lookup', track, (_req, res) => {
    paidSearch();
    finish = () => res.json({ photos: ['original response'] });
    started();
  });
  app.get('/other', (_req, res) => res.sendStatus(200));
  const active = request(app).post('/lookup').expect(200).then(res => res.body);
  await called;
  const stopped = jest.fn();
  const done = drain().then(stopped);
  try {
    await request(app).post('/lookup').expect(503).expect(res => {
      expect(res.body.code).toBe('PHOTO_SEARCH_RESTARTING');
    });
    await request(app).get('/other').expect(200);
    expect(paidSearch).toHaveBeenCalledTimes(1);
    expect(stopped).not.toHaveBeenCalled();
  } finally { finish(); }
  expect(await active).toEqual({ photos: ['original response'] });
  await done;
  expect(stopped).toHaveBeenCalledTimes(1);
});

it('releases a disconnected search and caps waiting for a stalled connection', async () => {
  jest.useFakeTimers();
  try {
    const { track, drain } = photoSearchDrain();
    const closed = new EventEmitter();
    track({ method:'POST' } as any, closed as any, jest.fn());
    closed.emit('close');
    await drain();
    expect(jest.getTimerCount()).toBe(0);

    const stalled = photoSearchDrain();
    stalled.track({ method:'POST' } as any, new EventEmitter() as any, jest.fn());
    const done = stalled.drain();
    await jest.advanceTimersByTimeAsync(52_000);
    await done;
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});
