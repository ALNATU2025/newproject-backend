// Offers for the signed-in customer (strips, banners, pop-up) and the
// offer pictures (public, so the app can show them as plain images).
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, ok } = require('../utils/helpers');
const { notFound } = require('../utils/errors');
const offers = require('../services/offers');

const router = express.Router();

router.get(
  '/images/:id',
  asyncHandler(async (req, res) => {
    const img = await offers.getImage(req.params.id);
    if (!img) throw notFound('Picture not found');
    res.set('Cache-Control', 'public, max-age=604800, immutable');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.type(img.mime).send(img.data);
  }),
);

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    ok(res, await offers.forCustomer(req.user.country));
  }),
);

module.exports = router;
