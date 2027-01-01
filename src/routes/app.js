// What the app checks at start-up: the oldest version allowed and the
// newest one, plus where to update. Public (no sign-in needed).
const express = require('express');
const { asyncHandler, ok } = require('../utils/helpers');
const { appInfo } = require('../services/appVersion');

const router = express.Router();

router.get(
  '/version',
  asyncHandler(async (req, res) => {
    const a = await appInfo();
    ok(res, {
      minVersion: a.minVersion || null,
      latestVersion: a.latestVersion || null,
      androidUrl: a.androidUrl,
      iosUrl: a.iosUrl || null,
      message: a.message,
    });
  }),
);

module.exports = router;
