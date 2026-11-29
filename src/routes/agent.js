// Agent programme for customers.
//   GET  /api/agent         status, this month's volume, levels and targets
//   POST /api/agent/apply   { businessName, address }
// An admin approves applications (Admin → Agents), unless autoApprove is on.
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { validate, z } = require('../middleware/validate');
const { asyncHandler, ok } = require('../utils/helpers');
const { badRequest, conflict } = require('../utils/errors');
const { User } = require('../models');
const { getSettings } = require('../services/settings');
const agents = require('../services/agents');
const { raiseAlert } = require('../services/alerts');
const { notify } = require('../services/notify');

const router = express.Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    const user = await User.findById(req.user._id).select('agent agentMonth country tier isApproved').lean();
    ok(res, agents.describe(user, settings));
  }),
);

router.post(
  '/apply',
  validate({
    body: z.object({
      businessName: z.string().trim().min(2, 'Enter your business or shop name').max(80),
      address: z.string().trim().min(5, 'Enter where you sell from').max(200),
    }),
  }),
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    const program = settings.agentProgram || {};
    if (program.enabled === false) throw badRequest('The agent programme is closed right now.', 'AGENTS_CLOSED');
    const user = await User.findById(req.user._id);
    const status = (user.agent && user.agent.status) || 'none';
    if (status === 'active') throw conflict('You are already an agent.', 'ALREADY_AGENT');
    if (status === 'pending') throw conflict('Your application is being reviewed.', 'AGENT_PENDING');
    if (user.isApproved === false) throw badRequest('Your account needs to be approved first.', 'NOT_APPROVED');
    const minTier = program.minTier || 1;
    if ((user.tier || 1) < minTier) {
      throw badRequest(`Upgrade your account to Tier ${minTier} to become an agent.`, 'TIER_TOO_LOW');
    }
    const auto = program.autoApprove === true;
    user.agent = {
      status: auto ? 'active' : 'pending',
      businessName: req.body.businessName,
      address: req.body.address,
      appliedAt: new Date(),
      since: auto ? new Date() : undefined,
    };
    await user.save();
    if (auto) {
      await notify(user._id, { title: 'Welcome, agent! 🎉', body: 'You now earn extra commission on every purchase and bonuses when you hit your monthly targets.', kind: 'commission' });
    } else {
      await raiseAlert({
        type: 'kyc',
        severity: 'info',
        title: 'New agent application',
        body: `${user.fullName} (${req.body.businessName}) wants to become an agent. Review it in Admin → Agents.`,
        user: user._id,
      });
    }
    ok(res, agents.describe(user.toObject(), settings));
  }),
);

module.exports = router;
