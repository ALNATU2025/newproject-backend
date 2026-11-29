// Nigeria account levels: new accounts transact a little until they
// upgrade; admins can change the level and set limits for one user.
const { api, auth, useDatabase, readyUser } = require('./helpers');
const { User } = require('../src/models');
const { grandfatherNigerianTiers } = require('../src/services/bootstrap');
const { clearSettingsCache } = require('../src/services/settings');

useDatabase('ngtiers');

describe('Nigeria tiers', () => {
  test('Tier 1 caps the wallet and daily spend; upgrade lifts it', async () => {
    const u = await readyUser({ tier: 1 });
    // Tier 1 holds up to ₦50,000.
    let r = await api().post('/api/dev/simulate-transfer').set(auth(u.token)).send({ amount: 60000 });
    expect(r.status).toBeGreaterThanOrEqual(400);
    r = await api().post('/api/dev/simulate-transfer').set(auth(u.token)).send({ amount: 40000 });
    expect(r.status).toBeLessThan(400);
    // Daily spend ₦20,000.
    r = await api().post('/api/services/airtime').set(auth(u.token)).send({ network: 'mtn', phone: '08031234567', amount: 25000, pin: u.pin });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('TIER_DAILY_LIMIT');
    r = await api().get('/api/tiers').set(auth(u.token));
    expect(r.body.data).toMatchObject({ tier: 1, currency: 'NGN' });
    expect(r.body.data.tiers[0]).toMatchObject({ daily: 20000, maxBalance: 50000 });
    await User.updateOne({ _id: u.user.id }, { $set: { tier: 2 } });
    r = await api().post('/api/services/airtime').set(auth(u.token)).send({ network: 'mtn', phone: '08031234567', amount: 25000, pin: u.pin });
    expect(r.body.error && r.body.error.code).not.toBe('TIER_DAILY_LIMIT');
  });

  test('admin sets a tier and custom limits for one user', async () => {
    const admin = await readyUser({ role: 'super', email: 'boss@x.co', phone: '08030000001' });
    const u = await readyUser({ tier: 1, email: 'new@x.co', phone: '08030000002' });
    let r = await api().patch(`/api/admin/users/${u.user.id}`).set(auth(admin.token)).send({ tierDaily: 1000, tierMaxBalance: 2000 });
    expect(r.status).toBe(200);
    r = await api().post('/api/dev/simulate-transfer').set(auth(u.token)).send({ amount: 3000 });
    expect(r.status).toBeGreaterThanOrEqual(400);
    r = await api().get('/api/tiers').set(auth(u.token));
    expect(r.body.data.customLimits).toEqual({ daily: 1000, maxBalance: 2000 });
    r = await api().patch(`/api/admin/users/${u.user.id}`).set(auth(admin.token)).send({ tier: 4, tierDaily: null, tierMaxBalance: null });
    expect(r.status).toBe(200);
    const fresh = await User.findById(u.user.id);
    expect(fresh.tier).toBe(4);
    expect(fresh.tierDaily).toBeUndefined();
  });

  test('existing Nigerian accounts are moved to Tier 3 once', async () => {
    const u = await readyUser({ tier: 1, email: 'old@x.co', phone: '08030000003' });
    clearSettingsCache();
    expect(await grandfatherNigerianTiers()).toBeGreaterThanOrEqual(1);
    expect((await User.findById(u.user.id)).tier).toBe(3);
    await User.updateOne({ _id: u.user.id }, { $set: { tier: 1 } });
    clearSettingsCache();
    expect(await grandfatherNigerianTiers()).toBe(0);
  });
});
