/**
 * Collect what is added without an `await` in between, and send it in one go. The promise settles once
 * the item was sent. There is no timer, and one request never waits for the items of another.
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
