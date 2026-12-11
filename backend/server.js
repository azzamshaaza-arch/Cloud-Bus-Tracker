require('dotenv').config();
const app = require('./app');
const port = process.env.PORT || 3000;
// On EC2, HOST=127.0.0.1 so only Nginx on the same machine can reach Node.
const host = process.env.HOST || '0.0.0.0';
app.listen(port, host, () => console.log(`API on http://${host}:${port}`));
