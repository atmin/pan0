// SPDX-License-Identifier: AGPL-3.0-or-later
// The same gates outlive source changes. In particular, decode cannot be aborted.
class Gate {
  private waiters = new Set<() => void>();
  constructor(private free: number) {}
  get remaining() {
    return this.free;
  }

  async run<T>(amount: number, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (amount > this.free) {
      await new Promise<void>((resolve, reject) => {
        const remove = () => {
          this.waiters.delete(wake);
          signal.removeEventListener('abort', cancel);
        };
        const wake = () => {
          if (amount > this.free) return;
          remove();
          this.free -= amount;
          resolve();
        };
        const cancel = () => {
          remove();
          reject(signal.reason);
        };
        this.waiters.add(wake);
        signal.addEventListener('abort', cancel, { once: true });
      });
    } else this.free -= amount;
    try {
      signal.throwIfAborted();
      return await task();
    } finally {
      this.free += amount;
      for (const wake of this.waiters) wake();
    }
  }
}

export class ImageBudget {
  private bytes = new Gate(16 * 1024 ** 2);
  private reads = new Gate(4);
  private decodes = new Gate(2);

  get reservedBytes() {
    return 16 * 1024 ** 2 - this.bytes.remaining;
  }

  read<T>(signal: AbortSignal, load: () => Promise<T>) {
    return this.reads.run(1, signal, load);
  }

  withImage(
    length: number,
    signal: AbortSignal,
    read: () => Promise<Uint8Array>,
    upload: (image: ImageBitmap) => void,
  ) {
    // Include the encoded Blob copy as well as the range buffer.
    if (length < 1 || length > 8 * 1024 ** 2) throw Error('JPEG outside memory budget');
    return this.bytes.run(2 * length, signal, async () => {
      const data = await this.read(signal, read);
      return this.decodes.run(1, signal, async () => {
        const image = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
        try {
          signal.throwIfAborted();
          upload(image);
        } finally {
          image.close();
        }
      });
    });
  }
}
