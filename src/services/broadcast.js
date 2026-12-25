// Sends a notification to many users at once: in-app notification, push
// and (optionally) email. Used by Admin → Notifications and by scheduled
// notifications.
const { User, Notification, Broadcast } = require('../models');

/** Emails a broadcast one by one, gently (email providers limit the rate). */
async function emailEveryone(people, title, message) {
  // eslint-disable-next-line global-require
  const { sendMail } = require('./mail');
  // eslint-disable-next-line global-require
  const { brandedEmail, textFooter } = require('../email/template');
  for (const p of people) {
    const first = firstNameOf(p.fullName) || 'there';
    const t = personalise(title, p.fullName);
    const m = personalise(message, p.fullName);
    try {
      // eslint-disable-next-line no-await-in-loop
      await sendMail({
        to: p.email,
        subject: t,
        text: `Hi ${first},\n\n${m}${textFooter}`,
        html: brandedEmail({ title: t, preheader: m.slice(0, 90), greeting: `Hi ${first},`, text: m }),
      });
    } catch (e) {
      console.warn('[broadcast email]', p.email, e.message);
    }
    // eslint-disable-next-line no-await-in-loop
    if (process.env.NODE_ENV !== 'test') await new Promise((r) => setTimeout(r, 600));
  }
}

// Name tags admins can put in a title or message: {name} → Alusine,
// {NAME} → ALUSINE, {fullname} → Alusine Kamara.
const NAME_TAG = /\{(name|NAME|Name|firstname|firstName|fullname|fullName)\}/;
const hasNameTag = (...texts) => texts.some((t) => NAME_TAG.test(String(t || '')));

function firstNameOf(fullName) {
  const first = String(fullName || '').trim().split(/\s+/)[0] || '';
  return first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '';
}

/** Puts the person's name into the text; "there" / "THERE" when we have no name. */
function personalise(text, fullName) {
  const first = firstNameOf(fullName) || 'there';
  const full = String(fullName || '').trim().replace(/\s+/g, ' ') || first;
  return String(text || '')
    .replace(/\{NAME\}/g, first.toUpperCase())
    .replace(/\{(name|Name|firstname|firstName)\}/g, first)
    .replace(/\{(fullname|fullName)\}/g, full);
}

const KIND_FOR_TYPE = {
  announcement: 'general',
  promotional: 'promo',
  alert: 'security',
  transaction: 'payment',
  commission: 'commission',
  referral: 'referral',
  welcome: 'general',
  custom: 'general',
};


/** Who an audience means. */
function audienceFilter(audience) {
  const f = { isActive: true, deletedAt: null };
  if (audience === 'ng') f.country = { $ne: 'SL' };
  if (audience === 'sl') f.country = 'SL';
  if (audience === 'agents') f['agent.status'] = 'active';
  return f;
}

/**
 * @param {{ sender?, title, message, type?, audience: 'all'|'ng'|'sl'|'agents'|'selected', userIds?, email? }} b
 * @returns {{ sent, emailing, broadcastId }}
 */
async function sendBroadcast({ sender = null, title, message, type = 'announcement', audience = 'all', userIds, email = false, scheduled = null }) {
  const ids = audience === 'selected'
    ? await User.find({ _id: { $in: userIds || [] } }).distinct('_id')
    : await User.find(audienceFilter(audience)).distinct('_id');
  const broadcast = await Broadcast.create({
    sender: sender || undefined,
    title,
    message,
    type,
    audience: audience === 'selected' ? 'selected' : 'all',
    recipients: ids.length,
    scheduled: scheduled || undefined,
  });
  const kind = KIND_FOR_TYPE[type] || 'general';
  const data = { kind, broadcastId: String(broadcast._id) };
  const named = hasNameTag(title, message);
  // eslint-disable-next-line global-require
  const push = require('./push');
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    if (!named) {
      // eslint-disable-next-line no-await-in-loop
      await Notification.insertMany(chunk.map((user) => ({ user, title, body: message, kind, broadcast: broadcast._id })), { ordered: false });
      continue;
    }
    // Each person gets their own name. People with the same first name share one push.
    // eslint-disable-next-line no-await-in-loop
    const people = await User.find({ _id: { $in: chunk } }).select('fullName').lean();
    const groups = new Map();
    const docs = people.map((p) => {
      const t = personalise(title, p.fullName);
      const m = personalise(message, p.fullName);
      const key = `${t}\u0000${m}`;
      if (!groups.has(key)) groups.set(key, { title: t, body: m, users: [] });
      groups.get(key).users.push(p._id);
      return { user: p._id, title: t, body: m, kind, broadcast: broadcast._id };
    });
    // eslint-disable-next-line no-await-in-loop
    await Notification.insertMany(docs, { ordered: false });
    for (const g of groups.values()) push.pushToUsers(g.users, { title: g.title, body: g.body, data }).catch(() => {});
  }
  if (!named) push.pushToUsers(ids, { title, body: message, data }).catch(() => {});
  let emailing = 0;
  if (email) {
    const people = await User.find({ _id: { $in: ids }, email: { $nin: [null, ''] } }).select('email fullName').lean();
    emailing = people.length;
    emailEveryone(people, title, message).catch((e) => console.error('[broadcast email]', e.message));
  }
  return { sent: ids.length, emailing, broadcastId: String(broadcast._id) };
}

module.exports = { KIND_FOR_TYPE, sendBroadcast, audienceFilter, personalise };
