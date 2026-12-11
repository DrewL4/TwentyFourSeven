import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STREAM_REDIS_OPTIONS } from './integration-stream-consumer';

test('stream consumer pins RESP2 so xreadgroup replies stay nested arrays', () => {
  assert.equal(STREAM_REDIS_OPTIONS.protocol, 2);
});
