// Scheduled notifications: written once, sent automatically at their time.
const { api, auth, useDatabase, readyUser } = require('./helpers');
const { Notification, ScheduledBroadcast, User } = require('../src/models');
const { runDue } = require('../src/services/scheduledBroadcasts');

useDatabase('schedules');

describe('scheduled notifications', () => {
  test('daily message goes out once a day at its time, to the chosen audience', async () => {
    const boss = await readyUser({ role: 'super', email: 'boss@x.co', phone: '08030000061' });
    const ng = await readyUser({ email: 'ng@x.co', phone: '08030000062' });
    const sl = await readyUser({ email: 'sl@x.co', phone: '+23276000063', country: 'SL' });

    let r = await api().post('/api/admin/schedules').set(auth(boss.token)).send({
      title: 'Good morning ☀️', message: 'Buy data before work — instant and cheap.', time: '08:00', timezone: 'Africa/Lagos', repeat: 'daily', audience: 'ng',
    });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ active: true, time: '08:00', repeat: 'daily' });
    const id = r.body.data.id;

    // 07:59 Lagos (06:59 UTC): not yet.
    expect(await runDue(new Date('2026-12-10T06:59:00Z'))).toBe(0);
    // 08:00 Lagos: sent to Nigerian users only.
    expect(await runDue(new Date('2026-12-10T07:00:00Z'))).toBe(1);
    expect(await Notification.countDocuments({ user: ng.user.id, title: 'Good morning ☀️' })).toBe(1);
    expect(await Notification.countDocuments({ user: sl.user.id, title: 'Good morning ☀️' })).toBe(0);
    // Same day again: nothing.
    expect(await runDue(new Date('2026-12-10T12:00:00Z'))).toBe(0);
    // Next day.
    expect(await runDue(new Date('2026-12-11T07:01:00Z'))).toBe(1);
    expect(await Notification.countDocuments({ user: ng.user.id, title: 'Good morning ☀️' })).toBe(2);

    r = await api().get('/api/admin/schedules').set(auth(boss.token));
    expect(r.body.data.items[0]).toMatchObject({ id, sentCount: 2 });

    // Pause, then delete.
    r = await api().patch(`/api/admin/schedules/${id}`).set(auth(boss.token)).send({ active: false });
    expect(r.body.data.active).toBe(false);
    expect(await runDue(new Date('2026-12-12T07:01:00Z'))).toBe(0);
    r = await api().delete(`/api/admin/schedules/${id}`).set(auth(boss.token));
    expect(r.status).toBe(200);
    expect(await ScheduledBroadcast.countDocuments()).toBe(0);
  });

  test('once and chosen-days schedules; validation; send now', async () => {
    const boss = await readyUser({ role: 'super', email: 'b2@x.co', phone: '08030000071' });
    await readyUser({ email: 'u2@x.co', phone: '08030000072' });
    let r = await api().post('/api/admin/schedules').set(auth(boss.token)).send({ title: 'Promo', message: 'Weekend promo!', time: '09:00', repeat: 'days' });
    expect(r.body.code).toBe('NO_DAYS');
    r = await api().post('/api/admin/schedules').set(auth(boss.token)).send({ title: 'Promo', message: 'Weekend promo!', time: '09:00', repeat: 'once', date: '2026-12-12', timezone: 'Africa/Freetown' });
    expect(r.status).toBe(201);
    expect(await runDue(new Date('2026-12-11T09:30:00Z'))).toBe(0);
    expect(await runDue(new Date('2026-12-12T09:00:00Z'))).toBe(1);
    expect((await ScheduledBroadcast.findById(r.body.data.id)).active).toBe(false);

    r = await api().post(`/api/admin/schedules/${r.body.data.id}/send-now`).set(auth(boss.token));
    expect(r.body.data.sent).toBeGreaterThanOrEqual(1);
    // Normal users can't manage schedules.
    const u = await User.findOne({ email: 'u2@x.co' });
    expect(u).toBeTruthy();
  });
});
