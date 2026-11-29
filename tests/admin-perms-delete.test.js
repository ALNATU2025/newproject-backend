// Super Admin hand-picks staff permissions, and deletes customer accounts.
const { api, auth, useDatabase, readyUser } = require('./helpers');
const { User, Transaction } = require('../src/models');

useDatabase('permsdelete');

describe('custom permissions', () => {
  test('super picks permissions for a staff member', async () => {
    const boss = await readyUser({ role: 'super', email: 'boss@x.co', phone: '08030000031' });
    const staff = await readyUser({ role: 'support', email: 'sup@x.co', phone: '08030000032' });
    // Support can't change settings by default.
    let r = await api().patch('/api/admin/settings').set(auth(staff.token)).send({ minDeposit: 100 });
    expect(r.status).toBe(403);
    r = await api().get('/api/admin/roles').set(auth(boss.token));
    expect(r.body.data.permissions.find((p) => p.id === 'settings:write')).toMatchObject({ label: 'Change settings', superOnly: false });

    r = await api().patch(`/api/admin/roles/${staff.user.id}/permissions`).set(auth(boss.token)).send({ permissions: ['dashboard:read', 'settings:read', 'settings:write'] });
    expect(r.status).toBe(200);
    expect(r.body.data.permissions).toEqual(['dashboard:read', 'settings:read', 'settings:write']);
    expect(r.body.data.customPermissions).toBe(true);
    // Now settings work, but users:read (a support default) is gone.
    expect((await api().get('/api/admin/users').set(auth(staff.token))).status).toBe(403);
    expect((await api().get('/api/admin/settings').set(auth(staff.token))).status).toBe(200);

    // Super-only permissions can't be hand-picked.
    r = await api().patch(`/api/admin/roles/${staff.user.id}/permissions`).set(auth(boss.token)).send({ permissions: ['roles:manage'] });
    expect(r.body.code).toBe('SUPER_ONLY');
    // Back to the role's defaults.
    r = await api().patch(`/api/admin/roles/${staff.user.id}/permissions`).set(auth(boss.token)).send({ permissions: null });
    expect(r.body.data.customPermissions).toBe(false);
    expect((await api().get('/api/admin/users').set(auth(staff.token))).status).toBe(200);
    // Non-super can't use it.
    r = await api().patch(`/api/admin/roles/${boss.user.id}/permissions`).set(auth(staff.token)).send({ permissions: [] });
    expect(r.status).toBe(403);
  });
});

describe('delete account', () => {
  test('super deletes a customer; details removed, records kept', async () => {
    const boss = await readyUser({ role: 'super', email: 'boss2@x.co', phone: '08030000041' });
    const admin = await readyUser({ role: 'admin', email: 'adm@x.co', phone: '08030000042' });
    const u = await readyUser({ fullName: 'Ada Obi', email: 'ada@x.co', phone: '08030000043' });
    await User.updateOne({ _id: u.user.id }, { $set: { balance: 50000 } });
    await Transaction.create({ user: u.user.id, reference: 'T1', type: 'airtime', wallet: 'main', direction: 'debit', amount: 1000, status: 'success', description: 'Airtime' });

    // Admins can't delete by default.
    let r = await api().delete(`/api/admin/users/${u.user.id}`).set(auth(admin.token)).send({ reason: 'Asked', confirmName: 'Ada Obi' });
    expect(r.status).toBe(403);
    r = await api().delete(`/api/admin/users/${u.user.id}`).set(auth(boss.token)).send({ reason: 'Asked', confirmName: 'Ada' });
    expect(r.body.code).toBe('CONFIRM_MISMATCH');
    r = await api().delete(`/api/admin/users/${u.user.id}`).set(auth(boss.token)).send({ reason: 'Asked', confirmName: 'ada obi' });
    expect(r.body.code).toBe('HAS_BALANCE');
    r = await api().delete(`/api/admin/users/${u.user.id}`).set(auth(boss.token)).send({ reason: 'Customer asked by email', confirmName: 'Ada Obi', force: true });
    expect(r.status).toBe(200);

    const gone = await User.findById(u.user.id);
    expect(gone.fullName).toBe('Deleted user');
    expect(gone.email).not.toContain('ada@');
    expect(gone.isActive).toBe(false);
    expect(gone.deletedAt).toBeTruthy();
    expect(await Transaction.countDocuments({ user: u.user.id })).toBe(1);
    // Old session no longer works, the email can be used again, and the list hides it.
    expect((await api().get('/api/me').set(auth(u.token))).status).toBe(401);
    r = await api().get('/api/admin/users?q=Deleted').set(auth(boss.token));
    expect(r.body.data.items || r.body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: u.user.id })]));
    expect((await readyUser({ fullName: 'Ada New', email: 'ada@x.co', phone: '08030000043' })).user.email).toBe('ada@x.co');
  });
});
