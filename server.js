require('dotenv').config();
const express = require('express');
const path = require('path');
const { setupWledWsProxy } = require('./src/routes/ws');
const { validate } = require('./src/routes/rack');
const app = express();
app.use(express.json({ limit: '128kb' }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', revision: process.env.APP_REVISION || 'development' }));
app.use('/api', require('./src/routes/status'));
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
}
module.exports = app;
