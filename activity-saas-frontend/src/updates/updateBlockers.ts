import { useLayoutEffect, useSyncExternalStore } from 'react';

type Block = 'busy' | 'editing' | 'quiet';
const holds = new Map<symbol, Block>();
const listeners = new Set<() => void>();

export function getUpdateBlock(): Block | undefined {
  const active = [...holds.values()];
  return active.includes('quiet') ? 'quiet' : active.includes('busy') ? 'busy' : active[0];
}

export function beginUpdateBlock(block: Block = 'busy') {
  const hold = Symbol();
  const notify = () => listeners.forEach(listener => listener());
  holds.set(hold, block);
  notify();
  return () => { if (holds.delete(hold)) notify(); };
}

export async function whileUpdateBlocked<T>(work: () => Promise<T>, block: Block = 'busy') {
  const release = beginUpdateBlock(block);
  try { return await work(); }
  finally { release(); }
}

export function useAppUpdateBlock(block: Block | false | undefined) {
  useLayoutEffect(() => block ? beginUpdateBlock(block) : undefined, [block]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useUpdateBlock() {
  return useSyncExternalStore(subscribe, getUpdateBlock);
}
