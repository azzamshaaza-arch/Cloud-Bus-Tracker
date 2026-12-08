// Keep the deployed URL in frontend/config.js, which the deployment script can replace.
window.API_URL = location.port === '8080' ? 'http://localhost:3000' : window.API_URL;
