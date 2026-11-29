// VTpass airtime, data, electricity, education and insurance, against a
// fake VTpass that answers like the documented API.
const { createVtpass } = require('../src/providers/bill/vtpass');

function fake(handlers) {
  const calls = [];
  async function fetchImpl(url, opts) {
    const path = url.replace(/^https:\/\/sandbox\.vtpass\.com\/api\//, '');
    const body = opts.body ? JSON.parse(opts.body) : {};
    calls.push({ path, method: opts.method, body });
    const h = Object.entries(handlers).find(([k]) => path.startsWith(k));
    const out = h ? h[1](body, path) : { code: '016', response_description: 'UNKNOWN' };
    return { status: 200, text: async () => JSON.stringify(out) };
  }
  const vt = createVtpass({ apiKey: 'AK', publicKey: 'PK', secretKey: 'SK', environment: 'sandbox', fetchImpl });
  return { vt, calls };
}

const delivered = (amount, extra = {}) => ({
  code: '000',
  response_description: 'TRANSACTION SUCCESSFUL',
  amount,
  content: { transactions: { status: 'delivered', amount: String(amount), transactionId: 'VT1' } },
  ...extra,
});

describe('VTpass bills', () => {
  test('airtime goes to the network serviceID with the phone', async () => {
    const { vt, calls } = fake({ pay: (b) => delivered(b.amount) });
    expect((await vt.networks()).map((n) => n.id)).toEqual(['mtn', 'airtel', 'glo', '9mobile']);
    const r = await vt.purchase({ service: 'airtime', requestId: 'R1', recipient: '08011111111', amount: 50000, network: '9mobile' });
    expect(r.status).toBe('success');
    expect(calls[0].body).toEqual({ request_id: 'R1', serviceID: 'etisalat', amount: 500, phone: '08011111111' });
  });

  test('data plans come from service-variations and pay with the variation', async () => {
    const { vt, calls } = fake({
      'service-variations': () => ({ content: { variations: [
        { variation_code: 'mtn-10mb-100', name: 'N100 100MB - 24 hrs', variation_amount: '100.00' },
        { variation_code: 'mtn-zero', name: 'Bad', variation_amount: '0' },
      ] } }),
      pay: (b) => delivered(b.amount),
    });
    const plans = await vt.dataPlans('mtn');
    expect(plans).toEqual([{ code: 'mtn-10mb-100', name: 'N100 100MB - 24 hrs', amount: 10000, validity: '1 month' }]);
    expect(calls[0].path).toBe('service-variations?serviceID=mtn-data');
    await vt.purchase({ service: 'data', requestId: 'R2', recipient: '08011111111', amount: 10000, network: 'mtn', planCode: 'mtn-10mb-100' });
    expect(calls[1].body).toMatchObject({ serviceID: 'mtn-data', billersCode: '08011111111', variation_code: 'mtn-10mb-100', amount: 100 });
  });

  test('electricity verifies the meter and returns the token and units', async () => {
    const { vt, calls } = fake({
      'merchant-verify': (b) => (b.billersCode === '1111111111111'
        ? { code: '000', content: { Customer_Name: 'TESTMETER1', Address: 'ABULE - EGBA', Meter_Number: '1111111111111' } }
        : { code: '000', content: { error: 'Invalid meter number' } }),
      pay: (b) => delivered(b.amount, { purchased_code: 'Token : 4215 7711 2938 0021 9844', units: '79.9 kWh' }),
    });
    const c = await vt.verifyMeter('ikeja-electric', '1111111111111', 'prepaid');
    expect(c).toMatchObject({ customerName: 'TESTMETER1', address: 'ABULE - EGBA' });
    expect(calls[0].body).toEqual({ billersCode: '1111111111111', serviceID: 'ikeja-electric', type: 'prepaid' });
    await expect(vt.verifyMeter('ikeja-electric', '22')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const r = await vt.purchase({ service: 'electricity', requestId: 'R3', recipient: '1111111111111', amount: 200000, provider: 'ikeja-electric', meterType: 'prepaid', phone: '08011111111' });
    expect(r.data.token).toBe('4215 7711 2938 0021 9844');
    expect(r.data.units).toBe('79.9 kWh');
    expect(calls.at(-1).body).toMatchObject({ serviceID: 'ikeja-electric', variation_code: 'prepaid', amount: 2000 });
    await expect(vt.verifyMeter('nepa', '1')).rejects.toMatchObject({ code: 'INVALID_PROVIDER' });
  });

  test('education: JAMB profile check and WAEC PINs', async () => {
    const { vt, calls } = fake({
      'service-variations': (b, path) => ({ content: { variations: path.includes('jamb')
        ? [{ variation_code: 'utme-no-mock', name: 'UTME', variation_amount: '6200' }]
        : [{ variation_code: 'waecdirect', name: 'WAEC Result Checker PIN', variation_amount: '3900' }] } }),
      'merchant-verify': () => ({ code: '000', content: { Customer_Name: 'ADA OKAFOR' } }),
      pay: (b) => delivered(b.amount, { cards: [{ Serial: 'WRN1', Pin: '1234' }, { Serial: 'WRN2', Pin: '5678' }] }),
    });
    const products = await vt.educationProducts();
    expect(products.map((p) => p.id)).toEqual(['waec', 'waec-registration', 'jamb']);
    expect(await vt.verifyEducationProfile('jamb', '0123456789', 'utme-no-mock')).toEqual({ customerName: 'ADA OKAFOR' });
    const r = await vt.purchase({ service: 'education', requestId: 'R4', amount: 780000, serviceId: 'waec', variationCode: 'waecdirect', quantity: 2, phone: '0801' });
    expect(r.data.pins).toEqual([{ pin: '1234', serial: 'WRN1' }, { pin: '5678', serial: 'WRN2' }]);
    expect(calls.at(-1).body).toMatchObject({ serviceID: 'waec', quantity: 2, amount: 7800 });
    expect(calls.at(-1).body.billersCode).toBeUndefined();
  });

  test('insurance options and purchase', async () => {
    const { vt, calls } = fake({
      'service-variations': () => ({ content: { variations: [{ variation_code: '1', name: 'Private', variation_amount: '3000' }] } }),
      'universal-insurance/options/brand': () => ({ content: [{ VehicleMakeCode: '22', VehicleMakeName: 'Toyota' }] }),
      'universal-insurance/options/model/22': () => ({ content: [{ VehicleModelCode: '7', VehicleModelName: 'Camry' }] }),
      'universal-insurance/options/color': () => ({ content: [{ ColourCode: '1', ColourName: 'Black' }] }),
      'universal-insurance/options/engine-capacity': () => ({ content: [{ CapacityCode: '2', CapacityName: '1.6 – 2.0L' }] }),
      'universal-insurance/options/state': () => ({ content: [{ StateCode: '25', StateName: 'Lagos' }] }),
      'universal-insurance/options/lga/25': () => ({ content: [{ LGACode: '501', LGAName: 'Ikeja' }] }),
      pay: (b) => delivered(b.amount, { certUrl: 'https://x/cert.pdf' }),
    });
    const o = await vt.insuranceOptions();
    expect(o.types[0]).toMatchObject({ code: '1', name: 'Private', amount: 300000 });
    expect(o.makes).toEqual([{ id: '22', name: 'Toyota' }]);
    expect(o.colors).toEqual(['Black']);
    expect(await vt.insuranceModels('22')).toEqual([{ id: '7', name: 'Camry' }]);
    expect(await vt.insuranceLgas('Lagos')).toEqual(['Ikeja']);
    const r = await vt.purchase({
      service: 'insurance', requestId: 'R5', amount: 300000, typeCode: '1', plateNumber: 'ABC123XY', make: '22', model: '7',
      color: 'Black', engineCapacity: '1.6 – 2.0L', state: 'Lagos', lga: 'Ikeja', insuredName: 'Ada Okafor', email: 'a@b.co', phone: '0801', yearOfMake: '2015',
    });
    expect(r.status).toBe('success');
    expect(r.data.certificateUrl).toBe('https://x/cert.pdf');
    expect(calls.at(-1).body).toMatchObject({ serviceID: 'ui-insure', Plate_Number: 'ABC123XY', Vehicle_Color: '1', State: '25', Lga: '501', Engine_Capacity: '2', amount: 3000 });
  });
});
