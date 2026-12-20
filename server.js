import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import cron from 'node-cron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getAuthUrl,
  handleOAuthCallback,
  isConnected,
  disconnectGoogle,
  listEvents,
  createEvent,
  updateEvent,
} from './lib/googleCalendar.js';
import { runCoachTurn } from './lib/aiCoach.js';
import { readStore, updateStore } from './lib/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const TZ = process.env.TZ || 'Asia/Seoul';

app.use(express.json());
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-session-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax' },
  })
);
app.use(express.static(path.join(__dirname, 'public')));

// ----------------------------
// Helpers
// ----------------------------
function dayBoundsIso(dateStr) {
  return {
    timeMin: `${dateStr}T00:00:00+09:00`,
    timeMax: `${dateStr}T23:59:59+09:00`,
  };
}

function getTodayDateStr() {
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date());
  return parts; // YYYY-MM-DD
}

async function notifyWebhook(title, message) {
  const url = process.env.NOTIFY_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `*${title}*\n${message}` }),
    });
  } catch (err) {
    console.error('[webhook] failed:', err.message);
  }
}

function summarizeEvents(events) {
  const byCategoryMin = { work: 0, study: 0, workout: 0, primary: 0 };
  const byCategoryCount = { work: 0, study: 0, workout: 0, primary: 0 };
  let doneCount = 0;
  let missedCount = 0;
  for (const ev of events) {
    const mins = Math.max(0, Math.round((new Date(ev.end) - new Date(ev.start)) / 60000));
    if (ev.status === 'done') {
      doneCount++;
      byCategoryMin[ev.category] = (byCategoryMin[ev.category] || 0) + mins;
      byCategoryCount[ev.category] = (byCategoryCount[ev.category] || 0) + 1;
    } else if (ev.status === 'missed') {
      missedCount++;
    }
  }
  return { doneCount, missedCount, byCategoryMin, byCategoryCount };
}

function requireCronSecret(req, res, next) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return next();
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (bearer !== secret && req.query.secret !== secret) {
    return res.status(401).json({ error: 'Unauthorized cron call' });
  }
  next();
}

// ----------------------------
// Health & Auth Routes
// ----------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    googleConnected: isConnected(),
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    timeZone: TZ,
  });
});

app.get('/auth/google', (_req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(500).send('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET을 .env에 설정하세요.');
  }
  res.redirect(getAuthUrl());
});

app.get('/auth/google/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).send('OAuth code missing');
  try {
    await handleOAuthCallback(String(code));
    res.redirect('/?google=connected');
  } catch (err) {
    console.error('[oauth] callback error:', err);
    res.status(500).send('Google 연동 실패: ' + err.message);
  }
});

app.post('/auth/logout', (_req, res) => {
  disconnectGoogle();
  res.json({ ok: true });
});

