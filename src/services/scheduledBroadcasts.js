// Scheduled notifications: written once in Admin → Notifications → Scheduled
// and sent automatically at their time — every day, on chosen weekdays, or
// once. Checked every minute. If the server was asleep at the exact minute,
// a message still goes out later the same day (never twice a day).
const { ScheduledBroadcast } = require('../models');
const { sendBroadcast } = require('./broadcast');

/** Local date ('YYYY-MM-DD'), weekday (0 = Sunday) and 'HH:MM' in [timeZone]. */
function localNow(timeZone, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: days[parts.weekday], time: `${parts.hour}:${parts.minute}` };
}

/** Is [s] due right now (and not yet sent today)? */
function isDue(s, now = new Date()) {
  if (!s.active) return false;
  const l = localNow(s.timezone || 'Africa/Lagos', now);
  if (s.lastRunKey === l.date) return false;
  if (l.time < s.time) return false;
  return dayMatches(s, l);
}

function dayMatches(s, l) {
  switch (s.repeat) {
    case 'once':
      return s.date === l.date;
    case 'weekdays':
      return l.weekday >= 1 && l.weekday <= 5;
    case 'days':
      return (s.days || []).includes(l.weekday);
    default:
      return true;
  }
}

/** When it will next go out (a Date), for the admin list; null = never. */
function nextRun(s, now = new Date()) {
  if (!s.active) return null;
  const tz = s.timezone || 'Africa/Lagos';
  const l0 = localNow(tz, now);
  const [lh, lm] = l0.time.split(':').map(Number);
  let offset = lh * 60 + lm - (now.getUTCHours() * 60 + now.getUTCMinutes());
  if (offset > 720) offset -= 1440;
  if (offset < -720) offset += 1440;
  const [hh, mm] = s.time.split(':').map(Number);
  for (let d = 0; d < 9; d += 1) {
    const l = localNow(tz, new Date(now.getTime() + d * 86400000));
    if (!dayMatches(s, l)) continue;
    if (d === 0 && s.lastRunKey === l.date) continue;
    const [y, mo, da] = l.date.split('-').map(Number);
    const when = new Date(Date.UTC(y, mo - 1, da, hh, mm) - offset * 60000);
    // Time already passed today and not sent yet: it goes out within a minute.
    if (when < now) return d === 0 ? now : null;
    return when;
  }
  return null;
}

async function runDue(now = new Date()) {
  const list = await ScheduledBroadcast.find({ active: true }).lean();
  let sent = 0;
  for (const s of list) {
    if (!isDue(s, now)) continue;
    const key = localNow(s.timezone || 'Africa/Lagos', now).date;
    // Claim it so two servers (or two ticks) never send it twice.
    // eslint-disable-next-line no-await-in-loop
    const claimed = await ScheduledBroadcast.findOneAndUpdate(
      { _id: s._id, active: true, lastRunKey: { $ne: key } },
      { $set: { lastRunKey: key } },
      { new: true },
    );
    if (!claimed) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const r = await sendBroadcast({
        title: s.title,
        message: s.message,
        type: s.type,
        audience: s.audience,
        email: s.email,
        scheduled: s._id,
      });
      // eslint-disable-next-line no-await-in-loop
      await ScheduledBroadcast.updateOne(
        { _id: s._id },
        { $set: { lastSentAt: new Date(), lastRecipients: r.sent, ...(s.repeat === 'once' ? { active: false } : {}) }, $inc: { sentCount: 1 } },
      );
      sent += 1;
    } catch (e) {
      console.error('[scheduled notification]', s.title, e.message);
    }
  }
  return sent;
}

function startScheduledBroadcasts() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runDue();
    } catch (e) {
      console.error('Scheduled notifications:', e.message);
    } finally {
      running = false;
    }
  }, 60 * 1000);
  timer.unref();
  return timer;
}

module.exports = { runDue, isDue, nextRun, localNow, startScheduledBroadcasts };
