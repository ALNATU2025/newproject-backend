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

module.exports = { promoteSuperAdmins, grandfatherNigerianTiers };
