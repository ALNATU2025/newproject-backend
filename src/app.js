const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const mongoose = require('mongoose');
const env = require('./config/env');

const VERIFY_LABEL = {
  firebase: 'choice: sms or email link (Firebase)',
  twilio: 'sms code (Twilio)',
  email_link: 'email link (Firebase)',
  sms: 'sms (Firebase)',
  email: 'email code',
};
const { notFoundHandler, errorHandler } = require('./middleware/error');

function createApp() {
  const app = express();

  // Behind Render / Railway / Nginx the client IP comes from X-Forwarded-For.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      // Mobile apps send no Origin header; browsers must be on the list
      // (CORS_ORIGINS). The app running in Chrome on your own computer
      // (flutter run -d chrome → http://localhost:<port>) is always allowed.
      // Login uses a Bearer token, not cookies, so this can't be abused
      // by other websites.
      origin: (origin, cb) => {
        if (!origin || env.corsOrigins.includes('*') || env.corsOrigins.includes(origin)) return cb(null, true);
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
        return cb(null, false);
      },
    }),
  );
  // New dollar cards can carry a photo of the ID document.
  app.use('/api/cards', express.json({ limit: '8mb' }));
  // Account level upgrades carry document photos.
  app.use('/api/tiers', express.json({ limit: '12mb' }));
  // Offer pictures (banners, pop-up) uploaded by admins.
  app.use('/api/admin/offers/images', express.json({ limit: '2mb' }));
  app.use(
    express.json({
      limit: '200kb',
      // Webhooks are signed over the exact bytes received (Monime).
      verify: (req, res, buf) => {
        if (req.originalUrl.startsWith('/api/webhooks/')) req.rawBody = Buffer.from(buf);
      },
    }),
  );
  // Request log without secret tokens in the URL (webhook / action links).
  // eslint-disable-next-line global-require
  const security = require('./middleware/security');
  morgan.token('safe-url', security.safeUrl);
  if (!env.isTest) {
    app.use(morgan(env.isProd
      ? ':remote-addr - :remote-user [:date[clf]] ":method :safe-url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent"'
      : ':method :safe-url :status :response-time ms'));
  }
  app.use('/api', security.noStore, security.rejectOperators, security.apiLimiter);
  // Forced updates: too-old apps are asked to update (see services/appVersion).
  app.use(require('./services/appVersion').guard());

  // Plain status for a browser or uptime monitor. No secrets — only yes/no.
  const status = () => {
    const { isMailConfigured, getLastMailError } = require('./services/mail'); // eslint-disable-line global-require
    const mailError = getLastMailError();
    const vt = env.vtpass;
    return {
      status: 'ok',
      mode: env.nodeEnv,
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      signupVerification: {
        nigeria: VERIFY_LABEL[env.signupVerification],
        sierraLeone: VERIFY_LABEL[env.slSignupVerification],
        emailBackup: env.firebase.projectId ? 'Firebase email link' : 'off',
      },
      email: !isMailConfigured()
        ? 'NOT configured — set RESEND_API_KEY'
        : mailError
          ? `configured, but the last email FAILED at ${mailError.at}: ${mailError.hint}`
          : 'configured',
      notifications: {
        push: env.firebase.serviceAccount ? 'on (Firebase Cloud Messaging)' : 'off — set FIREBASE_SERVICE_ACCOUNT',
        adminWebhook: env.adminWebhook.url ? `on${env.adminWebhook.secret ? ' (signed)' : ''}` : 'off — set ADMIN_WEBHOOK_URL',
      },
      cashwyre: {
        keys: env.cashwyre.secretKey && env.cashwyre.businessCode ? 'set' : 'MISSING',
        webhook: env.cashwyre.webhookToken ? 'set' : 'MISSING — set CASHWYRE_WEBHOOK_TOKEN',
        transfers: env.cashwyre.payouts ? 'on' : 'off (CASHWYRE_PAYOUTS)',
      },
      kuda: {
        mode: env.kuda.env,
        keys: env.kuda.email && env.kuda.apiKey && env.kuda.accountNumber ? 'set' : 'MISSING — set KUDA_EMAIL, KUDA_API_KEY, KUDA_ACCOUNT_NUMBER',
        addMoney: env.paymentProvider === 'kuda' ? 'on' : 'off — set PAYMENT_PROVIDER=kuda',
        webhook: env.kuda.webhookToken ? 'set' : 'MISSING — set KUDA_WEBHOOK_TOKEN',
      },
      hawa: env.anthropic.apiKey ? `on (${env.anthropic.model})` : 'off — set ANTHROPIC_API_KEY',
      aminata: env.anthropic.apiKey ? 'on (customer support chat)' : 'off — set ANTHROPIC_API_KEY',
      monime: {
        keys: env.monime.accessToken && env.monime.spaceId ? 'set' : 'MISSING — set MONIME_ACCESS_TOKEN, MONIME_SPACE_ID',
        webhook: env.monime.webhookSecret ? 'set' : 'MISSING — set MONIME_WEBHOOK_SECRET',
        mode:
          env.monime.mode !== 'live' || String(env.monime.accessToken || '').startsWith('mon_test_')
            ? 'TEST (admins only, transfers not via Monime) — set MONIME_MODE=live with a live token to open it to customers'
            : 'live',
        instantAddMoney: env.monime.accessToken && env.monime.spaceId ? 'on (Sierra Leone)' : 'off',
        amountUnit: env.monime.amountUnit,
      },
      vtpass: {
        mode: vt.environment,
        keys: vt.apiKey && vt.publicKey && vt.secretKey ? 'set' : 'MISSING',
        services: vt.services,
      },
    };
  };
  app.get('/', (req, res) => res.json({ success: true, data: { name: 'Dalabapay API', ...status() } }));
  // Logo for emails (mail apps load it from here).
  app.get('/email/logo.png', (req, res) => {
    res.set({ 'Cache-Control': 'public, max-age=604800', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    res.sendFile(require('path').join(__dirname, 'email', 'logo.png'));
  });
  app.head('/', (req, res) => res.status(200).end());
  app.get('/health', (req, res) =>
    res.json({
      success: true,
      data: {
        ...status(),
        time: new Date().toISOString(),
      },
    }),
  );

  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/me', require('./routes/me'));
  app.use('/api/wallet', require('./routes/wallet'));
  app.use('/api/transactions', require('./routes/transactions'));
  app.use('/api/services/sl', require('./routes/sl'));
  app.use('/api/services', require('./routes/services'));
  app.use('/api/commission', require('./routes/commission'));
  app.use('/api/referrals', require('./routes/referrals'));
  app.use('/api/notifications', require('./routes/notifications'));
  app.use('/api/offers', require('./routes/offers'));
  app.use('/api/app', require('./routes/app'));
  app.use('/api/waitlist', require('./routes/waitlist'));
  app.use('/api/disputes', require('./routes/disputes'));
  app.use('/api/support', require('./routes/support'));
  app.use('/api/kyc', require('./routes/kyc'));
  app.use('/api/tiers', require('./routes/tiers'));
  app.use('/api/agent', require('./routes/agent'));
  app.use('/api/payouts', require('./routes/payouts'));
  app.use('/api/cards', require('./routes/cards'));
  app.use('/api/webhooks', require('./routes/webhooks'));
  // Confirm / Cancel links in admin webhook messages (bank top-ups).
  app.use('/api/funding-actions', express.urlencoded({ extended: false, limit: '4kb' }), require('./routes/fundingActions'));
  app.use('/api/admin', require('./routes/admin'));

  if (!env.isProd && env.paymentProvider === 'simulator') {
    app.use('/api/dev', require('./routes/dev'));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
