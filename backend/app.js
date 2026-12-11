const express = require('express');
const cors = require('cors');
const { sendError, errorHandler } = require('./middleware/errors');
const { log, requestLogger } = require('./middleware/logger');
const app = express();
app.disable('x-powered-by');
app.use(requestLogger);   // Shaza: one log line per request (method, path, status, duration, user)
app.use((req, res, next) => {
  req.log = log;
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' });
  next();
});
const origins = (process.env.CORS_ORIGINS || 'http://localhost:8080,http://localhost:4566').split(',').map(s => s.trim());
app.use(cors({ origin: (origin, cb) => cb(null, origins.includes(origin)), methods: ['GET','POST','PATCH','PUT','DELETE','OPTIONS'], allowedHeaders: ['Content-Type','Authorization'] }));
app.use('/api/auth', (req,res,next) => { res.set('Cache-Control','no-store'); next(); });
app.use((req,res,next) => {
  if (['POST','PATCH','PUT'].includes(req.method) && !req.is('application/json')) return sendError(res,415,'UNSUPPORTED_MEDIA_TYPE','Use application/json.');
  next();
});
app.use(express.json({ limit: '10kb' }));
app.get('/api/health', (req,res) => res.json({ status:'ok', environment:process.env.NODE_ENV || 'development', runtime:process.env.AWS_LAMBDA_FUNCTION_NAME ? 'lambda' : 'pc' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/routes', require('./routes/routes'));
app.use('/api/stops', require('./routes/stops'));
app.use('/api/timetables', require('./routes/timetables'));
app.use('/api/departures', require('./routes/departures'));
app.use('/api/announcements', require('./routes/announcements'));
app.use('/api/favorites', require('./routes/favorites'));   // Shaza: Service 3
app.use('/api/admin', require('./routes/admin'));            // Shaza: Security Monitor
app.use((req,res) => sendError(res,404,'ROUTE_NOT_FOUND','Route not found.'));
app.use(errorHandler);
module.exports = app;
