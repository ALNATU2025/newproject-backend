const mongoose = require('mongoose');
const { ROLES, COUNTRY_CODES } = require('./constants');

const limitSchema = new mongoose.Schema(
  {
    // kobo; null = unlimited
    perTxn: { type: Number, default: null },
    daily: { type: Number, default: null },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, required: true, unique: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    emailVerified: { type: Boolean, default: false },
    phoneVerified: { type: Boolean, default: false },

    // NG or SL. Decides the services, currency and dashboard the user sees.
    // Accounts made before countries existed are Nigerian.
    country: { type: String, enum: COUNTRY_CODES, default: 'NG', index: true },

    // Account level (1–4), Nigeria and Sierra Leone: sets the daily limit
    // and maximum balance. Raised by an admin after reviewing documents.
    tier: { type: Number, min: 1, max: 4, default: 1 },
    // Admin-set limits for this user only (minor units; null/absent = use
    // the tier's). Overrides the tier limits in both directions.
    tierDaily: { type: Number, default: undefined },
    // Agent programme: agents earn extra commission on purchases and a
    // bonus each time their monthly volume reaches a target level.
    agent: {
      status: { type: String, enum: ['none', 'pending', 'active', 'rejected'], default: 'none' },
      businessName: String,
      address: String,
      appliedAt: Date,
      since: Date,
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      rejectionReason: String,
    },
    // This month's agent volume (minor units) and target levels already paid.
    agentMonth: {
      key: String, // 'YYYY-MM' (Africa/Lagos)
      volume: { type: Number, default: 0 },
      earned: { type: Number, default: 0 },
      paidLevels: { type: [Number], default: undefined },
    },
    tierMaxBalance: { type: Number, default: undefined },
    // Why an admin turned the account down (sign-up review).
    approvalNote: { type: String, default: null },
    // Count of limit blocks per day (to spot probing).
    tierBlocks: { type: mongoose.Schema.Types.Mixed, default: {} },

    role: { type: String, enum: ROLES, default: 'user', index: true },
    // Permissions hand-picked by a Super Admin; absent = the role's defaults.
    customPermissions: { type: [String], default: undefined },
    // Account deleted (personal details removed; records kept as the law requires).
    deletedAt: { type: Date, default: null },
    deletionReason: { type: String, default: null },
    isActive: { type: Boolean, default: true },
    isApproved: { type: Boolean, default: true },

    // Payment PIN (6 digits, hashed). Locked for 30 min after 5 wrong tries.
    pinHash: { type: String, default: null, select: false },
    pinSet: { type: Boolean, default: false },
    pinFailedAttempts: { type: Number, default: 0 },
    pinLockedUntil: { type: Date, default: null },
    // How many times the PIN has been locked in a row (each lock lasts longer).
    pinLockCount: { type: Number, default: 0 },

    // Wrong passwords: kept in the database so a server restart doesn't
    // reset the count for someone guessing.
    loginFailedAttempts: { type: Number, default: 0 },
    loginFailedSince: { type: Date, default: null },
    loginLockedUntil: { type: Date, default: null },

    // Wallets in kobo. Never go below 0 (enforced by conditional updates).
    balance: { type: Number, default: 0, min: 0 },
    commissionBalance: { type: Number, default: 0, min: 0 },
    lifetimeCommission: { type: Number, default: 0 },
    // Cable TV commission % for this user (Nigeria). null = the default rate
    // in Admin → Service Commission (0.5%). Set per user in Admin → Users.
    cableCommission: { type: Number, default: null, min: 0, max: 10 },
    commissionWithdrawn: { type: Number, default: 0 },

    referralCode: { type: String, unique: true, sparse: true, uppercase: true },
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    referralEarnings: {
      direct: { type: Number, default: 0 },
      indirect: { type: Number, default: 0 },
      welcome: { type: Number, default: 0 },
    },
    firstDepositRewarded: { type: Boolean, default: false },

    kyc: {
      status: { type: String, enum: ['none', 'pending', 'verified', 'rejected'], default: 'none' },
      idType: { type: String, enum: ['bvn', 'nin', null], default: null },
      idLast4: { type: String, default: null },
      dateOfBirth: { type: String, default: null },
      gender: { type: String, default: null },
      address: { type: String, default: null },
      submittedAt: { type: Date, default: null },
      verifiedAt: { type: Date, default: null },
      rejectionReason: { type: String, default: null },
    },
    dedicatedAccount: {
      accountNumber: { type: String, default: null },
      accountName: { type: String, default: null },
      bankName: { type: String, default: null },
      providerRef: { type: String, default: null },
    },

    preferences: {
      biometricEnabled: { type: Boolean, default: false },
      pushEnabled: { type: Boolean, default: true },
    },

    // Per-user overrides of the system default limits, keyed by service.
    limits: { type: Map, of: limitSchema, default: undefined },

    // Bumped on password change / admin logout so old tokens stop working.
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
    // Last time the app was used (any signed-in request; updated at most
    // every 2 minutes) and the last payment / transfer.
    lastSeenAt: { type: Date, default: null, index: true },
    lastTransactionAt: { type: Date, default: null },

    // Profile photo: small JPEG/PNG as base64 (only loaded when asked for).
    avatar: { type: String, default: null, select: false },
    avatarUpdatedAt: { type: Date, default: null },

    // Phones / computers this account has signed in on (sha256 of the
    // app's install id), so a sign-in from a new one can be reported.
    knownDevices: {
      type: [
        {
          _id: false,
          idHash: String,
          name: String,
          platform: String,
          firstSeenAt: Date,
          lastSeenAt: Date,
        },
      ],
      default: [],
      select: false,
    },
  },
  { timestamps: true },
);

userSchema.index({ 'dedicatedAccount.accountNumber': 1 }, { sparse: true });

userSchema.methods.isPinLocked = function isPinLocked() {
  return Boolean(this.pinLockedUntil && this.pinLockedUntil > new Date());
};

userSchema.methods.isAdmin = function isAdmin() {
  return this.role !== 'user';
};

module.exports = mongoose.model('User', userSchema);
