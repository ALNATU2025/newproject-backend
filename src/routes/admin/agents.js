// Agent programme admin.
//   GET   /api/admin/agents?status=pending|active|rejected&q=
//   POST  /api/admin/agents/:id/approve
//   POST  /api/admin/agents/:id/reject   { reason }
//   POST  /api/admin/agents/:id/revoke   { reason }   (back to normal user)
//   GET   /api/admin/agents/program
//   PATCH /api/admin/agents/program      { enabled, minTier, autoApprove, ngLevels, slLevels }
// Level amounts are in Naira / Leones here (stored in minor units).
const express = require('express');
const { User } = require('../../models');
const { requirePermission } = require('../../middleware/auth');
const { validate, z, fields } = require('../../middleware/validate');
const { asyncHandler, ok } = require('../../utils/helpers');
const { badRequest, notFound } = require('../../utils/errors');
const { audit } = require('../../services/alerts');
const { notify } = require('../../services/notify');
const { getSettings, updateSettings } = require('../../services/settings');
const agents = require('../../services/agents');
const serialize = require('../../serializers');

const router = express.Router();
const idParam = validate({ params: z.object({ id: fields.objectId }) });

const toMajorLevels = (list) => (list || []).map((l) => ({
  name: l.name,
  monthlyVolume: (l.monthlyVolume || 0) / 100,
  extraPercent: l.extraPercent || 0,
  bonus: (l.bonus || 0) / 100,
}));

function program(settings) {
  const p = settings.agentProgram || {};
  return {
    enabled: p.enabled !== false,
    minTier: p.minTier || 1,
    autoApprove: p.autoApprove === true,
    ngLevels: toMajorLevels(p.ngLevels),
    slLevels: toMajorLevels(p.slLevels),
  };
}

router.get(
  '/program',
  requirePermission('settings:read'),
  asyncHandler(async (req, res) => ok(res, program(await getSettings()))),
);

const level = z.object({
  name: z.string().trim().min(1).max(30),
  monthlyVolume: z.number().min(0).max(1e11),
  extraPercent: z.number().min(0).max(10),
  bonus: z.number().min(0).max(1e9),
});
const levels = z.array(level).min(1).max(10).refine((l) => l.some((x) => x.monthlyVolume === 0), 'One level must start at 0 volume');

router.patch(
  '/program',
  requirePermission('settings:write'),
  validate({
    body: z.object({
      enabled: z.boolean().optional(),
      minTier: z.number().int().min(1).max(4).optional(),
      autoApprove: z.boolean().optional(),
      ngLevels: levels.optional(),
      slLevels: levels.optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const b = req.body;
    const minor = (list) => list
      .map((l) => ({ ...l, monthlyVolume: Math.round(l.monthlyVolume * 100), bonus: Math.round(l.bonus * 100) }))
      .sort((x, y) => x.monthlyVolume - y.monthlyVolume);
    const patch = {};
    for (const k of ['enabled', 'minTier', 'autoApprove']) if (b[k] !== undefined) patch[k] = b[k];
    if (b.ngLevels) patch.ngLevels = minor(b.ngLevels);
    if (b.slLevels) patch.slLevels = minor(b.slLevels);
    const s = await updateSettings({ agentProgram: patch });
    await audit(req.user._id, 'agents.program', { details: req.body });
    ok(res, program(s));
  }),
);

router.get(
  '/',
  requirePermission('users:read'),
  validate({ query: z.object({ status: z.enum(['pending', 'active', 'rejected']).optional(), q: z.string().max(80).optional() }) }),
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    const filter = { 'agent.status': req.query.status || 'pending' };
    if (req.query.q) {
      const rx = new RegExp(req.query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ fullName: rx }, { email: rx }, { phone: rx }, { 'agent.businessName': rx }];
    }
    const [list, counts] = await Promise.all([
      User.find(filter).sort({ 'agent.appliedAt': -1 }).limit(200)
        .select('fullName email phone country tier isApproved agent agentMonth createdAt').lean(),
      User.aggregate([{ $match: { 'agent.status': { $in: ['pending', 'active', 'rejected'] } } }, { $group: { _id: '$agent.status', n: { $sum: 1 } } }]),
    ]);
    ok(res, {
      counts: Object.fromEntries(['pending', 'active', 'rejected'].map((k) => [k, (counts.find((c) => c._id === k) || {}).n || 0])),
      items: list.map((u) => {
        const d = agents.describe(u, settings);
        return {
          user: { ...serialize.userBrief(u), tier: u.tier || 1 },
          businessName: u.agent.businessName || null,
          address: u.agent.address || null,
          status: u.agent.status,
          appliedAt: u.agent.appliedAt || null,
          since: u.agent.since || null,
          rejectionReason: u.agent.rejectionReason || null,
          currency: d.currency,
          volume: d.volume,
          earned: d.earned,
          level: d.level == null ? null : d.levels[d.level].name,
        };
      }),
    });
  }),
);

async function setStatus(req, status, { reason, title, body }) {
  const u = await User.findById(req.params.id);
  if (!u) throw notFound('User not found.');
  if (status === 'active' && (!u.agent || !u.agent.status || u.agent.status === 'none')) {
    u.agent = { status: 'none', appliedAt: new Date() };
  }
  u.agent.status = status;
  u.agent.reviewedBy = req.user._id;
  if (status === 'active') {
    u.agent.since = new Date();
    u.agent.rejectionReason = undefined;
  }
  if (reason !== undefined) u.agent.rejectionReason = reason;
  u.markModified('agent');
  await u.save();
  await audit(req.user._id, `agents.${status}`, { targetUser: u._id, details: { reason } });
  await notify(u._id, { title, body, kind: 'commission' });
  return u;
}

router.post(
  '/:id/approve',
  requirePermission('users:approve'),
  idParam,
  asyncHandler(async (req, res) => {
    await setStatus(req, 'active', {
      title: 'Welcome, agent! 🎉',
      body: 'You are now a Dalabapay agent. You earn extra commission on every purchase and bonuses when you hit your monthly targets.',
    });
    ok(res, { status: 'active' });
  }),
);

router.post(
  '/:id/reject',
  requirePermission('users:approve'),
  idParam,
  validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    await setStatus(req, 'rejected', {
      reason: req.body.reason,
      title: 'Agent application',
      body: `Your agent application wasn't approved: ${req.body.reason}`,
    });
    ok(res, { status: 'rejected' });
  }),
);

router.post(
  '/:id/revoke',
  requirePermission('users:approve'),
  idParam,
  validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    const u = await User.findById(req.params.id).select('agent');
    if (!u || !u.agent || u.agent.status !== 'active') throw badRequest('This user is not an agent.');
    await setStatus(req, 'none', {
      reason: req.body.reason,
      title: 'Agent status removed',
      body: `You are no longer an agent: ${req.body.reason}`,
    });
    ok(res, { status: 'none' });
  }),
);

module.exports = router;
