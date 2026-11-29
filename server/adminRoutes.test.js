import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Conversation from './models/Conversation.js';
import Homepage from './models/Homepage.js';
import Message from './models/Message.js';
import Order from './models/Order.js';
import Product from './models/Product.js';
import Review from './models/Review.js';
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

test('admin product creation chooses an unused slug for duplicate product names', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const originalExists = Product.exists;
  const originalCreate = Product.create;
  const secret = 'admin-route-test-secret';
  let createdProduct;
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 1;
  Product.exists = async ({ slug }) => slug === 'hammer';
  Product.create = async (data) => {
    createdProduct = data;
    return { _id: '0123456789abcdef01234567', ...data };
  };

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const form = new FormData();
    form.set('name', 'Hammer');
    form.set('price', '25');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/products`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });

    assert.equal(response.status, 201);
    assert.equal(createdProduct.slug, 'hammer-2');
    assert.equal((await response.json()).slug, 'hammer-2');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Product.exists = originalExists;
    Product.create = originalCreate;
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

test('admin can save About Us text in a homepage section', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const originalUpdate = Homepage.findOneAndUpdate;
  const secret = 'admin-route-test-secret';
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 1;
  Homepage.findOneAndUpdate = async (_filter, update) => new Homepage(update).toObject();

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const form = new FormData();
    const content = 'Bowlers Guide serves bowlers.\n\nOur team is here to help.';
    form.set('sections', JSON.stringify([{ key: 'aboutUs', title: 'About Us', content }]));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/homepage`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });

    assert.equal(response.status, 200);
    const homepage = await response.json();
    assert.equal(homepage.sections[0].content, content);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Homepage.findOneAndUpdate = originalUpdate;
    mongoose.connection.readyState = previousReadyState;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('admin reviews require a client name and public feed returns attributed active reviews', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const originalCreate = Review.create;
  const originalFind = Review.find;
  const originalUpdate = Review.findByIdAndUpdate;
  const originalDelete = Review.findByIdAndDelete;
  const secret = 'admin-route-test-secret';
  const reviewId = '0123456789abcdef01234567';
  let lastCreatedReview;
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 1;
  Review.create = async (data) => {
    lastCreatedReview = data;
    return new Review(data).toObject();
  };
  Review.findByIdAndUpdate = async (id, data) => ({ _id: id, ...data });
  Review.findByIdAndDelete = async (id) => ({ _id: id });
  Review.find = (filter) => ({
    sort: (sort) => ({
      lean: async () => {
        assert.deepEqual(filter, { active: true });
        assert.deepEqual(sort, { sortOrder: 1, createdAt: -1 });
        return [{ clientName: 'Jamie Customer', text: 'Helpful staff and great service.', rating: 4, avatarStyle: 'female', active: true }];
      },
    }),
  });

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const createResponse = await fetch(`${baseUrl}/api/admin/reviews`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientName: 'Jamie Customer', text: 'Helpful staff and great service.', rating: 4, avatarStyle: 'female' }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.clientName, 'Jamie Customer');
    assert.equal(created.text, 'Helpful staff and great service.');
    assert.equal(created.rating, 4);
    assert.equal(created.avatarStyle, 'female');

    const invalidResponse = await fetch(`${baseUrl}/api/admin/reviews`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'An unattributed review.' }),
    });
    assert.equal(invalidResponse.status, 400);

    const invalidRatingResponse = await fetch(`${baseUrl}/api/admin/reviews`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientName: 'Jamie Customer', text: 'Invalid rating.', rating: 6 }),
    });
    assert.equal(invalidRatingResponse.status, 400);

    const publicSubmitResponse = await fetch(`${baseUrl}/api/public/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientName: 'Taylor Reviewer', text: 'Friendly and helpful service.', rating: 5 }),
    });
    assert.equal(publicSubmitResponse.status, 201);
    assert.match((await publicSubmitResponse.json()).message, /submitted for approval/i);
    assert.equal(lastCreatedReview.clientName, 'Taylor Reviewer');
    assert.equal(lastCreatedReview.active, false);

    const forgedPublishResponse = await fetch(`${baseUrl}/api/public/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientName: 'Taylor Reviewer', text: 'Publish me directly.', rating: 5, active: true }),
    });
    assert.equal(forgedPublishResponse.status, 400);

    const publicResponse = await fetch(`${baseUrl}/api/public/reviews`);
    assert.equal(publicResponse.status, 200);
    assert.deepEqual(await publicResponse.json(), [
      { clientName: 'Jamie Customer', text: 'Helpful staff and great service.', rating: 4, avatarStyle: 'female', active: true },
    ]);

    const updateResponse = await fetch(`${baseUrl}/api/admin/reviews/${reviewId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientName: 'Jamie C.', text: 'Updated review text.', rating: 3, avatarStyle: 'male', active: false, sortOrder: 1 }),
    });
    assert.equal(updateResponse.status, 200);
    const updated = await updateResponse.json();
    assert.equal(updated.clientName, 'Jamie C.');
    assert.equal(updated.rating, 3);
    assert.equal(updated.avatarStyle, 'male');

    const deleteResponse = await fetch(`${baseUrl}/api/admin/reviews/${reviewId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deleteResponse.status, 204);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Review.create = originalCreate;
    Review.find = originalFind;
    Review.findByIdAndUpdate = originalUpdate;
    Review.findByIdAndDelete = originalDelete;
    mongoose.connection.readyState = previousReadyState;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('admin can edit customer, address, and status without editing order totals or items', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const originalUpdate = Order.findByIdAndUpdate;
  const secret = 'admin-route-test-secret';
  const orderId = '0123456789abcdef01234567';
  let savedUpdate;
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 1;
  Order.findByIdAndUpdate = async (id, update) => {
    savedUpdate = update;
    return { _id: id, ...update.$set, total: 99, items: [{ name: 'Existing item', quantity: 1 }] };
  };

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const editableFields = {
      customer: 'Updated Customer',
      email: 'customer@example.com',
      phone: '555-0100',
      status: 'Shipped',
      shippingAddress: { address: '12 Lane St', city: 'Reno', country: 'US' },
    };
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/orders/${orderId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(editableFields),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(savedUpdate, { $set: editableFields });
    const updatedOrder = await response.json();
    assert.equal(updatedOrder.total, 99);
    assert.deepEqual(updatedOrder.items, [{ name: 'Existing item', quantity: 1 }]);

    const invalidResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/orders/${orderId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ total: 0 }),
    });
    assert.equal(invalidResponse.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Order.findByIdAndUpdate = originalUpdate;
    mongoose.connection.readyState = previousReadyState;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('admin can delete an order and its associated conversation messages', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousReadyState = mongoose.connection.readyState;
  const originalStartSession = mongoose.startSession;
  const originalFindOrder = Order.findById;
  const originalDeleteOrder = Order.deleteOne;
  const originalFindConversation = Conversation.findOne;
  const originalDeleteConversation = Conversation.deleteOne;
  const originalDeleteMessages = Message.deleteMany;
  const secret = 'admin-route-test-secret';
  const orderId = '0123456789abcdef01234567';
  const conversationId = 'abcdef012345678901234567';
  const operations = [];
  const session = {
    withTransaction: async (callback) => callback(),
    endSession: async () => operations.push('endSession'),
  };
  process.env.JWT_SECRET = secret;
  mongoose.connection.readyState = 1;
  mongoose.startSession = async () => session;
  Order.findById = () => ({ session: async () => ({ _id: orderId }) });
  Conversation.findOne = () => ({ session: () => ({ select: async () => ({ _id: conversationId }) }) });
  Message.deleteMany = async (filter) => operations.push(['messages', filter.conversationId]);
  Conversation.deleteOne = async (filter) => operations.push(['conversation', filter._id]);
  Order.deleteOne = async (filter) => operations.push(['order', filter._id]);

  const app = express();
  app.use(express.json());
  registerRoutes(app);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ role: 'admin', username: 'test-admin' }, secret);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/orders/${orderId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 204);
    assert.deepEqual(operations, [
      ['messages', conversationId],
      ['conversation', conversationId],
      ['order', orderId],
      'endSession',
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    mongoose.startSession = originalStartSession;
    Order.findById = originalFindOrder;
    Order.deleteOne = originalDeleteOrder;
    Conversation.findOne = originalFindConversation;
    Conversation.deleteOne = originalDeleteConversation;
    Message.deleteMany = originalDeleteMessages;
    mongoose.connection.readyState = previousReadyState;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
