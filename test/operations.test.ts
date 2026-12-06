import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPages, startBackgroundCommand, serializeResult } from '../src/operations.ts';

test('collectPages retrieves pages until exhausted and respects page cap', async () => {
  const pages = [[1, 2], [3], [4]];
  let index = 0;
  const paginator = {
    hasNext: true,
    async nextItems() {
      const page = pages[index++];
      this.hasNext = index < pages.length;
      return page;
    },
  };
  assert.deepEqual(await collectPages(paginator, 2), { items: [1, 2, 3], hasMore: true });
});

test('startBackgroundCommand disconnects its stream but leaves process running', async () => {
  let disconnected = false;
  const sandbox = {
    commands: {
      async run(command: string, options: Record<string, unknown>) {
        assert.equal(command, 'npm run build');
        assert.equal(options.background, true);
        return { pid: 321, async disconnect() { disconnected = true; } };
      },
    },
  };
  const result = await startBackgroundCommand(sandbox, 'npm run build', {});
  assert.deepEqual(result, { processId: 321, started: true });
  assert.equal(disconnected, true);
});

test('serializeResult handles dates, byte arrays and nested SDK values', () => {
  const result = serializeResult({ at: new Date('2026-01-01T00:00:00Z'), data: new Uint8Array([65, 66]) });
  assert.deepEqual(result, { at: '2026-01-01T00:00:00.000Z', data: { type: 'Uint8Array', byteLength: 2 } });
});

test('serializeResult preserves repeated non-circular objects', () => {
  const shared = { value: 7 };
  assert.deepEqual(serializeResult({ first: shared, second: shared }), {
    first: { value: 7 },
    second: { value: 7 },
  });
});
