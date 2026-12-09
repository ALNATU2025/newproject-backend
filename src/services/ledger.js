// Refunds and the other balance movements shared by users and admins.
const { Transaction, User } = require('../models');
const { conflict, badRequest } = require('../utils/errors');
const { makeReference } = require('../utils/helpers');
const wallet = require('./wallet');
const { notify } = require('./notify');
const { fmt } = require('./limits');

/**
 * Returns money for a debit transaction to the user's main wallet, marks it
 * refunded and takes back any commission paid on it. `amount` (kobo)
 * defaults to the full amount. Safe against double refunds.
 */
/** Tells admins (push + Hawa) that a bill payment or bank transfer failed. */
async function alertFailedPayment(txn, refunded, reason) {
  // eslint-disable-next-line global-require
  const { BILL_SERVICES } = require('../models/constants');
  if (![...BILL_SERVICES, 'payout'].includes(txn.type)) return;
  // eslint-disable-next-line global-require
  const settings = await require('./settings').getSettings();
  if (settings.adminNotify && settings.adminNotify.failedPayments === false) return;
  const u = await User.findById(txn.user).select('fullName country');
  // eslint-disable-next-line global-require
  const { formatMoney } = require('../utils/money');
  const money = formatMoney(txn.amount, txn.currency || (u && u.country === 'SL' ? 'SLE' : 'NGN'));
  // eslint-disable-next-line global-require
  await require('./alerts').raiseAlert({
    type: 'provider',
    severity: 'warning',
    title: 'Payment failed',
    body: `${u ? u.fullName : 'A customer'}'s ${txn.description || txn.type} (${money}, ${txn.reference}) failed${reason ? `: ${reason}` : ''}. ${refunded ? 'Refunded to their wallet.' : ''}`.trim(),
    user: txn.user,
    transaction: txn._id,
  });
}

async function refundTransaction(txn, { amount, reason, actor = null, status = 'refunded' } = {}) {
  if (txn.direction !== 'debit') throw badRequest('Only payments can be refunded.');
  const refundAmount = amount === undefined ? txn.amount : amount;
  if (refundAmount <= 0 || refundAmount > txn.amount) {
    throw badRequest('Refund amount must be between ₦0 and the payment amount.');
  }
  // Claim the refund atomically so two admins can't refund twice.
  // A failed payment keeps its reason (logs, Hawa, Aminata, admin).
  const why = reason ? String(reason).slice(0, 300) : null;
  const claimed = await Transaction.findOneAndUpdate(
    { _id: txn._id, refunded: false },
    [
      {
        $set: {
          refunded: true,
          status,
          metadata: {
            $mergeObjects: [{ $ifNull: ['$metadata', {}] }, why ? (status === 'failed' ? { failureReason: why } : { refundReason: why }) : {}],
          },
        },
      },
    ],
    { new: true },
  );
  if (!claimed) throw conflict('This payment has already been refunded.', 'ALREADY_REFUNDED');

  const { before, after } = await wallet.credit(txn.user, refundAmount);

  // Take back commission paid on this purchase (never below zero).
  if (txn.commission > 0) {
    await User.updateOne({ _id: txn.user }, [
      {
        $set: {
          commissionBalance: { $max: [0, { $subtract: ['$commissionBalance', txn.commission] }] },
          lifetimeCommission: { $max: [0, { $subtract: ['$lifetimeCommission', txn.commission] }] },
        },
      },
    ]);
  }

  if (status === 'failed') alertFailedPayment(txn, refundAmount, reason).catch(() => {});

  const refund = await Transaction.create({
    user: txn.user,
    reference: makeReference('RF'),
    type: 'refund',
    direction: 'credit',
    amount: refundAmount,
    status: 'success',
    description: `Refund · ${txn.description || txn.reference}`,
    balanceBefore: before,
    balanceAfter: after,
    relatedTransaction: txn._id,
    actor,
    adminNote: reason || null,
    service: txn.service,
  });
  await notify(txn.user, {
    title: 'Refund received',
    body: `${fmt(refundAmount, txn.currency)} has been returned to your wallet for ${txn.description || txn.reference}.`,
    kind: 'wallet',
    data: { transactionId: String(refund._id) },
  });
  return { original: claimed, refund };
}

/**
 * The provider delivered less than the customer paid (e.g. 1 of 2 months):
 * return the difference to the wallet, take back the matching share of the
 * commission, and tell the customer. The payment stays successful. Once only.
 */
async function refundShortfall(txn, deliveredMinor, { actor = null } = {}) {
  const short = (txn.amount || 0) - (deliveredMinor || 0);
  // Ignore rounding (under ₦50 or 1%).
  if (!(deliveredMinor >= 0) || short <= Math.max(5000, Math.round(txn.amount * 0.01))) return null;
  const claimed = await Transaction.findOneAndUpdate(
    { _id: txn._id, status: 'success', refunded: { $ne: true }, 'metadata.shortfallRefund': { $exists: false } },
    { $set: { 'metadata.shortfallRefund': { amount: short, delivered: deliveredMinor, at: new Date() } } },
    { new: true },
  );
  if (!claimed) return null;
  const { before, after } = await wallet.credit(txn.user, short);
  if (claimed.commission > 0) {
    const back = Math.round((claimed.commission * short) / claimed.amount);
    if (back > 0) {
      await User.updateOne({ _id: txn.user }, [
        {
          $set: {
            commissionBalance: { $max: [0, { $subtract: ['$commissionBalance', back] }] },
            lifetimeCommission: { $max: [0, { $subtract: ['$lifetimeCommission', back] }] },
          },
        },
      ]);
      await Transaction.updateOne({ _id: txn._id }, { $inc: { commission: -back } });
    }
  }
  const refund = await Transaction.create({
    user: txn.user,
    reference: makeReference('RF'),
    type: 'refund',
    direction: 'credit',
    amount: short,
    status: 'success',
    description: `Part refund · ${txn.description || txn.reference}`,
    balanceBefore: before,
    balanceAfter: after,
    relatedTransaction: txn._id,
    actor,
    adminNote: `Provider delivered ${fmt(deliveredMinor, txn.currency)} of ${fmt(txn.amount, txn.currency)}`,
    service: txn.service,
  });
  await notify(txn.user, {
    title: 'Part of your payment refunded',
    body: `${txn.description || txn.reference}: the provider processed ${fmt(deliveredMinor, txn.currency)} of the ${fmt(txn.amount, txn.currency)} you paid. We've returned ${fmt(short, txn.currency)} to your wallet.`,
    kind: 'wallet',
    data: { transactionId: String(refund._id) },
  });
  return refund;
}

module.exports = { refundTransaction, refundShortfall };
