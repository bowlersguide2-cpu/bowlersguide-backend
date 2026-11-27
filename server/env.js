if (process.env.NODE_ENV !== 'production' && !process.env.RENDER) {
  await import('dotenv/config');
}
