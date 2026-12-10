// Branded Dalabapay email: logo, green → blue band, message, optional big
// code, "Get the app" button and a footer with every way to reach us.
// Plain tables and inline styles so it looks right in Gmail, Outlook and
// phone mail apps. The logo is served by this API at /email/logo.png.
const env = require('../config/env');

const BRAND = {
  website: 'https://dalabapay.com',
  websiteLabel: 'dalabapay.com',
  email: 'dalabapays@gmail.com',
  whatsapp: '09163207050',
  whatsappLink: 'https://wa.me/2349163207050',
  playStore: 'https://play.google.com/store/apps/details?id=com.dalabapay.official',
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function logoUrl() {
  const base = (env.publicUrl || '').replace(/\/+$/, '');
  return base ? `${base}/email/logo.png` : null;
}

/** Message text → paragraphs (blank lines) and line breaks. */
function paragraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#1f2a44;">${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/**
 * @param {object} o
 * @param {string} o.title       big heading
 * @param {string} [o.preheader] inbox preview line
 * @param {string} [o.greeting]  "Hi Alusine,"
 * @param {string} [o.text]      main message (plain text)
 * @param {string} [o.code]      6-digit code shown in a big box
 * @param {string} [o.codeNote]  line under the code
 * @param {string} [o.warning]   safety note in a tinted box
 * @param {{label:string,url:string}} [o.button]
 * @returns {string} html
 */
function brandedEmail({ title, preheader = '', greeting = '', text = '', code = '', codeNote = '', warning = '', button = null }) {
  const logo = logoUrl();
  const btn = button || { label: 'Open Dalabapay', url: BRAND.playStore };
  const codeBlock = code
    ? `<tr><td style="padding:4px 32px 8px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f0fbf6;border:1px solid #c9f0dd;border-radius:16px;">
          <tr><td align="center" style="padding:22px 12px 8px;font-size:13px;letter-spacing:2px;color:#067a53;font-weight:700;text-transform:uppercase;">Your code</td></tr>
          <tr><td align="center" style="padding:0 12px 6px;font-family:'Courier New',Courier,monospace;font-size:38px;line-height:1.2;letter-spacing:12px;font-weight:700;color:#0e2766;">${esc(code)}</td></tr>
          <tr><td align="center" style="padding:0 16px 20px;font-size:13px;color:#5a6b8c;">${esc(codeNote || 'This code expires in 10 minutes.')}</td></tr>
        </table>
      </td></tr>`
    : '';
  const warn = warning
    ? `<tr><td style="padding:8px 32px 4px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fff7e6;border-left:4px solid #f59e0b;border-radius:10px;">
          <tr><td style="padding:12px 14px;font-size:14px;line-height:1.5;color:#7a4b00;">🔒 ${esc(warning)}</td></tr>
        </table>
      </td></tr>`
    : '';
  const contact = (icon, label, url) =>
    `<tr><td style="padding:3px 0;font-size:14px;color:#c7d2fe;">${icon}&nbsp; <a href="${url}" style="color:#ffffff;text-decoration:none;font-weight:600;">${esc(label)}</a></td></tr>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#eef2f9;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef2f9;">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:22px;overflow:hidden;box-shadow:0 10px 30px rgba(14,39,102,0.10);">
    <tr><td align="center" style="padding:26px 24px 18px;background:#ffffff;">
      ${logo
        ? `<a href="${BRAND.website}" style="text-decoration:none;"><img src="${logo}" width="200" alt="Dalabapay" style="display:block;width:200px;max-width:70%;height:auto;border:0;"></a>`
        : `<a href="${BRAND.website}" style="text-decoration:none;font-size:28px;font-weight:800;color:#0e2766;">Dalaba<span style="color:#10b981;">pay</span></a>`}
    </td></tr>
    <tr><td style="height:6px;line-height:6px;font-size:0;background:#10b981;background-image:linear-gradient(90deg,#10b981,#2563eb);">&nbsp;</td></tr>
    <tr><td style="padding:28px 32px 6px;">
      <h1 style="margin:0 0 14px;font-size:24px;line-height:1.3;color:#0e2766;font-weight:800;">${esc(title)}</h1>
      ${greeting ? `<p style="margin:0 0 14px;font-size:16px;color:#1f2a44;">${esc(greeting)}</p>` : ''}
      ${paragraphs(text)}
    </td></tr>
    ${codeBlock}
    ${warn}
    <tr><td align="center" style="padding:22px 32px 8px;">
      <table role="presentation" cellspacing="0" cellpadding="0"><tr><td align="center" style="border-radius:14px;background:#10b981;background-image:linear-gradient(90deg,#10b981,#2563eb);">
        <a href="${btn.url}" style="display:inline-block;padding:14px 30px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:14px;">${esc(btn.label)} →</a>
      </td></tr></table>
    </td></tr>
    <tr><td style="padding:14px 32px 26px;font-size:15px;color:#1f2a44;">Thank you for choosing Dalabapay.<br><strong>The Dalabapay team</strong></td></tr>
    <tr><td style="background:#0e2766;padding:24px 32px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
        <tr><td style="padding:0 0 10px;font-size:15px;font-weight:800;color:#ffffff;">Need help? We're here for you</td></tr>
        ${contact('✉️', BRAND.email, `mailto:${BRAND.email}`)}
        ${contact('💬', `WhatsApp ${BRAND.whatsapp}`, BRAND.whatsappLink)}
        ${contact('🌐', BRAND.websiteLabel, BRAND.website)}
        ${contact('▶️', 'Get Dalabapay on Google Play', BRAND.playStore)}
        <tr><td style="padding:16px 0 0;font-size:12px;line-height:1.5;color:#93a3c8;">Dalabapay will never ask for your password or PIN. Smart Life · Fast Pay.<br>© ${new Date().getFullYear()} Dalabapay. Nigeria · Sierra Leone.</td></tr>
      </table>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** Plain-text footer for the text version of every email. */
const textFooter = `\n\n—\nThe Dalabapay team\nEmail: ${BRAND.email}\nWhatsApp: ${BRAND.whatsapp}\nWebsite: ${BRAND.websiteLabel}\nGoogle Play: ${BRAND.playStore}`;

module.exports = { brandedEmail, textFooter, BRAND, esc };
