// Agent programme. Approved agents earn, on top of the normal commission:
//  • extraPercent of every successful purchase, at their current level;
//  • a one-off bonus the first time each month their purchase volume
//    reaches a level's target.
// Levels and amounts: settings.agentProgram (ngLevels in kobo, slLevels in
// Leone cents). Volume resets at the start of each month (Africa/Lagos).
const { Transaction, User } = require('../models');
const { makeReference } = require('../utils/helpers');
const { percentOf } = require('../utils/money');
const wallet = require('./wallet');
const { notify } = require('./notify');
const { fmt } = require('./limits');

const isSl = (u) => u && u.country === 'SL';
const cur = (u) => (isSl(u) ? 'SLE' : 'NGN');

/** 'YYYY-MM' in Lagos time. */
function monthKey(d = new Date()) {
  const t = new Date(d.getTime() + 60 * 60 * 1000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
}

function levelsFor(settings, user) {
  const p = settings.agentProgram || {};
  const list = (isSl(user) ? p.slLevels : p.ngLevels) || [];
  return [...list].sort((a, b) => (a.monthlyVolume || 0) - (b.monthlyVolume || 0));
}

/** Index of the highest level reached by [volume]. */
function levelIndex(levels, volume) {
  let i = 0;
  levels.forEach((l, k) => {
    if (volume >= (l.monthlyVolume || 0)) i = k;
  });
  return i;
}

/** Adds [amount] to this month's volume; returns the new volume. */
async function addVolume(userId, amount, key) {
  let u = await User.findOneAndUpdate(
    { _id: userId, 'agentMonth.key': key },
    { $inc: { 'agentMonth.volume': amount } },
    { new: true, projection: 'agentMonth country fullName' },
  );
  if (!u) {
    u = await User.findOneAndUpdate(
      { _id: userId, 'agentMonth.key': { $ne: key } },
      { $set: { agentMonth: { key, volume: amount, earned: 0, paidLevels: [] } } },
      { new: true, projection: 'agentMonth country fullName' },
    );
  }
  if (!u) {
    // Another purchase started the month at the same moment.
    u = await User.findOneAndUpdate(
      { _id: userId, 'agentMonth.key': key },
      { $inc: { 'agentMonth.volume': amount } },
      { new: true, projection: 'agentMonth country fullName' },
    );
  }
  return u;
}

async function creditBonus(user, amount, description, txn) {
  const { before, after } = await wallet.credit(user._id, amount, {
    wallet: 'commission',
    extraInc: { lifetimeCommission: amount, 'agentMonth.earned': amount },
  });
  await Transaction.create({
    user: user._id,
    reference: makeReference('AG'),
    type: 'agent_bonus',
    wallet: 'commission',
    direction: 'credit',
    amount,
    status: 'success',
    service: txn ? txn.service : undefined,
    description,
    balanceBefore: before,
    balanceAfter: after,
    relatedTransaction: txn ? txn._id : undefined,
  });
}

/**
 * After a successful purchase by an active agent: count the volume, pay the
 * extra commission and any target bonus just reached.
 */
async function onPurchase(txn, settings) {
  const program = settings.agentProgram || {};
  if (program.enabled === false) return;
  const owner = await User.findById(txn.user).select('agent country fullName').lean();
  if (!owner || !owner.agent || owner.agent.status !== 'active') return;
  const key = monthKey();
  const u = await addVolume(owner._id, txn.amount, key);
  if (!u) return;
  const levels = levelsFor(settings, owner);
  if (!levels.length) return;
  const idx = levelIndex(levels, u.agentMonth.volume);
  const level = levels[idx];

  const extra = percentOf(txn.amount, level.extraPercent || 0);
  if (extra > 0) await creditBonus(owner, extra, `Agent ${level.name} commission`, txn);

  // Target bonuses: each level once per month (a big purchase can pass several).
  for (let k = 1; k <= idx; k += 1) {
    const l = levels[k];
    if (!(l.bonus > 0)) continue;
    const claimed = await User.updateOne(
      { _id: owner._id, 'agentMonth.key': key, 'agentMonth.paidLevels': { $ne: k } },
      { $push: { 'agentMonth.paidLevels': k } },
    );
    if (!claimed.modifiedCount) continue;
    await creditBonus(owner, l.bonus, `Agent target bonus · ${l.name}`, null);
    await notify(owner._id, {
      title: `You reached ${l.name}! 🎉`,
      body: `Your sales this month passed ${fmt(l.monthlyVolume, cur(owner))}. We've added a ${fmt(l.bonus, cur(owner))} bonus to your earnings, and you now earn ${l.extraPercent}% extra on every purchase.`,
      kind: 'commission',
    });
  }
}

/** What the agent screen shows. */
function describe(user, settings) {
  const program = settings.agentProgram || {};
  const levels = levelsFor(settings, user);
  const key = monthKey();
  const m = user.agentMonth && user.agentMonth.key === key ? user.agentMonth : { volume: 0, earned: 0, paidLevels: [] };
  const idx = levelIndex(levels, m.volume || 0);
  const next = levels[idx + 1] || null;
  const a = user.agent || {};
  const toMajor = (v) => (v == null ? null : v / 100);
  return {
    enabled: program.enabled !== false,
    status: a.status || 'none',
    currency: cur(user),
    minTier: program.minTier || 1,
    tier: user.tier || 1,
    canApply: (a.status || 'none') !== 'active' && (a.status || 'none') !== 'pending' && (user.tier || 1) >= (program.minTier || 1) && user.isApproved !== false,
    businessName: a.businessName || null,
    since: a.since || null,
    rejectionReason: a.status === 'rejected' ? a.rejectionReason || null : null,
    month: key,
    volume: toMajor(m.volume || 0),
    earned: toMajor(m.earned || 0),
    level: levels.length ? idx : null,
    nextLevel: next ? idx + 1 : null,
    toNext: next ? toMajor(Math.max(0, next.monthlyVolume - (m.volume || 0))) : null,
    levels: levels.map((l, k) => ({
      name: l.name,
      monthlyVolume: toMajor(l.monthlyVolume || 0),
      extraPercent: l.extraPercent || 0,
      bonus: toMajor(l.bonus || 0),
      reached: k <= idx,
      bonusPaid: (m.paidLevels || []).includes(k),
    })),
  };
}

module.exports = { onPurchase, describe, monthKey, levelsFor, levelIndex };
