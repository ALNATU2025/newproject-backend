// Sends a notification to many users at once: in-app notification, push
// and (optionally) email. Used by Admin → Notifications and by scheduled
// notifications.
const { User, Notification, Broadcast } = require('../models');

/** Emails a broadcast one by one, gently (email providers limit the rate). */
async function emailEveryone(people, title, message) {
  // eslint-disable-next-line global-require
  const { sendMail } = require('./mail');
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  for (const p of people) {
    const first = String(p.fullName || '').split(/\s+/)[0] || 'there';
    try {
      // eslint-disable-next-line no-await-in-loop
      await sendMail({
        to: p.email,
        subject: title,
        text: `Hi ${first},\n\n${message}\n\nThe Dalabapay team`,
        html: `<p>Hi ${esc(first)},</p><p>${esc(message).replace(/\n/g, '<br>')}</p><p>The Dalabapay team</p>`,
      });
    } catch (e) {
      console.warn('[broadcast email]', p.email, e.message);
    }
    // eslint-disable-next-line no-await-in-loop
    if (process.env.NODE_ENV !== 'test') await new Promise((r) => setTimeout(r, 600));
  }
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
  for (let i = 0; i < ids.length; i += 1000) {
    // eslint-disable-next-line no-await-in-loop
    await Notification.insertMany(
      ids.slice(i, i + 1000).map((user) => ({ user, title, body: message, kind, broadcast: broadcast._id })),
      { ordered: false },
    );
  }
  // eslint-disable-next-line global-require
  require('./push').pushToUsers(ids, { title, body: message, data: { kind, broadcastId: String(broadcast._id) } }).catch(() => {});
  let emailing = 0;
  if (email) {
    const people = await User.find({ _id: { $in: ids }, email: { $nin: [null, ''] } }).select('email fullName').lean();
    emailing = people.length;
    emailEveryone(people, title, message).catch((e) => console.error('[broadcast email]', e.message));
  }
  return { sent: ids.length, emailing, broadcastId: String(broadcast._id) };
}

module.exports = { KIND_FOR_TYPE, sendBroadcast, audienceFilter };
