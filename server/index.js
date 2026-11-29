import './env.js';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import multer from 'multer';
import Product from './models/Product.js';
import Order from './models/Order.js';
import {
  checkR2Connectivity,
  getR2EnvironmentDiagnostics,
  isR2Configured,
  uploadToR2,
} from './storage.js';
import { registerRoutes } from './routes.js';
import { requireAdmin } from './auth.js';
import { getPublicErrorResponse } from './errorResponse.js';
import { createOrderChatToken, hashOrderChatToken, normalizeOrderChatMessage } from './orderChat.js';
import { createOrderChatSocket } from './orderChatSocket.js';
import {
  findOrderByCustomerToken,
  getOrCreateConversationForOrder,
  getConversationMessages,
  createChatMessage,
} from './orderChatService.js';

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
let lastMongoConnectionError = null;
const allowedOrigins = [
  'https://bowlersx.vercel.app',
  ...(process.env.CORS_ORIGIN || '').split(',').map((origin) => origin.trim()).filter(Boolean),
];
const corsOptions = {
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
};
app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const httpServer = http.createServer(app);
const io = createOrderChatSocket(httpServer, { origin: allowedOrigins, methods: ['GET', 'POST'], credentials: true });
app.set('io', io);

function safeMongoErrorName(error) {
  return String(error?.name || 'MongoConnectionError')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80) || 'MongoConnectionError';
}

function getMongoConnectionError(error) {
  const name = safeMongoErrorName(error);
  const code = Number.isInteger(error?.code) ? error.code : undefined;
  const codeName = error?.codeName
    ? String(error.codeName).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
    : undefined;
  const details = `${name} ${codeName || ''} ${error?.message || ''}`.toLowerCase();
  const type = code === 18 || /authenticationfailed|authentication failed|auth failed/.test(details)
    ? 'authentication_failed'
    : code === 13 || /unauthorized|not authorized/.test(details)
      ? 'authorization_failed'
      : /mongoparseerror|invalid connection string|malformed uri/.test(details)
        ? 'invalid_uri'
        : /timeout|timed out|server selection/.test(details)
          ? 'connection_timeout'
          : /\b(econnrefused|enotfound|ehostunreach|enetunreach|etimedout)\b/.test(details)
            ? 'network_error'
            : 'connection_failed';

  return {
    type,
    name,
    ...(code !== undefined ? { code } : {}),
    ...(codeName ? { codeName } : {}),
  };
}

function getMongoHealth() {
  const uriConfigured = Boolean(process.env.MONGODB_URI?.trim());
  const readyState = mongoose.connection.readyState;
  const mongoStatus = readyState === 1
    ? 'connected'
    : !uriConfigured
      ? 'missing_configuration'
      : readyState === 2
        ? 'connecting'
        : readyState === 3
          ? 'disconnecting'
          : lastMongoConnectionError ? 'connection_failed' : 'disconnected';

  return {
    mongoDb: mongoStatus === 'connected',
    mongoStatus,
    mongoUriConfigured: uriConfigured,
    ...(lastMongoConnectionError ? {
      mongoErrorType: lastMongoConnectionError.type,
      mongoErrorName: lastMongoConnectionError.name,
      ...(lastMongoConnectionError.code !== undefined ? { mongoErrorCode: lastMongoConnectionError.code } : {}),
      ...(lastMongoConnectionError.codeName ? { mongoErrorCodeName: lastMongoConnectionError.codeName } : {}),
    } : {}),
  };
}

mongoose.connection.on('connected', () => {
  lastMongoConnectionError = null;
  console.info('[MongoDB] Connection established.');
});
mongoose.connection.on('disconnected', () => {
  console.warn('[MongoDB] Connection disconnected.');
});

app.get('/api/health', async (_req, res) => {
  const mongo = getMongoHealth();
  const r2 = await checkR2Connectivity();
  const healthy = mongo.mongoDb && (!isProduction || r2.status === 'connected');
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    ...mongo,
    r2: r2.status === 'connected',
    r2Status: r2.status,
    r2Configured: r2.configured,
    r2MissingVariables: r2.missingVariables,
    r2InvalidVariables: r2.invalidVariables,
    ...(r2.errorCode ? { r2ErrorCode: r2.errorCode } : {}),
    ...(r2.httpStatusCode ? { r2HttpStatusCode: r2.httpStatusCode } : {}),
    realtime: true,
  });
});

