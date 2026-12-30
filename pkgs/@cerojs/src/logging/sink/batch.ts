/**
 * Collect the items that callers add before the next microtask, and pass them to one `send` call. The returned
 * promise settles with that `send` call. There is no timer, and no request waits for the items of a later batch.
 */
export function batchPerTick<T>(send: (items: T[]) => Promise<void>): (item: T) => Promise<void> {
  let batch: { readonly items: T[]; readonly sent: Promise<void> } | undefined;

  async function flush(items: T[]): Promise<void> {
    await null; // let the code that is running add the rest first
    batch = undefined;
    await send(items);
  }

  return (item) => {
    if (!batch) {
      const items: T[] = [];
      batch = { items, sent: flush(items) };
    }
    batch.items.push(item);
    return batch.sent;
  };
}
