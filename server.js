/* Entry point:  node server.js   (configure with .env — see .env.example) */
require('./server/index.js').start().catch(err => {
  console.error('✖ Failed to start:', err.message);
  process.exit(1);
});
