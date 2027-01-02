// Forced updates: minimum app version and turning away apps that are too
// old to send their version.
const { api, auth, useDatabase, readyUser } = require('./helpers');
const { cmp } = require('../src/services/appVersion');

useDatabase('app_version');

describe('forced updates', () => {
  test('version compare', () => {
    expect(cmp('1.5.1', '1.5.0')).toBe(1);
    expect(cmp('1.5.0', '1.5.1')).toBe(-1);
    expect(cmp('1.10.0', '1.9.9')).toBe(1);
    expect(cmp('2.0.0', '2.0.0')).toBe(0);
  });

  test('admin sets a minimum; old apps are asked to update, browsers never', async () => {
    const admin = await readyUser({ role: 'admin' });
    const user = await readyUser({});
    const a = auth(admin.token);

    // Nothing set: everyone gets through.
    expect((await api().get('/api/me').set(auth(user.token))).status).toBe(200);
    expect((await api().get('/api/app/version')).body.data.minVersion).toBeNull();

    const r = await api().patch('/api/admin/settings').set(a).set('X-App-Version', '9.9.9').send({ app: { minVersion: '1.5.1', latestVersion: '1.5.1', blockOldApps: true } });
    expect(r.status).toBe(200);
    expect(r.body.data.app).toEqual(expect.objectContaining({ minVersion: '1.5.1', blockOldApps: true }));

    const info = (await api().get('/api/app/version')).body.data;
    expect(info).toEqual(expect.objectContaining({ minVersion: '1.5.1', androidUrl: expect.stringContaining('com.dalabapay.official') }));

    const old = await api().get('/api/me').set(auth(user.token)).set('X-App-Version', '1.5.0');
    expect(old.status).toBe(426);
    expect(old.body.code).toBe('UPDATE_REQUIRED');
    expect(old.body.message).toMatch(/update/i);

    // 1.5.0 and earlier send no version: blocked while blockOldApps is on.
    expect((await api().get('/api/me').set(auth(user.token)).set('User-Agent', 'Dart/3.9 (dart:io)')).status).toBe(426);
    // The website (a browser) is never blocked.
    expect((await api().get('/api/me').set(auth(user.token)).set('Origin', 'https://dalabapay.com')).status).toBe(200);
    // Up-to-date app passes.
    expect((await api().get('/api/me').set(auth(user.token)).set('X-App-Version', '1.5.1')).status).toBe(200);

    // PUT works the same as PATCH (older app builds save with PUT).
    const put = await api().put('/api/admin/settings').set(a).set('X-App-Version', '9.9.9').send({ app: { message: 'Please update now.' } });
    expect(put.status).toBe(200);
    expect(put.body.data.app.message).toBe('Please update now.');

    // Turning blockOldApps off lets version-less apps back in.
    await api().patch('/api/admin/settings').set(a).set('X-App-Version', '9.9.9').send({ app: { blockOldApps: false, minVersion: '' } });
    expect((await api().get('/api/me').set(auth(user.token))).status).toBe(200);
  });
});