app.get('/api/products', async (_req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.json([]);
    const products = await Product.find({ published: true }).sort({ displayOrder: 1, createdAt: -1 }).lean();
    res.json(products);
  } catch (error) { next(error); }
});

app.get('/api/orders', requireAdmin, async (_req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.json([]);
    res.json(await Order.find().sort({ createdAt: -1 }).limit(20).lean());
  } catch (error) { next(error); }
});

function normalizePaymentMethod(value) {
  const allowed = ['manual', 'card', 'paypal', 'cashapp', 'chime', 'zelle'];
  const v = String(value || 'manual').toLowerCase().trim();
  return allowed.includes(v) ? v : 'manual';
}

app.post('/api/orders', async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB is not configured' });
    const body = req.body;
    if (!body.customer || !body.email || !body.shippingAddress?.address || !Array.isArray(body.items) || !body.items.length) {
      return res.status(400).json({ error: 'Complete customer, shipping, and cart information is required' });
    }
    const items = body.items.map((item) => ({
      product: mongoose.isValidObjectId(item.product) ? item.product : undefined,
      name: String(item.name || 'Product').slice(0, 200),
      quantity: Math.max(1, Math.min(99, Number(item.quantity || 1))),
      price: Math.max(0, Number(item.price || 0)),
      weight: String(item.weight || '').slice(0, 20),
    }));
    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const shipping = String(body.shippingAddress?.country || '').trim().toLowerCase() === 'united states' ? 0 : (subtotal >= 150 ? 0 : 12.95);
    const total = Number((subtotal + shipping).toFixed(2));
    const chatToken = createOrderChatToken();
    const order = await Order.create({
      customer: String(body.customer).trim().slice(0, 200),
      email: String(body.email).trim().slice(0, 200),
      phone: String(body.phone || '').trim().slice(0, 50),
      shippingAddress: body.shippingAddress,
      paymentMethod: normalizePaymentMethod(body.paymentMethod),
      items,
      total,
      status: 'Processing',
      chatTokenHash: hashOrderChatToken(chatToken),
      messages: [],
    });
    // Pre-create conversation for order chat (best-effort)
    try { await getOrCreateConversationForOrder(order._id); } catch { /* non-blocking */ }
    const safeOrder = order.toObject();
    delete safeOrder.chatTokenHash;
    res.status(201).json({ ...safeOrder, chatToken });
  } catch (error) { next(error); }
});

// Compatibility customer chat endpoints (token-auth) backed by Conversation/Message store
app.get('/api/orders/:id/messages', async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '';
    const order = await findOrderByCustomerToken(req.params.id, token);
    if (!order) return res.status(401).json({ error: 'Order chat authorization required' });
    const result = await getOrCreateConversationForOrder(req.params.id);
    if (result.error) return res.status(result.status || 404).json({ error: result.error });
    const messages = await getConversationMessages(result.conversation._id);
    res.json({ messages: messages.map((m) => ({ sender: m.senderRole, text: m.message, createdAt: m.createdAt, _id: m._id, read: m.read })) });
  } catch (error) { next(error); }
});

app.post('/api/orders/:id/messages', async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '';
    const order = await findOrderByCustomerToken(req.params.id, token);
    if (!order) return res.status(401).json({ error: 'Order chat authorization required' });
    const normalized = normalizeOrderChatMessage(req.body?.message);
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    const result = await getOrCreateConversationForOrder(req.params.id);
    if (result.error) return res.status(result.status || 404).json({ error: result.error });
    const created = await createChatMessage({
      conversationId: result.conversation._id,
      senderId: order.email || String(order._id),
      senderRole: 'customer',
      message: normalized.text,
    });
    if (created.error) return res.status(created.status || 400).json({ error: created.error });
    const messages = await getConversationMessages(result.conversation._id);
    io.to(`conversation:${String(result.conversation._id)}`).emit('chat:new-message', {
      conversationId: String(result.conversation._id),
      orderId: String(order._id),
      message: created.message,
    });
    io.emit('chat:conversation-updated', { conversationId: String(result.conversation._id), orderId: String(order._id) });
    res.status(201).json({ messages: messages.map((m) => ({ sender: m.senderRole, text: m.message, createdAt: m.createdAt, _id: m._id, read: m.read })) });
  } catch (error) { next(error); }
});

