// Branded emails: code emails and broadcasts carry the logo, contacts and links.
const { api } = require('./helpers');
const { codeEmail } = require('../src/services/mail');
const { brandedEmail } = require('../src/email/template');

describe('branded emails', () => {
  test('code email has the code, safety note and every contact', () => {
    const e = codeEmail('482913', 'reset_pin');
    expect(e.subject).toBe('Your Dalabapay code: 482913');
    expect(e.html).toContain('482913');
    expect(e.html).toContain('Reset your PIN');
    for (const s of ['dalabapays@gmail.com', 'wa.me/2349163207050', '09163207050', 'https://dalabapay.com', 'play.google.com/store/apps/details?id=com.dalabapay.official']) {
      expect(e.html).toContain(s);
    }
    expect(e.text).toContain('WhatsApp: 09163207050');
  });

  test('messages are escaped', () => {
    const html = brandedEmail({ title: 'Hi <b>', text: 'a & b <script>' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('a &amp; b &lt;script&gt;');
  });

  test('logo is served for mail apps', async () => {
    const r = await api().get('/email/logo.png');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/image\/png/);
  });
});
