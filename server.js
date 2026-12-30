require('dotenv').config();
const express = require('express');
const path = require('path');
const { setupWledWsProxy } = require('./src/routes/ws');
const { validate } = require('./src/routes/rack');
const app = express();
app.use(express.json({ limit: '128kb' }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', revision: process.env.APP_REVISION || 'development' }));
app.get('/api/openapi.json', (req, res) => res.json(require('./src/openapi')));
app.use('/api/docs', require('swagger-ui-express').serve, require('swagger-ui-express').setup(require('./src/openapi'), { swaggerOptions: { persistAuthorization: false } }));
app.use('/api', (req, res, next) => {
  const token = process.env.API_TOKEN;
  if (token && req.get('Authorization') !== `Bearer ${token}`) return res.status(401).json({ error: 'Clé API requise.' });
  next();
});
app.use('/api', require('./src/routes/status'));
app.use('/api', require('./src/routes/operations'));
app.use('/api', require('./src/routes/config'));
app.use('/api', require('./src/routes/control').router);
app.use('/api', require('./src/routes/rack').router);
app.use('/api', validate, require('./src/routes/led'));
app.get('/', (req, res) => res.redirect('/web/'));
app.use('/web', express.static(path.join(__dirname, 'src/web')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue' }));
app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.status === 400 ? 'JSON invalide' : 'Erreur serveur' }));
if (require.main === module) {
  const server = app.listen(process.env.PORT || 3000, () => console.log(`Rack ready: http://localhost:${process.env.PORT || 3000}`));
  setupWledWsProxy(server);
  const stopMonitoring = require('./src/monitor').start();
  server.on('close', stopMonitoring);
}
module.exports = app;