// ----------------------------
// Calendar Sync API
// ----------------------------
app.get('/api/calendar/events', async (req, res) => {
  try {
    const start = String(req.query.start || `${getTodayDateStr()}T00:00:00+09:00`);
    const end = String(req.query.end || `${getTodayDateStr()}T23:59:59+09:00`);
    const events = await listEvents({ timeMin: start, timeMax: end });
    res.json({ events });
  } catch (err) {
    if (err.message === 'GOOGLE_NOT_CONNECTED') {
      return res.status(401).json({ error: 'GOOGLE_NOT_CONNECTED' });
    }
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/calendar/events', async (req, res) => {
  try {
    const created = await createEvent(req.body);
    res.status(201).json({ event: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/calendar/events/:id', async (req, res) => {
  try {
    const updated = await updateEvent(req.params.id, req.body);
    res.json({ event: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ----------------------------
// AI Coach & Action Execution
// ----------------------------
app.post('/api/coach', async (req, res) => {
  const { mode = 'chat', message = '' } = req.body || {};
  const store = readStore();
  const today = getTodayDateStr();
  let todayEvents = [];

  if (isConnected()) {
    try {
      const { timeMin, timeMax } = dayBoundsIso(today);
      todayEvents = await listEvents({ timeMin, timeMax });
    } catch (err) {
      console.warn('[coach] calendar read skipped:', err.message);
    }
  }

  try {
    const aiResult = await runCoachTurn({
      mode,
      userMessage: message,
      context: {
        goals: store.goals,
        todayEvents,
        weekSummary: summarizeEvents(todayEvents),
        recentMessages: store.messages,
      },
    });

    updateStore((s) => {
      if (message) {
        s.messages.push({ role: 'user', text: message, at: new Date().toISOString() });
      }
      s.messages.push({ role: 'ai', text: aiResult.reply, proposedAction: aiResult.proposedAction, at: new Date().toISOString() });
      s.messages = s.messages.slice(-40);
    });

    res.json(aiResult);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/coach/apply', async (req, res) => {
  const action = req.body?.action;
  if (!action?.type) return res.status(400).json({ error: 'Invalid action' });

  try {
    if (action.type === 'create_event') {
      const event = await createEvent({
        title: action.title,
        startIso: action.startIso,
        endIso: action.endIso,
        category: action.category || 'study',
      });
      return res.json({ ok: true, event });
    }
    if (action.type === 'mark_status' && action.eventId) {
      const event = await updateEvent(action.eventId, { status: action.status || 'done' });
      return res.json({ ok: true, event });
    }
    if (action.type === 'reschedule_event' && action.eventId) {
      const event = await updateEvent(action.eventId, {
        startIso: action.startIso,
        endIso: action.endIso,
        status: 'planned',
      });
      return res.json({ ok: true, event });
    }
    res.status(400).json({ error: 'Unsupported action type' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ----------------------------
// Automated Briefings & Reports (Cron + HTTP endpoints)
// ----------------------------
async function runScheduledBriefing(mode) {
  const store = readStore();
  if (!isConnected()) return { skipped: true, reason: 'GOOGLE_NOT_CONNECTED' };

  const today = getTodayDateStr();
  const { timeMin, timeMax } = dayBoundsIso(today);
  const events = await listEvents({ timeMin, timeMax });
  const result = await runCoachTurn({
    mode,
    context: {
      goals: store.goals,
      todayEvents: events,
      weekSummary: summarizeEvents(events),
      recentMessages: store.messages,
    },
  });

  updateStore((s) => {
    s.lastBriefing[mode] = { text: result.reply, at: new Date().toISOString() };
    s.messages.push({ role: 'ai', text: result.reply, proposedAction: result.proposedAction, at: new Date().toISOString() });
    s.messages = s.messages.slice(-40);
  });

  const labelMap = {
    morning: '아침 브리핑',
    evening: '하루 회고',
    weekly: '일요일 주간 리포트',
    monthly: '월간 리포트',
  };
  await notifyWebhook(`하루에이전트 · ${labelMap[mode] || mode}`, result.reply);
  return result;
}

app.post('/api/cron/:mode', requireCronSecret, async (req, res) => {
  const mode = req.params.mode;
  if (!['morning', 'evening', 'weekly', 'monthly'].includes(mode)) {
    return res.status(400).json({ error: 'Invalid mode' });
  }
  try {
    const out = await runScheduledBriefing(mode);
    res.json({ ok: true, result: out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 매일 오전 07:30 아침 브리핑 (KST)
cron.schedule('30 7 * * *', () => runScheduledBriefing('morning').catch(console.error), { timezone: TZ });
// 매일 밤 21:30 하루 회고 (KST)
cron.schedule('30 21 * * *', () => runScheduledBriefing('evening').catch(console.error), { timezone: TZ });
// 매주 일요일 밤 21:00 주간 리포트 (KST)
cron.schedule('0 21 * * 0', () => runScheduledBriefing('weekly').catch(console.error), { timezone: TZ });
// 매월 마지막 날 밤 21:00 월간 리포트 (KST)
cron.schedule(
  '0 21 28-31 * *',
  () => {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if (tomorrow.getDate() === 1) {
      runScheduledBriefing('monthly').catch(console.error);
    }
  },
  { timezone: TZ }
);

app.listen(PORT, () => {
  console.log(`하루에이전트 서버 실행 중: http://localhost:${PORT}`);
});
