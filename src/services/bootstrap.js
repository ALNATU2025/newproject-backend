// Start-up tasks: promote owner accounts listed in SUPER_ADMIN_EMAILS, and
// one-time data changes.
const env = require('../config/env');
const { User } = require('../models');

async function promoteSuperAdmins() {
  if (!env.superAdminEmails.length) return 0;
  const r = await User.updateMany(
    { email: { $in: env.superAdminEmails }, role: { $ne: 'super' } },
    { $set: { role: 'super', isActive: true, isApproved: true } },
  );
  if (r.modifiedCount) console.log(`Promoted ${r.modifiedCount} account(s) to Super Admin from SUPER_ADMIN_EMAILS`);
  return r.modifiedCount;
}

/**
 * Nigeria account levels arrived on this date: accounts that already
 * existed keep transacting as before (Tier 3); new sign-ups start on Tier 1.
 * Runs once (settings.migrations.ngTiersV1).
 */
async function grandfatherNigerianTiers() {
  // eslint-disable-next-line global-require
  const { getSettings, updateSettings } = require('./settings');
  const s = await getSettings({ fresh: true });
  if (s.migrations && s.migrations.ngTiersV1) return 0;
  const at = new Date();
  const r = await User.updateMany(
    { country: { $ne: 'SL' }, createdAt: { $lt: at }, $or: [{ tier: { $exists: false } }, { tier: { $lt: 3 } }] },
    { $set: { tier: 3 } },
  );
  await updateSettings({ migrations: { ngTiersV1: at.toISOString() } });
  if (r.modifiedCount) console.log(`Account levels: ${r.modifiedCount} existing Nigerian account(s) set to Tier 3`);
  return r.modifiedCount;
}

/**
 * Past VTpass payments where VTpass recorded less than we charged (for
 * example a 2-month TV payment processed as 1 month): refund the difference
 * once (settings.migrations.shortfallsV1).
 */
async function refundPastShortfalls() {
  // eslint-disable-next-line global-require
  const { getSettings, updateSettings } = require('./settings');
  // eslint-disable-next-line global-require
  const { refundShortfall } = require('./ledger');
  // eslint-disable-next-line global-require
  const { Transaction } = require('../models');
  const s = await getSettings({ fresh: true });
  if (s.migrations && s.migrations.shortfallsV1) return 0;
  const list = await Transaction.find({
    // TV payments only (where amounts are always in Naira).
    type: 'cable',
    status: 'success',
    refunded: { $ne: true },
    'metadata.shortfallRefund': { $exists: false },
    'metadata.providerRaw.amount': { $ne: null },
    direction: 'debit',
  }).limit(5000);
  let n = 0;
  for (const t of list) {
    const delivered = Math.round(Number(t.metadata.providerRaw.amount) * 100);
    if (Number.isNaN(delivered)) continue;
    // eslint-disable-next-line no-await-in-loop
    const r = await refundShortfall(t, delivered).catch(() => null);
    if (r) n += 1;
  }
  await updateSettings({ migrations: { shortfallsV1: new Date().toISOString(), shortfallsRefunded: n } });
  if (n) console.log(`Shortfall refunds: ${n} past payment(s) partly refunded`);
  return n;
}

module.exports = { promoteSuperAdmins, grandfatherNigerianTiers, refundPastShortfalls };
