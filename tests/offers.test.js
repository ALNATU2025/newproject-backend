// Admin → Offers: strips, banners and the Home pop-up, shown to customers
// of the right country, within their dates.
const { api, auth, useDatabase, readyUser } = require('./helpers');

useDatabase('offers');


describe('offers', () => {
  let admin;
  beforeAll(async () => {
    admin = await readyUser({ role: 'admin' });
  });

  test('admin sets offers; Nigerian customers see the live ones; Sierra Leone sees none', async () => {
    const a = auth(admin.token);
    const big = await api().post('/api/admin/offers/images').set(a).send({ image: `data:image/png;base64,${Buffer.alloc(300, 7).toString('base64')}` });
    expect(big.status).toBe(201);
    const { id, url } = big.body.data;
    const pic = await api().get(url);
    expect(pic.status).toBe(200);
    expect(pic.headers['content-type']).toMatch(/image\/png/);
    expect(pic.headers['cache-control']).toMatch(/public/);

    const past = new Date(Date.now() - 86400000).toISOString();
    const r = await api().put('/api/admin/offers').set(a).send({
      country: 'NG',
      strips: { airtime: { text: 'Top up 2 numbers today — get ₦20 bonus', route: '/airtime' }, data: { text: 'Hidden', active: false } },
      banners: [
        { id: 'b1', title: 'Weekend data deals', subtitle: 'OFFER', cta: 'Buy data', route: '/data', tone: 'green', icon: 'wifi', screens: ['airtime', 'home'] },
        { id: 'b2', title: 'Old offer', screens: ['data'], endsAt: past },
      ],
      popup: { id: 'p1', active: true, title: 'No service fee on Cable TV', message: 'Renew before 31 Dec', buttonLabel: 'Renew now', route: '/cabletv', imageId: id },
    });
    expect(r.status).toBe(200);

    const ng = await readyUser({ country: 'NG' });
    const o = (await api().get('/api/offers').set(auth(ng.token))).body.data;
    expect(o.strips.airtime.text).toMatch(/₦20 bonus/);
    expect(o.strips.data).toBeUndefined();
    expect(o.banners.map((b) => b.id)).toEqual(['b1']);
    expect(o.popup).toEqual(expect.objectContaining({ id: 'p1', title: 'No service fee on Cable TV', imageId: id, route: '/cabletv' }));

    const sl = await readyUser({ country: 'SL' });
    const s = (await api().get('/api/offers').set(auth(sl.token))).body.data;
    expect(s).toEqual({ strips: {}, banners: [], popup: null });

    const bad = await api().put('/api/admin/offers').set(a).send({ country: 'NG', banners: [{ id: 'x', title: 'Bad', screens: ['nowhere'] }] });
    expect(bad.status).toBe(400);
    const customer = await api().put('/api/admin/offers').set(auth(ng.token)).send({ country: 'NG' });
    expect(customer.status).toBe(403);
  });
});
