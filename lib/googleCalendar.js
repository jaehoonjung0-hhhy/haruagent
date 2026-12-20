import { google } from 'googleapis';
import { readStore, updateStore } from './store.js';

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
];

export function createOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export function getAuthUrl() {
  const client = createOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
  });
}

export async function handleOAuthCallback(code) {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  updateStore((store) => {
    store.googleTokens = tokens;
  });
  return tokens;
}

export function getAuthorizedCalendar() {
  const store = readStore();
  if (!store.googleTokens) return null;

  const client = createOAuthClient();
  client.setCredentials(store.googleTokens);

  client.on('tokens', (newTokens) => {
    updateStore((s) => {
      s.googleTokens = { ...(s.googleTokens || {}), ...newTokens };
    });
  });

  return google.calendar({ version: 'v3', auth: client });
}

export function isConnected() {
  return Boolean(readStore().googleTokens);
}

export function disconnectGoogle() {
  updateStore((store) => {
    store.googleTokens = null;
  });
}

export async function listEvents({ timeMin, timeMax, calendarId = 'primary' }) {
  const calendar = getAuthorizedCalendar();
  if (!calendar) {
    throw new Error('GOOGLE_NOT_CONNECTED');
  }
  const { data } = await calendar.events.list({
    calendarId,
    timeMin,
    timeMax,
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 250,
  });
  const metaMap = readStore().eventMeta || {};
  return (data.items || [])
    .filter((ev) => ev.start?.dateTime && ev.end?.dateTime)
    .map((ev) => {
      const meta = metaMap[ev.id] || {};
      const title = ev.summary || '(제목 없음)';
      const category = meta.category || guessCategory(title);
      return {
        id: ev.id,
        title,
        start: ev.start.dateTime,
        end: ev.end.dateTime,
        category,
        status: meta.status || ev.extendedProperties?.private?.haruStatus || 'planned',
        htmlLink: ev.htmlLink,
        source: 'google',
      };
    });
}

export async function createEvent({ title, startIso, endIso, category = 'study', calendarId = 'primary', description = '' }) {
  const calendar = getAuthorizedCalendar();
  if (!calendar) throw new Error('GOOGLE_NOT_CONNECTED');

  const { data } = await calendar.events.insert({
    calendarId,
    requestBody: {
      summary: title,
      description,
      start: { dateTime: startIso, timeZone: process.env.TZ || 'Asia/Seoul' },
      end: { dateTime: endIso, timeZone: process.env.TZ || 'Asia/Seoul' },
      extendedProperties: {
        private: { haruCategory: category, haruStatus: 'planned' },
      },
    },
  });

  updateStore((store) => {
    store.eventMeta[data.id] = { status: 'planned', category };
  });

  return data;
}

export async function updateEvent(eventId, patch, calendarId = 'primary') {
  const calendar = getAuthorizedCalendar();
  if (!calendar) throw new Error('GOOGLE_NOT_CONNECTED');

  const requestBody = {};
  if (patch.title !== undefined) requestBody.summary = patch.title;
  if (patch.startIso) requestBody.start = { dateTime: patch.startIso, timeZone: process.env.TZ || 'Asia/Seoul' };
  if (patch.endIso) requestBody.end = { dateTime: patch.endIso, timeZone: process.env.TZ || 'Asia/Seoul' };
  if (patch.status || patch.category) {
    requestBody.extendedProperties = {
      private: {
        ...(patch.status ? { haruStatus: patch.status } : {}),
        ...(patch.category ? { haruCategory: patch.category } : {}),
      },
    };
  }

  const { data } = await calendar.events.patch({ calendarId, eventId, requestBody });

  if (patch.status || patch.category) {
    updateStore((store) => {
      store.eventMeta[eventId] = {
        ...(store.eventMeta[eventId] || {}),
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.category ? { category: patch.category } : {}),
      };
    });
  }
  return data;
}

function guessCategory(title) {
  if (/운동|헬스|러닝|산책|스트레칭|수영|요가/.test(title)) return 'workout';
  if (/회의|미팅|리뷰|업무|리포트|보고|메일|출근/.test(title)) return 'work';
  if (/공부|일본어|영어|독서|강의|복습|자격증|집중/.test(title)) return 'study';
  return 'primary';
}
