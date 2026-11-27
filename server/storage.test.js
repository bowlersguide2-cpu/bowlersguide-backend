import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkR2Connectivity,
  getR2ConfigurationStatus,
  getR2EnvironmentDiagnostics,
} from './storage.js';

const r2Variables = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_URL',
];

async function withR2Environment(values, callback) {
  const previous = Object.fromEntries(r2Variables.map((name) => [name, process.env[name]]));
  for (const name of r2Variables) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }

  try {
    await callback();
  } finally {
    for (const name of r2Variables) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
}

test('reports the exact missing R2 environment variables without values', async () => {
  await withR2Environment({}, () => {
    assert.deepEqual(getR2ConfigurationStatus(), {
      configured: false,
      missingVariables: r2Variables,
      invalidVariables: [],
    });
    assert.deepEqual(getR2EnvironmentDiagnostics(), Object.fromEntries(
      r2Variables.map((name) => [name, 'missing']),
    ));
  });
});

test('requires a valid HTTPS public URL in addition to the R2 credentials', async () => {
  await withR2Environment({
    R2_ACCOUNT_ID: 'test-account',
    R2_ACCESS_KEY_ID: 'test-access-key',
    R2_SECRET_ACCESS_KEY: 'test-secret-key',
    R2_BUCKET_NAME: 'test-bucket',
    R2_PUBLIC_URL: 'http://example.test',
  }, () => {
    assert.deepEqual(getR2ConfigurationStatus(), {
      configured: false,
      missingVariables: [],
      invalidVariables: ['R2_PUBLIC_URL'],
    });
  });
});

test('reports all R2 settings present when the public URL is HTTPS', async () => {
  await withR2Environment({
    R2_ACCOUNT_ID: 'test-account',
    R2_ACCESS_KEY_ID: 'test-access-key',
    R2_SECRET_ACCESS_KEY: 'test-secret-key',
    R2_BUCKET_NAME: 'test-bucket',
    R2_PUBLIC_URL: 'https://images.example.test/',
  }, () => {
    assert.deepEqual(getR2ConfigurationStatus(), {
      configured: true,
      missingVariables: [],
      invalidVariables: [],
    });
    assert.deepEqual(getR2EnvironmentDiagnostics(), Object.fromEntries(
      r2Variables.map((name) => [name, 'present']),
    ));
  });
});

test('does not attempt a network request when R2 configuration is missing', async () => {
  await withR2Environment({}, async () => {
    assert.deepEqual(await checkR2Connectivity(), {
      status: 'misconfigured',
      configured: false,
      missingVariables: r2Variables,
      invalidVariables: [],
    });
  });
});
