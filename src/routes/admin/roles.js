// Admin Control: who has which admin role, and — for any staff member — the
// exact permissions, hand-picked by a Super Admin (Super Admin only).
//   GET   /api/admin/roles
//   POST  /api/admin/roles                      { userId | email, role }
//   PATCH /api/admin/roles/:id/permissions      { permissions: [...] | null }   null = back to the role's
const express = require('express');
const { User } = require('../../models');
const { requirePermission } = require('../../middleware/auth');
const { validate, z, fields } = require('../../middleware/validate');
const { asyncHandler, ok } = require('../../utils/helpers');
const { badRequest, notFound } = require('../../utils/errors');
const { audit } = require('../../services/alerts');
const { notify } = require('../../services/notify');
const { PERMISSIONS, LABELS, SUPER_ONLY, permissionsFor } = require('../../permissions');
const serialize = require('../../serializers');

const router = express.Router();
router.use(requirePermission('roles:manage'));

const ADMIN_ROLES = ['support', 'finance', 'admin', 'super'];
const LABEL = { user: 'User', support: 'Support Agent', finance: 'Finance Officer', admin: 'Administrator', super: 'Super Admin' };

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [admins, regular] = await Promise.all([
      User.find({ role: { $in: ADMIN_ROLES } }).sort({ role: 1, fullName: 1 }),
      User.countDocuments({ role: 'user' }),
    ]);
    ok(res, {
      admins: admins.map((u) => serialize.user(u, { admin: true })),
      regularUsers: regular,
      roles: ADMIN_ROLES.map((r) => ({
        id: r,
        label: LABEL[r],
        permissions: Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].includes(r)),
      })),
      // Every permission, for the picker. superOnly ones can't be hand-picked.
      permissions: Object.keys(PERMISSIONS).map((p) => ({ id: p, label: LABELS[p] || p, superOnly: SUPER_ONLY.includes(p) })),
    });
  }),
);

async function setRole(actor, target, role) {
  if (String(target._id) === String(actor._id)) {
    throw badRequest('You can\'t change your own role.', 'SELF_ACTION');
  }
  if (target.role === 'super' && role !== 'super') {
    const supers = await User.countDocuments({ role: 'super', isActive: true });
    if (supers <= 1) throw badRequest('There must be at least one Super Admin.', 'LAST_SUPER_ADMIN');
  }
  const from = target.role;
  target.role = role;
  // A new role starts from that role's permissions.
  target.customPermissions = undefined;
  await target.save();
  await audit(actor._id, 'role.change', { targetUser: target._id, details: { from, to: role } });
  await notify(target._id, {
    title: 'Your access changed',
    body: role === 'user' ? 'Your admin access has been removed.' : `You are now a ${LABEL[role]}.`,
    kind: 'security',
  });
  return target;
}

/** Give a role by user id or email. */
router.post(
  '/',
  validate({
    body: z
      .object({
        userId: fields.objectId.optional(),
        email: fields.email.optional(),
        role: z.enum(['user', ...ADMIN_ROLES]),
      })
      .refine((v) => v.userId || v.email, { message: 'Enter a user email' }),
  }),
  asyncHandler(async (req, res) => {
    const target = await User.findOne(req.body.userId ? { _id: req.body.userId } : { email: req.body.email });
    if (!target) throw notFound('User with this email not found.', 'USER_NOT_FOUND');
    if (target.role === req.body.role) {
      throw badRequest(`This user is already ${LABEL[req.body.role]}.`, 'NO_CHANGE');
    }
    await setRole(req.user, target, req.body.role);
    ok(res, serialize.user(target, { admin: true }));
  }),
);

router.patch(
  '/:id/permissions',
  validate({
    params: z.object({ id: fields.objectId }),
    body: z.object({ permissions: z.array(z.string()).max(100).nullable() }),
  }),
  asyncHandler(async (req, res) => {
    const target = await User.findById(req.params.id);
    if (!target) throw notFound('User not found.', 'USER_NOT_FOUND');
    if (String(target._id) === String(req.user._id)) throw badRequest('You can\'t change your own permissions.', 'SELF_ACTION');
    if (target.role === 'user') throw badRequest('Give this user an admin role first.', 'NOT_STAFF');
    if (target.role === 'super') throw badRequest('Super Admins always have every permission.', 'SUPER_ADMIN');
    const before = permissionsFor(target);
    const list = req.body.permissions;
    if (list === null) {
      target.customPermissions = undefined;
    } else {
      const unknown = list.filter((p) => !PERMISSIONS[p]);
      if (unknown.length) throw badRequest(`Unknown permission: ${unknown.join(', ')}`, 'BAD_PERMISSION');
      const superOnly = list.filter((p) => SUPER_ONLY.includes(p));
      if (superOnly.length) throw badRequest(`Only Super Admins can have: ${superOnly.map((p) => LABELS[p] || p).join(', ')}`, 'SUPER_ONLY');
      target.customPermissions = [...new Set(list)];
    }
    target.markModified('customPermissions');
    await target.save();
    const after = permissionsFor(target);
    await audit(req.user._id, 'role.permissions', {
      targetUser: target._id,
      details: { added: after.filter((p) => !before.includes(p)), removed: before.filter((p) => !after.includes(p)), custom: list !== null },
    });
    await notify(target._id, { title: 'Your access changed', body: 'A Super Admin updated what you can do in the admin console.', kind: 'security' });
    ok(res, serialize.user(target, { admin: true }));
  }),
);

module.exports = router;
