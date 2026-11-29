// Account levels (tiers) for Nigeria and Sierra Leone. Each tier has a daily
// spending limit and a maximum wallet balance (Naira: settings.ngTiers,
// Leones: settings.slTiers). An admin can give one user custom limits
// (user.tierDaily / user.tierMaxBalance).
//   Tier 1  after sign-up (once an admin approves the account)
//   Tier 2  ID document (NIN, national ID, passport, voter's card)
//   Tier 3  bank account
//   Tier 4  business licence
// Upgrades are requested by the customer and approved by an admin.
// Limits are editable in Admin → Settings (slTiers).
const { Transaction, User } = require('../models');
const { badRequest } = require('../utils/errors');
const { startOfLagosDay } = require('../utils/helpers');
const { formatMoney } = require('../utils/money');
const { raiseAlert } = require('./alerts');

const TIERS = [1, 2, 3, 4];

const TIER_INFO = {
  1: { name: 'Tier 1', requirement: 'Sign up and get approved' },
  2: { name: 'Tier 2', requirement: 'Add your NIN, BVN or another ID document' },
  3: { name: 'Tier 3', requirement: 'Connect your bank account' },
  4: { name: 'Tier 4', requirement: 'Add your business licence' },
};

const isSl = (user) => user && user.country === 'SL';
const tierOf = (user) => Math.min(4, Math.max(1, Number(user.tier) || 1));
const money = (user) => (minor) => formatMoney(minor, isSl(user) ? 'SLE' : 'NGN');
const table = (settings, user) => (isSl(user) ? settings.slTiers : settings.ngTiers) || {};

/** The tier's limits; with [user], that user's custom limits win. */
function tierLimits(settings, tier, user) {
  const t = table(settings, user || { country: 'SL' })[String(tier)] || {};
  const out = { daily: t.daily ?? null, maxBalance: t.maxBalance ?? null, custom: false };
  if (user && user.tierDaily != null) Object.assign(out, { daily: user.tierDaily, custom: true });
  if (user && user.tierMaxBalance != null) Object.assign(out, { maxBalance: user.tierMaxBalance, custom: true });
  return out;
}

/** Leones spent today across every service (pending and successful). */
async function spentToday(userId) {
  const [row] = await Transaction.aggregate([
    {
      $match: {
        user: userId,
        direction: 'debit',
        wallet: { $ne: 'commission' },
        status: { $in: ['pending', 'success', 'disputed'] },
        createdAt: { $gte: startOfLagosDay() },
      },
    },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return row ? row.total : 0;
}

/** Repeated blocked attempts look like probing: tell the admins once a day. */
async function noteBlocked(user, what) {
  try {
    const key = `tierBlocks.${new Date().toISOString().slice(0, 10)}`;
    const u = await User.findOneAndUpdate({ _id: user._id }, { $inc: { [key]: 1 } }, { new: true, projection: { tierBlocks: 1 } });
    const count = u && u.tierBlocks ? u.tierBlocks[new Date().toISOString().slice(0, 10)] : 0;
    if (count === 3) {
      await raiseAlert({
        type: 'suspicious',
        severity: 'warning',
        title: 'Repeated limit attempts',
        body: `${user.fullName} has been blocked by their Tier ${tierOf(user)} limit 3 times today (${what}).`,
        user: user._id,
      });
    }
  } catch {
    // never block the request on this
  }
}

/** Throws when [amount] (cents) would go over today's limit for the tier. */
async function assertDailyLimit(user, amount, settings) {
  if (!user || (user.role && user.role !== 'user')) return; // staff accounts aren't limited
  const tier = tierOf(user);
  const le = money(user);
  const { daily } = tierLimits(settings, tier, user);
  if (daily == null) return;
  const used = await spentToday(user._id);
  if (used + amount > daily) {
    await noteBlocked(user, 'daily limit');
    const left = Math.max(0, daily - used);
    throw badRequest(
      `Your Tier ${tier} daily limit is ${le(daily)}. You can still spend ${le(left)} today. Upgrade your account level for higher limits.`,
      'TIER_DAILY_LIMIT',
    );
  }
}

/**
 * Throws when receiving [amount] would take a Sierra Leone wallet over its
 * tier's maximum balance. [who] is used in the message ("your" / a name).
 */
async function assertCanReceive(userOrId, amount, settings, { who = 'your' } = {}) {
  const user = userOrId && userOrId.balance !== undefined && userOrId.country
    ? userOrId
    : await User.findById(userOrId).select('fullName country tier balance role tierDaily tierMaxBalance');
  if (!user || (user.role && user.role !== 'user')) return; // staff accounts aren't limited
  const tier = tierOf(user);
  const le = money(user);
  const { maxBalance } = tierLimits(settings, tier, user);
  if (maxBalance == null) return;
  if ((user.balance || 0) + amount > maxBalance) {
    await noteBlocked(user, 'balance limit');
    const room = Math.max(0, maxBalance - (user.balance || 0));
    throw badRequest(
      who === 'your'
        ? `Your Tier ${tier} wallet can hold up to ${le(maxBalance)}. You can add ${le(room)} more. Upgrade your account level to hold more.`
        : `${who}'s wallet can't receive this much right now (account level limit). Try a smaller amount.`,
      'TIER_BALANCE_LIMIT',
    );
  }
}

/** What the app shows on the Account level screen. */
function describe(user, settings) {
  const tier = tierOf(user);
  const own = tierLimits(settings, tier, user);
  return {
    tier,
    currency: isSl(user) ? 'SLE' : 'NGN',
    approved: Boolean(user.isApproved),
    customLimits: own.custom ? { daily: own.daily == null ? null : own.daily / 100, maxBalance: own.maxBalance == null ? null : own.maxBalance / 100 } : null,
    tiers: TIERS.map((t) => {
      const l = tierLimits(settings, t, { country: user.country });
      return {
        tier: t,
        ...TIER_INFO[t],
        daily: l.daily == null ? null : l.daily / 100,
        maxBalance: l.maxBalance == null ? null : l.maxBalance / 100,
        reached: t <= tier,
      };
    }),
  };
}

module.exports = { TIERS, TIER_INFO, tierOf, tierLimits, spentToday, assertDailyLimit, assertCanReceive, describe, isSl };
