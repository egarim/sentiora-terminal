import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeFrame, createFrameDecoder, MAX_FRAME_BYTES } from '../src/pty-host-protocol.js';

test('a frame round-trips', () => {
  const decoder = createFrameDecoder();
  const messages = decoder.push(encodeFrame({ ev: 'data', id: 7, data: 'hi' }));
  assert.deepEqual(messages, [{ ev: 'data', id: 7, data: 'hi' }]);
  assert.equal(decoder.pending, 0);
});

test('a frame split across chunks is reassembled', () => {
  const decoder = createFrameDecoder();
  const frame = encodeFrame({ ev: 'data', id: 1, data: 'x'.repeat(1000) });

  // One byte at a time: the worst case a pipe can produce.
  const out = [];
  for (const byte of frame) out.push(...decoder.push(Buffer.from([byte])));

  assert.equal(out.length, 1, 'exactly one message must come out of 1000+ chunks');
  assert.equal(out[0].data.length, 1000);
  assert.equal(decoder.pending, 0);
});

test('several frames in one chunk all come out, in order', () => {
  const decoder = createFrameDecoder();
  const chunk = Buffer.concat([
    encodeFrame({ n: 1 }), encodeFrame({ n: 2 }), encodeFrame({ n: 3 }),
  ]);
  assert.deepEqual(decoder.push(chunk), [{ n: 1 }, { n: 2 }, { n: 3 }]);
});

test('terminal bytes survive intact, newlines and all', () => {
  const decoder = createFrameDecoder();
  const data = 'line one\r\nline two\n\x1b[31mred\x1b[0m\n';
  assert.deepEqual(decoder.push(encodeFrame({ ev: 'data', id: 1, data }))[0].data, data);
});

test('a malformed header throws rather than desynchronising', () => {
  const decoder = createFrameDecoder();
  assert.throws(() => decoder.push(Buffer.from('twelve\n{}')), /malformed frame header/);
});

test('an oversized frame is refused on encode and on decode', () => {
  assert.throws(() => encodeFrame({ data: 'x'.repeat(MAX_FRAME_BYTES + 1) }), /frame too large/);

  const decoder = createFrameDecoder();
  assert.throws(() => decoder.push(Buffer.from(`${MAX_FRAME_BYTES + 1}\n`)), /frame too large/);
});

test('a header without its payload stays pending', () => {
  const decoder = createFrameDecoder();
  const frame = encodeFrame({ ev: 'data', data: 'abc' });
  assert.deepEqual(decoder.push(frame.subarray(0, 4)), [], 'nothing is complete yet');
  assert.ok(decoder.pending > 0);
  assert.deepEqual(decoder.push(frame.subarray(4)), [{ ev: 'data', data: 'abc' }]);
});
