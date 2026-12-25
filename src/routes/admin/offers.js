// Admin → Offers: offer strips, banners and the Home pop-up, per country.
const express = require('express');
const { requirePermission } = require('../../middleware/auth');
const { validate, z } = require('../../middleware/validate');
const { asyncHandler, ok } = require('../../utils/helpers');
const { badRequest } = require('../../utils/errors');
const { audit } = require('../../services/alerts');
const offers = require('../../services/offers');

const router = express.Router();

const country = z.enum(['NG', 'SL']).default('NG');
const text = (max) => z.string().trim().max(max).optional().default('');
const date = z.string().datetime({ offset: true }).nullable().optional().default(null);
const route = z.enum(offers.ROUTES).optional().default('');
const imageId = z.string().regex(/^[a-f0-9]{20}$/).nullable().optional().default(null);

const strip = z.object({ text: text(90), route, active: z.boolean().optional().default(true) });
const banner = z.object({
  id: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(60),
  subtitle: text(40),
  cta: text(20),
  route,
  tone: z.enum(offers.TONES).optional().default('navy'),
  icon: z.enum(offers.ICONS).optional().default('gift'),
  imageId,
  screens: z.array(z.enum(offers.SCREENS)).min(1).max(offers.SCREENS.length),
  active: z.boolean().optional().default(true),
  startsAt: date,
  endsAt: date,
});
const popup = z.object({
  id: z.string().trim().min(1).max(40),
  active: z.boolean(),
  title: text(60),
  message: text(200),
  icon: z.enum(offers.ICONS).optional().default('gift'),
  imageId,
  buttonLabel: text(24),
  route,
  startsAt: date,
  endsAt: date,
});

router.get(
  '/',
  requirePermission('settings:read'),
  validate({ query: z.object({ country }) }),
  asyncHandler(async (req, res) => {
    ok(res, { ...(await offers.getOffers(req.query.country)), screens: offers.SCREENS, routes: offers.ROUTES, tones: offers.TONES, icons: offers.ICONS });
  }),
);

router.put(
  '/',
  requirePermission('settings:write'),
  validate({
    body: z.object({
      country,
      strips: z.record(z.enum(offers.SCREENS), strip).optional().default({}),
      banners: z.array(banner).max(12).optional().default([]),
      popup: popup.nullable().optional().default(null),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { country: c, ...value } = req.body;
    const saved = await offers.saveOffers(c, value);
    await audit(req.user._id, 'offers.update', { details: { country: c, banners: value.banners.length, popup: Boolean(value.popup && value.popup.active) } });
    ok(res, saved);
  }),
);

router.post(
  '/images',
  requirePermission('settings:write'),
  validate({ body: z.object({ image: z.string().min(100).max(offers.MAX_IMAGE + 100, 'The picture is too large. Please choose one under 1 MB.') }) }),
  asyncHandler(async (req, res) => {
    const id = await offers.saveImage(req.body.image);
    if (!id) throw badRequest('Please choose a JPEG, PNG or WebP picture under 1 MB.', 'INVALID_IMAGE');
    ok(res, { id, url: `/api/offers/images/${id}` }, 201);
  }),
);

module.exports = router;
