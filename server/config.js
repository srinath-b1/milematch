/* Configuration from environment variables (see .env.example). */
const fs = require('fs');
const path = require('path');

// Minimal .env loader (no dependency). Real environment variables win.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '').trim(); // strip inline comments
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const env = process.env;
const serverless = !!(env.NETLIFY || env.AWS_LAMBDA_FUNCTION_NAME || env.LAMBDA_TASK_ROOT || env.MM_SERVERLESS);
const isProd = env.NODE_ENV === 'production' || (serverless && env.NODE_ENV !== 'development');

const config = {
  isProd,
  serverless,
  port: +env.PORT || 3000,
  databaseUrl: env.DATABASE_URL || env.NETLIFY_DATABASE_URL || '',
  dataFile: env.DATA_FILE || path.join(__dirname, '..', 'data.json'),
  sessionSecret: env.SESSION_SECRET || '',
  sessionDays: +env.SESSION_DAYS || 30,

  googleBrowserKey: env.GOOGLE_MAPS_BROWSER_KEY || env.GOOGLE_MAPS_API_KEY || '',
  googleServerKey: env.GOOGLE_MAPS_SERVER_KEY || env.GOOGLE_MAPS_API_KEY || '',
  googleMapId: env.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID',
  regionCodes: (env.PLACES_REGION_CODES || 'in').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  defaultCountryCode: (env.DEFAULT_COUNTRY_CODE || '91').replace(/\D/g, ''),

  otpProvider: env.OTP_PROVIDER || (env.TWILIO_VERIFY_SID ? 'twilio' : 'console'),
  // Login: 'password' (free, default) or 'otp' (SMS codes via Twilio Verify)
  authMode: env.AUTH_MODE || (env.TWILIO_VERIFY_SID ? 'otp' : 'password'),
  twilio: { sid: env.TWILIO_ACCOUNT_SID || '', token: env.TWILIO_AUTH_TOKEN || '', verifySid: env.TWILIO_VERIFY_SID || '' },

  allowSimulation: env.ALLOW_SIMULATION ? env.ALLOW_SIMULATION === 'true' : !isProd,
  minFare: +env.MIN_FARE || 500,
  maxDetourKm: +env.MAX_DETOUR_KM || 100,
};

// Settings that must be present before real users can sign in.
config.missing = [];
if (isProd) {
  if (!config.sessionSecret || config.sessionSecret.length < 32) config.missing.push('SESSION_SECRET (32+ random characters)');
  if (config.authMode === 'otp' && config.otpProvider === 'console') config.missing.push('TWILIO_* variables (or use AUTH_MODE=password)');
}
if (serverless && !config.databaseUrl && !env.ALLOW_FILE_DB) config.missing.push('DATABASE_URL (free PostgreSQL from neon.tech)');
if (config.missing.length && !serverless) {
  console.error('\n✖ Missing production configuration:\n  - ' + config.missing.join('\n  - ') + '\n');
  process.exit(1);
}
if (isProd && !serverless && !config.databaseUrl) console.warn('⚠ DATABASE_URL not set — data is stored in ' + config.dataFile + '. Make sure that disk is persistent.');
if (!config.sessionSecret) {
  config.sessionSecret = 'dev-only-secret-change-me-' + 'x'.repeat(16);
  if (!isProd) console.log('ℹ SESSION_SECRET not set — using a development secret (fine on your own computer).');
}

module.exports = config;
