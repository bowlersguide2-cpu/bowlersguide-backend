import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Product from './models/Product.js';
import { registerRoutes } from './routes.js';

test('admin product status route returns the updated product', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const originalUpdate = Product.findByIdAndUpdate;
  const secret = 'admin-route-test-secret';
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 1;
  Product.findByIdAndUpdate = async (id, update) => ({ _id: id, ...update });

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/products/test-id/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ published: true }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { _id: 'test-id', published: true });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Product.findByIdAndUpdate = originalUpdate;
    mongoose.connection.readyState = previousReadyState;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('admin API reports MongoDB as unavailable before querying data', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const secret = 'admin-route-test-secret';
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 0;

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/brands`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'MongoDB is not connected' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    mongoose.connection.readyState = previousReadyState;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
