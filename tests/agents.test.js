// Agent programme: apply, admin approval, extra commission and target bonuses.
const { api, auth, useDatabase, readyUser } = require('./helpers');
const { User, Transaction } = require('../src/models');
const { onPurchase, monthKey } = require('../src/services/agents');
const { getSettings } = require('../src/services/settings');

useDatabase('agents');

describe('agent programme', () => {
  test('apply → approve → extra commission + one-off target bonuses', async () => {
    const admin = await readyUser({ role: 'super', email: 'boss@x.co', phone: '08030000011' });
    const u = await readyUser({ email: 'shop@x.co', phone: '08030000012' });

    let r = await api().get('/api/agent').set(auth(u.token));
    expect(r.body.data).toMatchObject({ status: 'none', canApply: true, currency: 'NGN' });
    expect(r.body.data.levels[1]).toMatchObject({ name: 'Bronze', monthlyVolume: 300000, bonus: 1500 });

    r = await api().post('/api/agent/apply').set(auth(u.token)).send({ businessName: 'Ada Stores', address: '12 Market Rd, Aba' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('pending');

    r = await api().get('/api/admin/agents?status=pending').set(auth(admin.token));
    expect(r.body.data.counts.pending).toBe(1);
    expect(r.body.data.items[0].businessName).toBe('Ada Stores');
    r = await api().post(`/api/admin/agents/${u.user.id}/approve`).set(auth(admin.token));
    expect(r.status).toBe(200);

    const settings = await getSettings();
    // ₦100k purchase at Starter: 0.25% extra = ₦250.
    await onPurchase({ _id: undefined, user: u.user.id, amount: 100_000 * 100, service: 'airtime' }, settings);
    // ₦250k more passes Bronze (₦300k): 0.5% extra = ₦1,250 + ₦1,500 bonus.
    await onPurchase({ _id: undefined, user: u.user.id, amount: 250_000 * 100, service: 'data' }, settings);
    // Another purchase at Bronze doesn't pay the Bronze bonus again.
    await onPurchase({ _id: undefined, user: u.user.id, amount: 10_000 * 100, service: 'data' }, settings);

    const fresh = await User.findById(u.user.id);
    expect(fresh.agentMonth.key).toBe(monthKey());
    expect(fresh.agentMonth.volume).toBe(360_000 * 100);
    expect(fresh.agentMonth.paidLevels).toEqual([1]);
    const bonuses = await Transaction.find({ user: u.user.id, type: 'agent_bonus' }).sort({ createdAt: 1 });
    expect(bonuses.map((b) => b.amount / 100)).toEqual([250, 1250, 1500, 50]);
    expect(fresh.agentMonth.earned).toBe(3050 * 100);

    r = await api().get('/api/agent').set(auth(u.token));
    expect(r.body.data).toMatchObject({ status: 'active', level: 1, nextLevel: 2, volume: 360000, toNext: 640000, earned: 3050 });
    expect(r.body.data.levels[1]).toMatchObject({ reached: true, bonusPaid: true });
  });

  test('normal users get nothing extra; low tier cannot apply; admin edits levels', async () => {
    const admin = await readyUser({ role: 'super', email: 'boss2@x.co', phone: '08030000021' });
    const u = await readyUser({ email: 'n@x.co', phone: '08030000022', tier: 1 });
    await onPurchase({ user: u.user.id, amount: 100_000 * 100, service: 'airtime' }, await getSettings());
    expect(await Transaction.countDocuments({ user: u.user.id, type: 'agent_bonus' })).toBe(0);

    let r = await api().post('/api/agent/apply').set(auth(u.token)).send({ businessName: 'Shop', address: 'Somewhere 1' });
    expect(r.body.code).toBe('TIER_TOO_LOW');

    r = await api().patch('/api/admin/agents/program').set(auth(admin.token)).send({
      minTier: 1,
      ngLevels: [{ name: 'Starter', monthlyVolume: 0, extraPercent: 0.1, bonus: 0 }, { name: 'Pro', monthlyVolume: 50000, extraPercent: 1, bonus: 500 }],
    });
    expect(r.status).toBe(200);
    expect(r.body.data.ngLevels[1]).toEqual({ name: 'Pro', monthlyVolume: 50000, extraPercent: 1, bonus: 500 });
    r = await api().post('/api/agent/apply').set(auth(u.token)).send({ businessName: 'Shop', address: 'Somewhere 1' });
    expect(r.status).toBe(200);
  });
});