app.get('/api/admin/stats', requireAdmin, async (_req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ productCount: 0, orderCount: 0, revenue: 0 });
    }
    const [productCount, orderCount, revenueResult] = await Promise.all([
      Product.countDocuments(),
      Order.countDocuments(),
      Order.aggregate([{ $group: { _id: null, total: { $sum: '$total' } } }]),
    ]);
    res.json({ productCount, orderCount, revenue: revenueResult[0]?.total ?? 0 });
  } catch (error) { next(error); }
});

app.post('/api/uploads/products', requireAdmin, upload.single('image'), async (req, res, next) => {
  try {
    if (!isR2Configured()) {
      return res.status(503).json({ error: 'Cloudflare R2 is not configured' });
    }
    const result = await uploadToR2(req.file);
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.post('/api/products', requireAdmin, upload.single('image'), async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB is not configured' });
    const product = await Product.create(req.body);
    res.status(201).json(product);
  } catch (error) { next(error); }
});

app.put('/api/products/:id', requireAdmin, upload.single('image'), async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB is not configured' });
    const { id } = req.params;
    const product = await Product.findByIdAndUpdate(id, req.body, { new: true });
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
  } catch (error) { next(error); }
});

app.delete('/api/products/:id', requireAdmin, async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'MongoDB is not configured' });
    const { id } = req.params;
    const product = await Product.findByIdAndDelete(id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json({ message: 'Product deleted' });
  } catch (error) { next(error); }
});

const port = Number(process.env.PORT || 3001);

function validateProductionEnvironment() {
  if (!isProduction) return [];

  const required = [
    'MONGODB_URI', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME', 'R2_PUBLIC_URL', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'JWT_SECRET', 'CORS_ORIGIN',
  ];
  const missing = required.filter((key) => !process.env[key]?.trim());
  const invalid = [];
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) invalid.push('JWT_SECRET');
  if (process.env.ADMIN_PASSWORD
    && (process.env.ADMIN_PASSWORD.length < 12 || process.env.ADMIN_PASSWORD === 'change-this-password')) {
    invalid.push('ADMIN_PASSWORD');
  }
  if (required.some((key) => process.env[key] && /<[^>]+>/.test(process.env[key]))) {
    invalid.push(...required.filter((key) => process.env[key] && /<[^>]+>/.test(process.env[key])));
  }
  return [...new Set([...missing, ...invalid])];
}

async function start() {
  const environmentIssues = validateProductionEnvironment();
  if (environmentIssues.length) {
    console.error(`Production environment is missing or invalid: ${environmentIssues.join(', ')}`);
  }
  console.info(`[MongoDB] MONGODB_URI configured: ${Boolean(process.env.MONGODB_URI?.trim())}`);
  console.info('[R2] Environment variable presence:', JSON.stringify(getR2EnvironmentDiagnostics()));

  httpServer.listen(port, '0.0.0.0', () => console.log(`API server listening on port ${port}`));

  if (!process.env.MONGODB_URI?.trim()) {
    console.warn('[MongoDB] MONGODB_URI is not configured; database operations are unavailable.');
    return;
  }

  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  } catch (error) {
    lastMongoConnectionError = getMongoConnectionError(error);
    console.error(
      `[MongoDB] Initial connection failed: type=${lastMongoConnectionError.type}, name=${lastMongoConnectionError.name}`
      + `${lastMongoConnectionError.codeName ? `, codeName=${lastMongoConnectionError.codeName}` : ''}`
      + `${lastMongoConnectionError.code !== undefined ? `, code=${lastMongoConnectionError.code}` : ''}`,
    );
    return;
  }

  const collection = mongoose.connection.db.collection('products');
  const legacyProducts = await collection.find({}).toArray();
  for (const product of legacyProducts) {
    const update = { $set: {}, $unset: {} };
    if (typeof product.category === 'string') {
      update.$set.categoryName = product.category;
      update.$unset.category = '';
    }
    if (typeof product.subcategory === 'string') {
      update.$set.subcategoryName = product.subcategory;
      update.$unset.subcategory = '';
    }
    if (typeof product.brand === 'string') {
      update.$set.brandName = product.brand;
      update.$unset.brand = '';
    }
    if (Object.keys(update.$set).length || Object.keys(update.$unset).length) {
      await collection.updateOne({ _id: product._id }, update);
    }
  }

}

registerRoutes(app);

app.use((error, _req, res, _next) => {
  console.error(error);
  const { status, message } = getPublicErrorResponse(error);
  res.status(status).json({ error: status === 500 && !isProduction ? error.message : message });
});

start().catch((error) => {
  console.error('API startup failed:', error.message);
  process.exit(1);
});
