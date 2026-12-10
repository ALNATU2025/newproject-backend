// Scheduled notifications (Admin → Notifications → Scheduled).
//   GET    /api/admin/schedules
//   POST   /api/admin/schedules              { title, message, type, audience, email, time, timezone, repeat, days?, date?, active? }
//   PATCH  /api/admin/schedules/:id          (same fields, all optional)
//   DELETE /api/admin/schedules/:id
//   POST   /api/admin/schedules/:id/send-now
const express = require('express');
const { ScheduledBroadcast } = require('../../models');
const { requirePermission } = require('../../middleware/auth');
const { validate, z, fields } = require('../../middleware/validate');
const { asyncHandler, ok } = require('../../utils/helpers');
const { badRequest, notFound } = require('../../utils/errors');
const { audit } = require('../../services/alerts');
const { sendBroadcast, KIND_FOR_TYPE } = require('../../services/broadcast');
const { nextRun } = require('../../services/scheduledBroadcasts');

const router = express.Router();
router.use(requirePermission('notifications:send'));

const ZONES = ['Africa/Lagos', 'Africa/Freetown'];
const shape = {
  title: z.string().trim().min(2, 'Please enter a title').max(60),
  message: z.string().trim().min(2, 'Please enter a message').max(240),
  type: z.enum(Object.keys(KIND_FOR_TYPE)),
  audience: z.enum(['all', 'ng', 'sl', 'agents']),
  email: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:MM'),
  timezone: z.enum(ZONES),
  repeat: z.enum(['daily', 'weekdays', 'days', 'once']),
  days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  active: z.boolean(),
};

function check(b) {
  if (b.repeat === 'days' && !(b.days && b.days.length)) throw badRequest('Pick at least one day.', 'NO_DAYS');
  if (b.repeat === 'once' && !b.date) throw badRequest('Pick the date to send it.', 'NO_DATE');
}

const view = (s) => ({
  id: String(s._id),
  title: s.title,
  message: s.message,
  type: s.type,
  audience: s.audience,
  email: Boolean(s.email),
  time: s.time,
  timezone: s.timezone,
  repeat: s.repeat,
  days: s.days || [],
  date: s.date || null,
  active: Boolean(s.active),
  lastSentAt: s.lastSentAt || null,
  lastRecipients: s.lastRecipients || 0,
  sentCount: s.sentCount || 0,
  nextRunAt: nextRun(s.toObject ? s.toObject() : s),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const list = await ScheduledBroadcast.find({}).sort({ active: -1, time: 1 }).lean();
    ok(res, { items: list.map(view) });
  }),
);

router.post(
  '/',
  validate({
    body: z.object({
      ...shape,
      type: shape.type.default('announcement'),
      audience: shape.audience.default('all'),
      email: shape.email.default(false),
      timezone: shape.timezone.default('Africa/Lagos'),
      repeat: shape.repeat.default('daily'),
      active: shape.active.default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    check(req.body);
    const s = await ScheduledBroadcast.create({ ...req.body, createdBy: req.user._id });
    await audit(req.user._id, 'notification.schedule.create', { details: { title: s.title, time: s.time, repeat: s.repeat, audience: s.audience } });
    ok(res, view(s), 201);
  }),
);

const idParam = validate({ params: z.object({ id: fields.objectId }) });

router.patch(
  '/:id',
  idParam,
  validate({ body: z.object(Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()]))) }),
  asyncHandler(async (req, res) => {
    const s = await ScheduledBroadcast.findById(req.params.id);
    if (!s) throw notFound('Scheduled notification not found.');
    const next = { ...s.toObject(), ...req.body };
    check(next);
    // Changing the time or turning it back on lets it go out again today.
    if (req.body.time || req.body.date || req.body.repeat || (req.body.active === true && !s.active)) s.lastRunKey = null;
    Object.assign(s, req.body);
    await s.save();
    await audit(req.user._id, 'notification.schedule.update', { details: { id: String(s._id), ...req.body } });
    ok(res, view(s));
  }),
);

router.delete(
  '/:id',
  idParam,
  asyncHandler(async (req, res) => {
    const s = await ScheduledBroadcast.findByIdAndDelete(req.params.id);
    if (!s) throw notFound('Scheduled notification not found.');
    await audit(req.user._id, 'notification.schedule.delete', { details: { title: s.title } });
    ok(res, { deleted: true });
  }),
);

router.post(
  '/:id/send-now',
  idParam,
  asyncHandler(async (req, res) => {
    const s = await ScheduledBroadcast.findById(req.params.id);
    if (!s) throw notFound('Scheduled notification not found.');
    const r = await sendBroadcast({ sender: req.user._id, title: s.title, message: s.message, type: s.type, audience: s.audience, email: s.email, scheduled: s._id });
    await audit(req.user._id, 'notification.schedule.send_now', { details: { title: s.title, recipients: r.sent } });
    ok(res, r);
  }),
);

module.exports = router;
