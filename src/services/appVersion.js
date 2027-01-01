// Forced updates. The app sends "X-App-Version: 1.5.1" on every request.
//  • An app older than settings.app.minVersion gets 426 UPDATE_REQUIRED.
//  • With blockOldApps on, an app that sends no version at all (1.5.0 and
//    earlier, before this existed) gets the same answer — its error message
//    tells the person to update from the Play Store.
// Browsers (the website) never send the header and are never blocked, and a
// few paths stay open so the update screen itself can work.
const { getSettings } = require('./settings');

function cmp(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}

// Webhooks (VTpass, Monime, Paystack…) and email links are servers or browsers, not the app.
const OPEN = ['/api/app/version', '/api/health', '/api/status', '/api/offers/images', '/api/webhooks', '/api/funding-actions', '/api/dev', '/api/waitlist'];

// A phone app (Dart's http client) versus a browser: browsers send Origin on
// API calls from the website; the app does not.
const isBrowser = (req) => Boolean(req.get('origin')) || /Mozilla\//.test(req.get('user-agent') || '');

async function appInfo() {
  const s = await getSettings();
  return { ...(s.app || {}) };
}

function guard() {
  return async (req, res, next) => {
    try {
      if (!req.path.startsWith('/api/') || OPEN.some((p) => req.path.startsWith(p))) return next();
      const version = req.get('x-app-version');
      if (!version && isBrowser(req)) return next();
      const a = await appInfo();
      const tooOld = version ? a.minVersion && cmp(version, a.minVersion) < 0 : a.blockOldApps;
      if (!tooOld) return next();
      return res.status(426).json({
        success: false,
        code: 'UPDATE_REQUIRED',
        message: `${a.message || 'Please update Dalabapay to continue.'} Open the Play Store and tap Update.`,
        storeUrl: a.androidUrl,
        minVersion: a.minVersion || null,
      });
    } catch (e) {
      return next(); // never lock people out because of a settings hiccup
    }
  };
}

module.exports = { guard, appInfo, cmp };
