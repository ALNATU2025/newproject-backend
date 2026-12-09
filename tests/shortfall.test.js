// VTpass delivers less than the customer paid (e.g. 1 of 2 months of TV):
// the difference goes back to the wallet automatically, once.
const { useDatabase, readyUser } = require('./helpers');
const { User, Transaction } = require('../src/models');
const { refundShortfall } = require('../src/services/ledger');
const { refundPastShortfalls } = require('../src/services/bootstrap');
const { clearSettingsCache } = require('../src/services/settings');

useDatabase('shortfall');

async function tvPayment(userId, extra = {}) {
  return Transaction.create({
    user: userId,
    reference: `TV${Math.random().toString(36).slice(2, 8)}`,
    type: 'cable',
    wallet: 'main',
    direction: 'debit',
    amount: 42_000 * 100,
    commission: 420 * 100,
    status: 'success',
    description: 'DStv Sport × 2 months',
    ...extra,
  });
}

describe('shortfall refunds', () => {
  test('refunds the undelivered part once and takes back its commission', async () => {
    const u = await readyUser({});
    await User.updateOne({ _id: u.user.id }, { $set: { balance: 0, commissionBalance: 420 * 100, lifetimeCommission: 420 * 100 } });
    const t = await tvPayment(u.user.id);
    const r = await refundShortfall(t, 21_000 * 100);
    expect(r.amount).toBe(21_000 * 100);
    expect(await refundShortfall(await Transaction.findById(t._id), 21_000 * 100)).toBeNull();
    const fresh = await User.findById(u.user.id);
    expect(fresh.balance).toBe(21_000 * 100);
    expect(fresh.commissionBalance).toBe(210 * 100);
    const orig = await Transaction.findById(t._id);
    expect(orig.status).toBe('success');
    expect(orig.commission).toBe(210 * 100);
    expect(orig.metadata.shortfallRefund.amount).toBe(21_000 * 100);
    // Rounding differences are ignored.
    const t2 = await tvPayment(u.user.id, { amount: 10_000 * 100, commission: 0 });
    expect(await refundShortfall(t2, 9_990 * 100)).toBeNull();
  });

  test('one-time sweep refunds past TV payments VTpass under-delivered', async () => {
    const u = await readyUser({ email: 'p@x.co', phone: '08030000051' });
    await User.updateOne({ _id: u.user.id }, { $set: { balance: 0 } });
    await tvPayment(u.user.id, { commission: 0, metadata: { providerRaw: { amount: 21000 } } });
    await tvPayment(u.user.id, { commission: 0, metadata: { providerRaw: { amount: 42000 } } });
    clearSettingsCache();
    expect(await refundPastShortfalls()).toBe(1);
    expect((await User.findById(u.user.id)).balance).toBe(21_000 * 100);
    clearSettingsCache();
    expect(await refundPastShortfalls()).toBe(0);
  });
});
