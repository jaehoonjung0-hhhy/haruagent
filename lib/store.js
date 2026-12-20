import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');

const DEFAULT_DATA = {
  googleTokens: null,
  goals: [
    { id: 'g1', label: '운동 주 3회', category: 'workout', type: 'count', weeklyTarget: 3, monthlyTarget: 12 },
    { id: 'g2', label: '일본어·공부 주 4시간', category: 'study', type: 'minutes', weeklyTarget: 240, monthlyTarget: 960 },
  ],
  reflections: [],
  messages: [],
  lastBriefing: {
    morning: null,
    evening: null,
    weekly: null,
    monthly: null,
  },
  // eventId -> { status: 'planned' | 'done' | 'missed', category: 'work'|'study'|'workout'|'primary' }
  eventMeta: {},
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function readStore() {
  ensureDir();
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(DEFAULT_DATA, null, 2), 'utf8');
    return structuredClone(DEFAULT_DATA);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return { ...structuredClone(DEFAULT_DATA), ...parsed };
  } catch {
    return structuredClone(DEFAULT_DATA);
  }
}

export function writeStore(next) {
  ensureDir();
  fs.writeFileSync(DATA_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function updateStore(mutator) {
  const current = readStore();
  mutator(current);
  return writeStore(current);
}
