// "Notify me" for countries Dalabapay doesn't serve yet.
const { api, auth, useDatabase, readyUser } = require('./helpers');

useDatabase('waitlist');

test('anyone can join the list once per country; admins see the counts', async () => {
  expect((await api().post('/api/waitlist').send({ country: 'GH', email: 'Ama@Example.com' })).status).toBe(201);
  expect((await api().post('/api/waitlist').send({ country: 'GH', email: 'ama@example.com' })).status).toBe(201); // same person
  expect((await api().post('/api/waitlist').send({ country: 'KE', email: 'ama@example.com' })).status).toBe(201);
  expect((await api().post('/api/waitlist').send({ country: 'GH', email: 'not-an-email' })).status).toBe(400);
  const admin = await readyUser({ role: 'admin' });
  const r = (await api().get('/api/admin/waitlist').set(auth(admin.token))).body.data;
  expect(r.total).toBe(2);
  expect(r.byCountry).toEqual({ GH: 1, KE: 1 });
  const user = await readyUser({});
  expect((await api().get('/api/admin/waitlist').set(auth(user.token))).status).toBe(403);
});
