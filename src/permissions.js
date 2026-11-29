// Role-based access for the admin console.
//   support  – view users/transactions, handle disputes
//   finance  – + fund wallets, refunds, verify payments, revenue
//   admin    – + edit users, change statuses, notifications, settings, limits
//   super    – everything, including roles and self-funding

const PERMISSIONS = {
  'dashboard:read': ['support', 'finance', 'admin', 'super'],
  'users:read': ['support', 'finance', 'admin', 'super'],
  'users:write': ['admin', 'super'],
  'users:approve': ['admin', 'super'],
  'users:pin': ['support', 'admin', 'super'],
  'transactions:read': ['support', 'finance', 'admin', 'super'],
  'transactions:status': ['admin', 'super'],
  'transactions:export': ['finance', 'admin', 'super'],
  'disputes:manage': ['support', 'finance', 'admin', 'super'],
  'refunds:process': ['finance', 'admin', 'super'],
  'wallet:fund': ['finance', 'admin', 'super'],
  'wallet:self-fund': ['super'],
  'payments:verify': ['finance', 'admin', 'super'],
  'notifications:send': ['admin', 'super'],
  'alerts:read': ['support', 'finance', 'admin', 'super'],
  'roles:manage': ['super'],
  'settings:read': ['support', 'finance', 'admin', 'super'],
  'settings:write': ['admin', 'super'],
  'commission:read': ['finance', 'admin', 'super'],
  'commission:write': ['admin', 'super'],
  'limits:read': ['support', 'finance', 'admin', 'super'],
  'limits:write': ['admin', 'super'],
  'provider:manage': ['admin', 'super'],
  'users:delete': ['super'],
};

/** Plain-English names for the permission picker in Admin Control. */
const LABELS = {
  'dashboard:read': 'See the admin dashboard',
  'users:read': 'View users',
  'users:write': 'Edit users (details, balance, status)',
  'users:approve': 'Approve accounts, upgrades and agents',
  'users:pin': 'Reset users\' PINs',
  'users:delete': 'Delete user accounts',
  'transactions:read': 'View transactions',
  'transactions:status': 'Change transaction status',
  'transactions:export': 'Export transactions',
  'disputes:manage': 'Handle disputes',
  'refunds:process': 'Process refunds',
  'wallet:fund': 'Fund user wallets',
  'wallet:self-fund': 'Fund own wallet',
  'payments:verify': 'Verify payments',
  'notifications:send': 'Send notifications',
  'alerts:read': 'See alerts',
  'roles:manage': 'Manage roles & permissions',
  'settings:read': 'View settings',
  'settings:write': 'Change settings',
  'commission:read': 'View commissions & revenue',
  'commission:write': 'Change commissions',
  'limits:read': 'View limits',
  'limits:write': 'Change limits',
  'provider:manage': 'Manage providers (VTpass, Kuda, Cashwyre…)',
};

/** Only a Super Admin can ever have these; they can't be hand-picked. */
const SUPER_ONLY = ['roles:manage', 'wallet:self-fund'];

function roleCan(role, permission) {
  const roles = PERMISSIONS[permission];
  return Boolean(roles && roles.includes(role));
}

/**
 * [who] is a user (or a role name). A Super Admin can hand-pick a staff
 * member's permissions (user.customPermissions); otherwise the role's apply.
 * Super Admins always have everything.
 */
function can(who, permission) {
  if (!who) return false;
  if (typeof who === 'string') return roleCan(who, permission);
  if (!who.role || who.role === 'user') return false;
  if (who.role === 'super') return roleCan('super', permission);
  if (Array.isArray(who.customPermissions)) {
    return !SUPER_ONLY.includes(permission) && who.customPermissions.includes(permission) && Boolean(PERMISSIONS[permission]);
  }
  return roleCan(who.role, permission);
}

function permissionsFor(who) {
  return Object.keys(PERMISSIONS).filter((p) => can(who, p));
}

module.exports = { PERMISSIONS, LABELS, SUPER_ONLY, can, roleCan, permissionsFor };
