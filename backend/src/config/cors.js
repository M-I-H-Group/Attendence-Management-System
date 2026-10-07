const cors = require('cors');

function configureCors() {
  const allowedOrigin = process.env.FRONTEND_URL || 'http://localhost:5174';

  return cors({
    origin: allowedOrigin,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });
}

module.exports = configureCors;
