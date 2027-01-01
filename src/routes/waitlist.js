// "Notify me" from sign-up when someone picks a country Dalabapay doesn't
// serve yet. Public; one entry per email and country.
const express = require('express');
const { Setting } = require('../models');
const { validate, z } = require('../middleware/validate');
const { asyncHandler, ok } = require('../utils/helpers');

const router = express.Router();

router.post(
  '/',
  validate({
    body: z.object({
      country: z.string().trim().regex(/^[A-Z]{2}$/, 'Choose a country'),
      email: z.string().trim().toLowerCase().email('Enter a valid email').max(160),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { country, email } = req.body;
    await Setting.updateOne(
      { key: `waitlist:${country}:${email}` },
      { $setOnInsert: { value: { country, email, at: new Date().toISOString() } } },
      { upsert: true },
    );
    ok(res, { saved: true }, 201);
  }),
);

module.exports = router;
