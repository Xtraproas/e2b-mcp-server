export interface PaginatorLike<T> {
  hasNext: boolean;
  nextItems(): Promise<T[]>;
}

export async function collectPages<T>(
  paginator: PaginatorLike<T>,
  maxPages = 5,
): Promise<{ items: T[]; hasMore: boolean }> {
  const items: T[] = [];
  let pagesRead = 0;
  while (paginator.hasNext && pagesRead < maxPages) {
    const page = await paginator.nextItems();
    items.push(...page);
    pagesRead += 1;
  }
  return { items, hasMore: paginator.hasNext };
}

export async function startBackgroundCommand(
  sandbox: any,
  command: string,
  options: Record<string, unknown>,
): Promise<{ processId: number; started: true }> {
  const handle = await sandbox.commands.run(command, { ...options, background: true });
  const processId = handle.pid;
  await handle.disconnect();
  return { processId, started: true };
}

export function serializeResult(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return { type: 'Uint8Array', byteLength: value.byteLength };
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    const output = value.map((entry) => serializeResult(entry, seen));
    seen.delete(value);
    return output;
  }
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'function' || key.toLowerCase().includes('token')) continue;
    output[key] = serializeResult(entry, seen);
  }
  seen.delete(value);
  return output;
}
