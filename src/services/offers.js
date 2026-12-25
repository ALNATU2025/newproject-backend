// Offers shown in the app: a thin offer strip at the top of a screen, small
// swipeable banners, and one pop-up on Home. Set per country in Admin →
// Offers. Pictures are stored separately and served by /api/offers/images.
const crypto = require('crypto');
const { Setting } = require('../models');

const SCREENS = ['home', 'airtime', 'data', 'cable', 'send', 'addMoney'];
const ROUTES = ['', '/airtime', '/data', '/cabletv', '/electricity', '/send-money', '/wallet', '/referral', '/international-airtime', '/education', '/insurance'];
const TONES = ['navy', 'green', 'purple', 'orange', 'blue'];
const ICONS = ['gift', 'bolt', 'tv', 'phone', 'wifi', 'send', 'wallet', 'star', 'percent', 'party'];

const EMPTY = { strips: {}, banners: [], popup: null };
const key = (country) => `offers:${country === 'SL' || country === 'sl' ? 'sl' : 'ng'}`;

async function getOffers(country) {
  const doc = await Setting.findOne({ key: key(country) }).lean();
  return { ...EMPTY, ...((doc && doc.value) || {}) };
}

async function saveOffers(country, value) {
  await Setting.updateOne({ key: key(country) }, { $set: { value } }, { upsert: true });
  return getOffers(country);
}

const live = (from, to, now) => (!from || new Date(from) <= now) && (!to || new Date(to) >= now);

/** What a customer sees right now (only switched-on items within their dates). */
async function forCustomer(country, now = new Date()) {
  const o = await getOffers(country);
  const strips = {};
  for (const s of SCREENS) {
    const t = o.strips && o.strips[s];
    if (t && t.text && t.active !== false) strips[s] = { text: t.text, route: t.route || '' };
  }
  const banners = (o.banners || []).filter((b) => b.active !== false && live(b.startsAt, b.endsAt, now));
  const p = o.popup;
  const popup = p && p.active && live(p.startsAt, p.endsAt, now) && (p.title || p.imageId) ? p : null;
  return { strips, banners, popup };
}

// ── Pictures ────────────────────────────────────────────────

const MAX_IMAGE = 1_400_000; // base64 characters (~1 MB)

/** Saves a JPEG/PNG/WebP data URI; returns its id. */
async function saveImage(dataUri) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUri || ''));
  if (!m) return null;
  const b64 = m[2].replace(/\s/g, '');
  if (b64.length > MAX_IMAGE) return null;
  const id = crypto.randomBytes(10).toString('hex');
  await Setting.create({ key: `offerimg:${id}`, value: { mime: m[1], b64 } });
  return id;
}

async function getImage(id) {
  if (!/^[a-f0-9]{20}$/.test(String(id))) return null;
  const doc = await Setting.findOne({ key: `offerimg:${id}` }).lean();
  return doc && doc.value ? { mime: doc.value.mime, data: Buffer.from(doc.value.b64, 'base64') } : null;
}

module.exports = { SCREENS, ROUTES, TONES, ICONS, getOffers, saveOffers, forCustomer, saveImage, getImage, MAX_IMAGE };
