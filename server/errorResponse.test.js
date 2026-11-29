import assert from 'node:assert/strict';
import test from 'node:test';
import { getPublicErrorResponse } from './errorResponse.js';

test('reports duplicate product slugs with a clear conflict message', () => {
  assert.deepEqual(getPublicErrorResponse({
    code: 11000,
    keyPattern: { slug: 1 },
  }), {
    status: 409,
    message: 'A product with this URL slug already exists. Rename the product or try again to generate a unique slug.',
  });
});

test('explains R2 image storage failures without exposing provider details', () => {
  assert.deepEqual(getPublicErrorResponse({ code: 'R2_UPLOAD_FAILED' }), {
    status: 502,
    message: 'The image could not be stored in Cloudflare R2. Check the bucket write permissions and try again.',
  });
});

test('explains image file size and processing errors', () => {
  assert.deepEqual(getPublicErrorResponse({ name: 'MulterError', code: 'LIMIT_FILE_SIZE' }), {
    status: 413,
    message: 'Each image must be 5 MB or smaller.',
  });
  assert.deepEqual(getPublicErrorResponse({ code: 'INVALID_IMAGE' }), {
    status: 400,
    message: 'The image file could not be processed. Try a valid JPEG, PNG, WEBP, or GIF image.',
  });
});
