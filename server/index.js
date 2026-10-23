const express = require('express');
const cors = require('cors');

const photosRouter = require('./routes/photos');
const settingsRouter = require('./routes/settings');
const printRouter = require('./routes/print');
const logoRouter = require('./routes/logo');
const { requireAuth, getToken } = require('./lib/auth');

const app = express();
const PORT = process.env.PORT || 3005;

app.use(cors());
app.use(express.json());
app.use('/', express.static('public'));
app.use('/uploads', express.static('uploads'));

app.use('/api', requireAuth);
app.use('/api/photos', photosRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/print', printRouter);
app.use('/api/logo', logoRouter);

app.listen(PORT, () => {
  console.log(`Receipt Photobooth server running on port ${PORT}`);
  console.log(`Admin token: ${getToken()}`);
});
