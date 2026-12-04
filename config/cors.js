const cors = require('cors');
require('./env');

const productionOrigins = [
  'https://frontend-fge2.vercel.app',
  'https://frontend-theta-mocha-38.vercel.app',
  'https://hr.ornnova.com',
  'https://ornnova.com',
  'https://168.144.218.77',
];

const developmentOrigins = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function normalizeOrigin(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function originsFromEnv(value) {
  return String(value || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
}

const allowedOrigins = [...new Set([
  ...productionOrigins,
  ...(process.env.NODE_ENV === 'production' ? [] : developmentOrigins),
  ...originsFromEnv(process.env.FRONTEND_URL),
  ...originsFromEnv(process.env.CORS_ORIGINS),
])];

const corsOptions = {
  origin(origin, callback) {
    if (allowedOrigins.indexOf(origin) !== -1 || !origin) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
};

module.exports = cors(corsOptions);
