// Admin: who asked to be told when Dalabapay launches in their country.
const express = require('express');
const { Setting } = require('../../models');
const { requirePermission } = require('../../middleware/auth');
const { asyncHandler, ok } = require('../../utils/helpers');

const router = express.Router();

router.get(
  '/',
  requirePermission('users:read'),
  asyncHandler(async (req, res) => {
    const rows = await Setting.find({ key: /^waitlist:/ }).select('value').lean();
    const byCountry = {};
    const items = rows.map((r) => r.value).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    for (const it of items) byCountry[it.country] = (byCountry[it.country] || 0) + 1;
    ok(res, { total: items.length, byCountry, items: items.slice(0, 500) });
  }),
);

module.exports = router;
