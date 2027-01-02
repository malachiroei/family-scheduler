"use client";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { Dog, Dumbbell, Music, GraduationCap, Trophy, Printer, MessageCircle, ChevronRight, ChevronLeft, X, Plus, CalendarDays, Settings, RefreshCw, Video, ClipboardList, Trash2, Share2, Pencil, Upload, ExternalLink } from 'lucide-react';
import html2canvas from 'html2canvas';
import AccessSettingsPanel from '@/app/components/AccessSettingsPanel';
import ImportPreviewModal, { type ImportPreviewEvent } from '@/app/components/ImportPreviewModal';
import { normalizeTaskType } from '@/app/lib/taskTypes';
import NotificationLevelPicker from '@/app/components/NotificationLevelPicker';
import FamilyRosterEditor from '@/app/components/FamilyRosterEditor';
import AppBrandingEditor, { AppIconView } from '@/app/components/AppBrandingEditor';
import { applyDocumentFavicon, appIconSrc, defaultAppBranding, mergeAppBranding, resolveShareImagePath, type AppBranding } from '@/app/lib/appBranding';
import { clearPwaInstallPrompt, getPwaInstallPrompt } from '@/app/lib/pwaInstall';
import { normalizeMetadataTime, parseMetadataBoolean } from '@/app/lib/scheduleTime';
import { parseFlexibleDate } from '@/app/lib/scheduleDate';
import {
  dateForWeekdayInRange,
  leadingClockRange,
  parseHebrewScheduleRange,
  parseWeeklyScheduleMessage,
  weekStartDateForRange,
} from '@/app/lib/weeklyScheduleParse';
import { fixtureLeagueBadge } from '@/app/lib/fixtureLeague';
import { IBBA_KIDS_CENTER_URL, IBBA_YOUTH_TA_URL } from '@/app/lib/ibasketballLeagues';
import {
  normalizeNotificationCategory,
  type NotificationCategory,
  type NotificationLevel,
} from '@/app/lib/notificationCategory';
import { playNotificationLevelFromPayload } from '@/app/lib/notificationSound';
import {
  canonicalHebrewName,
  createFamilyRoster,
  escapeRegExp,
  fallbackRoster,
  hydrateStoredMembers,
  isOriginalHouseholdEnabled,
  isJohnnyRotationEnabled,
  isFriendDeployment,
  isPlaceholderMemberName,
  looksLikeMemberId,
  specForName,
  type FamilyRoster,
  type FamilyRosterSource,
  type StoredFamilyMember,
} from '@/app/lib/familyMembers';

let uiRoster: FamilyRoster = fallbackRoster;
const resolveMemberKey = (value: string | null | undefined) => uiRoster.resolveMemberKey(value);
const getMemberKeysFromChildField = (child: string) => uiRoster.getMemberKeysFromChildField(child);
const isAllowedScheduleChild = (value: string) => uiRoster.isAllowedScheduleChild(value);
const isChildMemberKey = (value: string) => uiRoster.isChildMemberKey(value);
const isParentMemberKey = (value: string) => uiRoster.isParentMemberKey(value);
const labelForMemberKey = (key: string) => uiRoster.labelForMemberKey(key);
const memberAliasPattern = () => uiRoster.memberAliasPattern;
const familyMembersList = () => uiRoster.members;
const childDisplayNamesList = () => uiRoster.childDisplayNames;
const defaultChildKeyValue = () => uiRoster.defaultChildKey;
const baseChildrenConfigValue = () => uiRoster.baseChildrenConfig;

type BaseChildKey = string;
type ChildKey = string;
type KnownEventType = 'dog' | 'sport' | 'game' | 'lesson' | 'dance';
type EventType = string;

type SchedulerEvent = {
  id: string;
  date: string;
  time: string;
  child: ChildKey;
  title: string;
  zoomLink?: string;
  type: EventType;
  isRecurring?: boolean;
  recurringTemplateId?: string;
  /** 2 = every other week. Absent = weekly. Needs recurrenceAnchorDate. */
  recurrenceIntervalWeeks?: number;
  /** YYYY-MM-DD of the first occurrence of a bi-weekly (or longer interval) series. */
  recurrenceAnchorDate?: string;
  completed?: boolean;
  sendNotification?: boolean;
  requireConfirmation?: boolean;
  reminderLeadMinutes?: ReminderLeadMinutes;
  notificationCategory?: NotificationCategory;
  league?: string;
  notes?: string;
  endTime?: string;
  location?: string;
  eveningBefore?: boolean;
};

type DaySchedule = {
  date: string;
  dayName: string;
  isoDate: string;
  events: SchedulerEvent[];
};

type AiEvent = {
  dayIndex: number;
  date?: string;
  time: string;
  child: BaseChildKey | string;
  title: string;
  type: EventType;
  recurringWeekly?: boolean;
  notes?: string;
};

type ChatClarificationPending = {
  questions: string[];
  baseText: string;
  draftEvents: AiEvent[];
  targetWeekStart: Date;
};

/** טיוטה לפני שמירה — אישור משתמש ושינוי שיוך ילד */
type ScheduleImportPreviewPending = {
  baseText: string;
  draftEvents: AiEvent[];
  targetWeekStart: Date;
};

type RecurringTemplate = {
  templateId: string;
  /** מזהה השורה ב־DB — חובה לעדכון שיוך/עריכה של משימה חוזרת (בלי זה נשמרת שורה חדשה עם id סינתטי). */
  persistedRowId?: string;
  dayIndex: number;
  time: string;
  child: ChildKey;
  title: string;
  zoomLink?: string;
  type: EventType;
  isRecurring?: boolean;
  recurrenceIntervalWeeks?: number;
  recurrenceAnchorDate?: string;
  sendNotification?: boolean;
  requireConfirmation?: boolean;
  reminderLeadMinutes?: ReminderLeadMinutes;
  notificationCategory?: NotificationCategory;
  endTime?: string;
  location?: string;
};

type NewEventDraft = {
  selectedDate: string;
  recurringWeekly: boolean;
  data: {
    time: string;
    child: ChildKey;
    title: string;
    type: EventType;
    sendNotification: boolean;
    requireConfirmation: boolean;
    reminderLeadMinutes: ReminderLeadMinutes;
    notificationCategory: NotificationCategory;
    endTime?: string;
    location?: string;
    eveningBefore?: boolean;
  };
};

const dayNames = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];
const eventTypeOptions: KnownEventType[] = ['dog', 'sport', 'game', 'lesson', 'dance'];
const eventTypeLabels: Record<KnownEventType, string> = {
  dog: 'טיפול בכלב 🐶',
  sport: 'אימון 🏀',
  game: 'משחק 🏆',
  lesson: 'שיעור/תגבור 📚',
  dance: 'ריקוד 💃',
};

const activityTypePresets: Array<{ value: EventType; label: string; emoji: string }> = [
  { value: 'sport', label: 'אימון', emoji: '🏀' },
  { value: 'game', label: 'משחק', emoji: '🏆' },
  { value: 'lesson', label: 'שיעור', emoji: '📚' },
  { value: 'dog', label: 'טיפול בכלב', emoji: '🐶' },
  { value: 'other', label: 'אחר', emoji: '✨' },
];

const buildAiOcrSystemPrompt = (roster: FamilyRoster) => `אתה מנתח צילום מסך של אפליקציית שיעורים (למשל "השיעורים שלי") או טקסט לוז WhatsApp.
חלץ מהתמונה ומהטקסט אירועים בפורמט JSON בלבד (Array).
אם מופיעים תאריכים כמו 20/04/26 או 17/02/26 ושעות בטווח (למשל 15:00–15:25), השתמש בשעת ההתחלה בלבד.
בני המשפחה: ${roster.members.map((member) => `${member.name} => child: "${member.key}"`).join(", ")}.
מורים ושיוך ילדים (חובה לפי שם המורה):
- Karl / קארל => child: "amit" (עמית)
- Rachel / רייצ׳ל / RAVHEL / רחל (באנגלית באפליקציה) => child: "alin" (אלין)
- רביד / Ravid => child: "ravid"
הוסף את שם המורה לכותרת: לדוגמה "שיעור אנגלית — Karl" או "שיעור קבוע — Rachel".
מיפוי סוג:
- שיעורי אנגלית / שיעור קבוע / שיעור יחיד / מבחן רמה => type: "lesson"
- כל פעילות של כדורסל/משחק => type: "sport"
- כל פעילות של כושר/אימון => type: "sport"
טקסט לוז ספורט (WhatsApp): אם יש "משחק" בשעה אחת ו"הסעה" בשעה אחרת — צור אירוע אחד בשעת המשחק והוסף בהערות/כותרת את שעת יציאת ההסעה (למשל "משחק — הסעה 16:45").
משימה קבועה / חוזרת כל שבוע: אם המשתמש מבקש "משימה קבועה", "כל שבוע", "שבועית" — הוסף לכל אירוע רלוונטי שדה "recurringWeekly": true (בנוסף לשדות הרגילים).
שורות ללא שעה (יום זיכרון, יום עצמאות) — אל תיצור להן אירוע.
דוגמאות לצילום מסך שיעורי אנגלית:
- יום ב' 20/04/26 15:00 שיעור קבוע Karl => dayIndex לפי התאריך ביחס לשבוע המוצג, time "15:00", child "amit"
- יום ג' 21/04/26 15:00 Rachel מבחן רמה => child "alin"
- יום ה' 23/04/26 14:00 Karl => child "amit"
החזר תמיד מערך אירועים בלבד.`;

/**
 * API calls use the same origin as the app (e.g. /api/schedule on localhost or Vercel) so the browser does not block DELETE/POST with CORS.
 * Set NEXT_PUBLIC_API_BASE_URL only if the UI is served from a different host than the API.
 */
function toApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (base) {
    return `${base.replace(/\/$/, '')}${normalized}`;
  }
  return normalized;
}

const SCHEDULER_STORAGE_KEY = 'family-scheduler-state-v1';
const PRIMARY_GEMINI_MODEL = 'gemini-3.8-flash';
const FALLBACK_GEMINI_MODEL = 'gemini-2.5-flash';

type PersistedStatePayload = {
  weekStart?: string;
  recurringTemplates?: RecurringTemplate[];
  weeksData?: Record<string, DaySchedule[]>;
};

type ScheduleApiEvent = {
  id: string;
  date: string;
  dayIndex: number;
  time: string;
  child: ChildKey;
  title: string;
  zoomLink?: string;
  type: EventType;
  isRecurring?: boolean;
  recurringTemplateId?: string;
  recurrenceIntervalWeeks?: number;
  recurrenceAnchorDate?: string;
  completed?: boolean;
  sendNotification?: boolean;
  requireConfirmation?: boolean;
  reminderLeadMinutes?: ReminderLeadMinutes;
  notificationCategory?: NotificationCategory;
  league?: string;
  notes?: string;
  endTime?: string;
  location?: string;
  archived?: boolean;
  eveningBefore?: boolean;
};

type PushUserName = string;
type PushChildName = string;
type ReminderLeadMinutes = 5 | 10 | 15 | 30 | 60 | 120 | 1440;
type PushSoundPreset = '/sounds/standard.mp3' | '/sounds/bell.mp3' | '/sounds/modern.mp3';
type PresenceUser = {
  userName: PushUserName;
  registered: boolean;
  hasSubscription: boolean;
  isOnline: boolean;
  lastSeen: string | null;
};

const pushUserOptions = () => uiRoster.pushUserNames;
const pushChildOptions = () => uiRoster.pushChildNames;
const PUSH_USER_STORAGE_KEY = 'family-scheduler-push-user';
const PUSH_MIGRATION_FLAG_KEY = 'family-scheduler-push-migrated-v1';
const PUSH_PREFS_STORAGE_KEY = 'family-scheduler-push-preferences-v1';
const NOTIFICATION_SETTINGS_STORAGE_KEY = 'notification_settings';
const reminderLeadOptions: ReminderLeadMinutes[] = [5, 10, 15, 30, 60, 120, 1440];
const pushSoundOptions: Array<{ value: PushSoundPreset; label: string }> = [
  { value: '/sounds/standard.mp3', label: 'Standard' },
  { value: '/sounds/bell.mp3', label: 'Bell' },
  { value: '/sounds/modern.mp3', label: 'Modern' },
];
const defaultPushLeadMinutes: ReminderLeadMinutes = 10;
const defaultPushSound: PushSoundPreset = '/sounds/standard.mp3';
const defaultNotificationLevelValue: NotificationLevel = 'normal';
const SERVICE_WORKER_URL = toApiUrl('/sw.js?v=24');

/**
 * Parse a fetch Response without ever throwing on non-JSON bodies (e.g. Vercel's HTML/plain-text 504 page).
 * For such bodies it returns `{ error: <readable Hebrew message> }` so callers can show it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readJsonSafe = async (response: Response): Promise<any> => {
  const raw = await response.text().catch(() => '');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {
      error:
        response.status === 504
          ? 'השרת לא הגיב בזמן (504). נסו שוב בעוד רגע.'
          : `שגיאת שרת (${response.status}). נסו שוב.`,
    };
  }
};

const reminderLeadLabel = (minutes: number): string => {
  if (minutes === 60) return 'שעה לפני';
  if (minutes === 120) return 'שעתיים לפני';
  if (minutes === 1440) return 'יום קודם';
  return `${minutes} דקות לפני`;
};

const sanitizeReminderLead = (value: unknown): ReminderLeadMinutes => {
  const numeric = Number(value);
  return reminderLeadOptions.includes(numeric as ReminderLeadMinutes)
    ? (numeric as ReminderLeadMinutes)
    : defaultPushLeadMinutes;
};

const sanitizePushSound = (value: unknown): PushSoundPreset => {
  const candidate = typeof value === 'string' ? value : '';
  return pushSoundOptions.some((option) => option.value === candidate)
    ? (candidate as PushSoundPreset)
    : defaultPushSound;
};

const isParentPushUser = (value: PushUserName | ''): boolean => Boolean(value) && isParentMemberKey(value);
const isParentUserOption = (value: PushUserName): boolean => isParentMemberKey(value);

const fileFromBrandingIcon = async (icon: string): Promise<File | null> => {
  const origin = window.location.origin;
  const candidates: string[] = [];
  const src = appIconSrc(icon || '');
  if (src.startsWith('data:image/')) {
    candidates.push(src);
  } else if (/^https?:\/\//i.test(src)) {
    candidates.push(src);
  } else if (src.startsWith('/')) {
    candidates.push(`${origin}${src}`);
  }
  const resolved = resolveShareImagePath(icon);
  if (resolved.startsWith('/')) {
    candidates.push(`${origin}${resolved}`);
  } else if (/^https?:\/\//i.test(resolved)) {
    candidates.push(resolved);
  }
  candidates.push(`${origin}/generic-family-icon.png`);

  const seen = new Set<string>();
  for (const href of candidates) {
    if (!href || seen.has(href)) {
      continue;
    }
    seen.add(href);
    try {
      const response = await fetch(href);
      if (!response.ok) {
        continue;
      }
      const blob = await response.blob();
      const rawType = blob.type || '';
      if (rawType && !rawType.startsWith('image/') && rawType !== 'application/octet-stream') {
        continue;
      }
      const type = rawType.startsWith('image/') ? rawType : 'image/png';
      return new File([blob], 'family-scheduler.png', { type });
    } catch {
      // try the next candidate
    }
  }
  return null;
};

const normalizeWeekEventsWithDate = (weeksData: Record<string, DaySchedule[]> | undefined) => {
  if (!weeksData || typeof weeksData !== 'object') {
    return {} as Record<string, DaySchedule[]>;
  }

  const nextData: Record<string, DaySchedule[]> = {};
  Object.entries(weeksData).forEach(([key, days]) => {
    if (!Array.isArray(days)) {
      return;
    }

    nextData[key] = days.map((day) => ({
      ...day,
      events: Array.isArray(day.events)
        ? day.events
            .map((event) => ({
              ...event,
              date: normalizeEventDateKey(event.date, parseEventDateKey(day.isoDate) ?? new Date(`${day.isoDate}T00:00:00`)),
              isRecurring: parseMetadataBoolean(event.isRecurring),
              completed: Boolean(event.completed),
              sendNotification: event.sendNotification ?? true,
              requireConfirmation: Boolean(event.requireConfirmation),
            }))
            .filter((event, idx, arr) => idx === arr.findIndex((candidate) => (
              candidate.id === event.id ||
              (
                candidate.date === event.date &&
                candidate.time === event.time &&
                candidate.child === event.child &&
                candidate.title === event.title &&
                candidate.type === event.type &&
                parseMetadataBoolean(candidate.isRecurring) === parseMetadataBoolean(event.isRecurring) &&
                Boolean(candidate.completed) === Boolean(event.completed)
              )
            )))
        : [],
    }));
  });

  return nextData;
};

const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

const startOfLocalDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const getWeekStart = (date: Date) => {
  const local = startOfLocalDay(date);
  return new Date(local.getFullYear(), local.getMonth(), local.getDate() - local.getDay());
};

const getNextOccurrenceDate = (dayIndex: number, fromDate: Date) => {
  const base = new Date(fromDate);
  base.setHours(0, 0, 0, 0);
  const diff = (dayIndex - base.getDay() + 7) % 7;
  return addDays(base, diff);
};

const toIsoDate = (date: Date) => {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const toEventDateKey = (date: Date) => {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${d}-${m}-${y}`;
};

const parseEventDateKey = (value: string) => {
  const iso = parseFlexibleDate(value);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const parsed = new Date(y, m - 1, d);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const normalizeEventDateKey = (value: string | undefined, fallbackDate: Date) => {
  if (!value) {
    return toEventDateKey(fallbackDate);
  }
  const parsed = parseEventDateKey(value);
  return parsed ? toEventDateKey(parsed) : toEventDateKey(fallbackDate);
};

const toApiDateString = (value: string | Date, fallbackDate: Date) => {
  const parsed = value instanceof Date ? value : parseEventDateKey(value);
  const resolved = parsed && !Number.isNaN(parsed.getTime()) ? parsed : fallbackDate;
  return toIsoDate(resolved);
};

const toDisplayDate = (date: Date) => {
  const d = `${date.getDate()}`.padStart(2, '0');
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  return `${d}.${m}`;
};

/** Text after the weekday + time on a bulk line — use as task title when descriptive (e.g. משחק בוגרות…). */
const stripBulkScheduleLineDescription = (raw: string): string => {
  let s = raw.trim();
  s = s.replace(/^(?:יום\s+)?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s+/u, '');
  s = s.replace(/^(\d{1,2}:\d{2}|\d{4})\s*,?\s*/u, '');
  s = s.replace(/^(\d{1,2})\s+עד\s+(\d{1,2}:\d{2}|\d{3,4}|\d{1,2})\s*/u, '');
  s = s.replace(/^(\d{1,2}:\d{2}|\d{4})\s+עד\s+(\d{1,2}:\d{2}|\d{3,4}|\d{1,2})\s*/u, '');
  s = s.replace(/\.\s*$/u, '');
  return s.replace(/^[,.\s–—]+/u, '').trim();
};

const buildLocalBulkImportSummary = (events: AiEvent[], targetWeekStart: Date): string => {
  if (events.length === 0) {
    return '';
  }
  const ws = getWeekStart(targetWeekStart);
  const rangeLabel = `${toDisplayDate(ws)}–${toDisplayDate(addDays(ws, 6))}`;
  const lines = events.map((ev) => {
    const who = labelForMemberKey(coerceBaseChildKey(String(ev.child)));
    const dayLabel = dayNames[ev.dayIndex] ?? `יום ${ev.dayIndex}`;
    const timeLabel = normalizeTimeForPicker(ev.time);
    const title = (ev.title || '').trim() || 'פעילות';
    return `${who} · ${dayLabel} ${timeLabel} · ${title}`;
  });
  return `נוספו ${events.length} משימות (שבוע ${rangeLabel}):\n${lines.map((l) => `• ${l}`).join('\n')}`;
};

const formatUpcomingListDayLabel = (dateStr: string) => {
  const d = parseEventDateKey(dateStr);
  if (!d) {
    return dateStr;
  }
  return `${dayNames[d.getDay()]} · ${toDisplayDate(d)}`;
};

const generateId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

const normalizeTimeForPicker = (value: string) => normalizeMetadataTime(value, '08:00');

const halfHourTimeOptions = Array.from({ length: 48 }, (_, index) => {
  const hours = Math.floor(index / 2);
  const minutes = index % 2 === 0 ? '00' : '30';
  return `${`${hours}`.padStart(2, '0')}:${minutes}`;
});

const normalizeManualTimeInput = (value: string) => normalizeLooseClock(value) ?? normalizeTimeForPicker(value);

const getDropdownTimeValue = (value: string) => (halfHourTimeOptions.includes(value) ? value : '');

const urlBase64ToUint8Array = (base64String: string) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
};

const normalizeClock = (value: string) => {
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return `${`${hours}`.padStart(2, '0')}:${`${minutes}`.padStart(2, '0')}`;
};

const normalizeLooseClock = (value: string) => {
  const compactMatch = value.match(/^(\d{1,2})(\d{2})$/);
  if (compactMatch) {
    return normalizeClock(`${compactMatch[1]}:${compactMatch[2]}`);
  }

  if (/^\d{1,2}$/.test(value)) {
    return normalizeClock(`${value}:00`);
  }

  return normalizeClock(value);
};

const extractTimesFromLine = (line: string) => {
  const timeMatches = [...line.matchAll(/(\d{1,2}:\d{2}|\d{3,4}|\b\d{1,2}\b)/g)]
    .map((match) => normalizeLooseClock(match[1]))
    .filter(Boolean) as string[];

  return [...new Set(timeMatches)];
};

const detectTypeAndTitle = (text: string): { type: EventType; title: string } => {
  if (/אימון\s*מצוינות/.test(text)) {
    return { type: 'אימון מצוינות', title: 'אימון מצוינות' };
  }
  /** No `\b` after Hebrew — JS word boundaries are ASCII-only. */
  if (
    /^(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?=\s|\d)/.test(text.trim()) &&
    /\d{1,2}:\d{2}/.test(text) &&
    /Thursday|Sunday|Monday|Tuesday|Wednesday|Friday|Saturday/i.test(text) &&
    !/משחק|שיעור|Karl|Rachel|RAVHEL|מורה/i.test(text)
  ) {
    return { type: 'sport', title: 'אימון' };
  }
  const homeAway = text.match(/משחק\s+(?:חוץ|בית)(?:\s+ב[\u0590-\u05FF]{2,})?/);
  if (homeAway || (/משחק/.test(text) && !/לבוא|לעודד|תזכורת/.test(text))) {
    const phrase = (homeAway?.[0] ?? 'משחק').replace(/\s+/g, ' ').trim();
    const group = text.match(/(?:נערים|נערות|ילדות)\s+[א-ת]['׳]?|בוגרות|בוגרים/);
    const title = group && !phrase.includes(group[0]) ? `${phrase} — ${group[0].replace(/\s+/g, ' ').trim()}` : phrase;
    return { type: 'game', title };
  }
  if (/אימון/.test(text)) {
    return { type: 'sport', title: 'אימון' };
  }
  /** כדורסל/אולם בלי "משחק" מפורש = אימון; אחרת כל שורת זמנים הייתה נופלת ל"משחק". */
  if (
    /(אולם|מגרש|כדורסל)/.test(text) &&
    !/(משחק|צפייה|בוגרות|משחקי)/.test(text) &&
    !/(שיעור|תגבור|אנגלית)/.test(text)
  ) {
    return { type: 'sport', title: 'אימון כדורסל' };
  }
  if (/(משחק|ספורט|כדורסל)/.test(text)) {
    return { type: 'sport', title: /משחק/.test(text) ? 'משחק' : 'משחק/ספורט' };
  }
  if (/ריקוד/.test(text)) {
    return { type: 'dance', title: 'ריקוד' };
  }
  if (/(שיעור|תגבור|אנגלית|חשבון)/.test(text)) {
    return { type: 'lesson', title: 'שיעור/תגבור' };
  }
  if (/(כלב|ג׳וני|ג'וני)/.test(text)) {
    return { type: 'dog', title: 'הורדת ג׳וני' };
  }
  return { type: 'lesson', title: 'פעילות' };
};

const stripTitleBidi = (title: string) =>
  title.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\u00a0/g, ' ');

const isGenericPailutTitle = (title: string) => {
  const t = stripTitleBidi(title).trim();
  if (t === 'פעילות') {
    return true;
  }
  return /^פעילות\s*[\(（]/u.test(t);
};

/** "פעילות" גנרית — רמזים מאותה שורה בלבד; לא מהלוז המלא (מילת "משחק" משורה אחרת הייתה מזהמת הכל). */
const upgradeGenericBulkTitle = (
  title: string,
  type: EventType,
  contextLine: string,
  scheduleFullText = '',
): { title: string; type: EventType } => {
  if (!isGenericPailutTitle(title)) {
    return { title, type };
  }
  const lineCtx = `${contextLine}\n${title}`;
  const broadCtx = `${scheduleFullText}\n${contextLine}\n${title}`;
  if (
    /(שיעור|אנגלית|תגבור|מבחן|Karl|Rachel|מורה|ריקוד|מוזיק|התור של ג|ג׳וני|ג'וני)/i.test(
      broadCtx,
    )
  ) {
    return { title, type };
  }
  if (/(משחק|בוגרות|משחקי|צפייה)/i.test(lineCtx)) {
    return {
      title: title.replace(/^([\s\u200e\u200f]*)פעילות/u, '$1משחק'),
      type: 'sport',
    };
  }
  return {
    title: title.replace(/^([\s\u200e\u200f]*)פעילות/u, '$1אימון כדורסל'),
    type: 'sport',
  };
};

const getDayIndexFromText = (text: string): number | null => {
  const dayMatchers: Array<{ regex: RegExp; dayIndex: number }> = [
    { regex: /(?:^|\s|ב)ראשון(?:\s|$)/, dayIndex: 0 },
    { regex: /(?:^|\s|ב)שני(?:\s|$)/, dayIndex: 1 },
    { regex: /(?:^|\s|ב)שלישי(?:\s|$)/, dayIndex: 2 },
    { regex: /(?:^|\s|ב)רביעי(?:\s|$)/, dayIndex: 3 },
    { regex: /(?:^|\s|ב)חמישי(?:\s|$)/, dayIndex: 4 },
    { regex: /(?:^|\s|ב)שישי(?:\s|$)/, dayIndex: 5 },
    { regex: /(?:^|\s|ב)שבת(?:\s|$)/, dayIndex: 6 },
    { regex: /\bSunday\b/i, dayIndex: 0 },
    { regex: /\bMonday\b/i, dayIndex: 1 },
    { regex: /\bTuesday\b/i, dayIndex: 2 },
    { regex: /\bWednesday\b/i, dayIndex: 3 },
    { regex: /\bThursday\b/i, dayIndex: 4 },
    { regex: /\bFriday\b/i, dayIndex: 5 },
    { regex: /\bSaturday\b/i, dayIndex: 6 },
  ];

  for (const item of dayMatchers) {
    if (item.regex.test(text)) {
      return item.dayIndex;
    }
  }

  return null;
};

const normalizeChildKey = (value: string): BaseChildKey | null => resolveMemberKey(value);

/** RTL marks / NBSP from paste can break strict equality — still map to a child for save + summary. */
const coerceBaseChildKey = (value: string): BaseChildKey => {
  const cleaned = value
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\u00a0/g, ' ')
    .trim();
  return normalizeChildKey(cleaned) ?? cleaned ?? defaultChildKeyValue();
};

const normalizeAiEventForImport = (ev: AiEvent, scheduleFullText = ''): AiEvent => {
  const child = coerceBaseChildKey(String(ev.child ?? ''));
  const u = upgradeGenericBulkTitle(ev.title, ev.type, ev.title, scheduleFullText);
  return { ...ev, child, title: u.title, type: u.type };
};

const normalizeTitleDedupKey = (title: string) =>
  stripTitleBidi(title)
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

const dedupeAiEvents = (events: AiEvent[]): AiEvent[] => {
  const seen = new Set<string>();
  const out: AiEvent[] = [];
  for (const e of events) {
    const k = `${e.dayIndex}|${normalizeTimeForPicker(e.time)}|${coerceBaseChildKey(String(e.child))}|${normalizeTitleDedupKey(e.title || '')}`;
    if (seen.has(k)) {
      continue;
    }
    seen.add(k);
    out.push(e);
  }
  return out;
};

const MENTIONS_CHILD_IN_SCHEDULE_TEXT = () => new RegExp(`(${memberAliasPattern()})`, 'i');

const isGenericTrainingTitle = (title: string) => {
  const t = title.trim();
  if (t === 'אימון') {
    return true;
  }
  if (!/^אימון\s*\(/u.test(t)) {
    return false;
  }
  return !/(כדורסל|שחייה|כושר|ריקוד|משחק|אולם|ספורט|בריכה|מצוינות)/i.test(t);
};

const buildScheduleClarification = (
  text: string,
  headerChild: BaseChildKey | null,
  events: AiEvent[],
): { questions: string[]; needsWho: boolean; needsWhat: boolean } => {
  const resolvedHeader = headerChild ?? inferScheduleHeaderChild(text);
  const needsWho = !resolvedHeader && !MENTIONS_CHILD_IN_SCHEDULE_TEXT().test(text);
  const sportHintInText = /(כדורסל|שחייה|כושר|ריקוד|משחק|אולם|ספורט|בריכה|מצוינות)/i.test(text);
  const needsWhat =
    events.some((e) => isGenericTrainingTitle(e.title || '')) && !sportHintInText;
  const questions: string[] = [];
  if (needsWho) {
    questions.push(`למי לשייך את המשימות? (כתבי למשל: ${childDisplayNamesList().join(', ')})`);
  }
  if (needsWhat) {
    questions.push('על איזו פעילות מדובר? (למשל: כדורסל, שחייה, כושר...)');
  }
  return { questions, needsWho, needsWhat };
};

const parseClarificationReply = (reply: string): { child: BaseChildKey | null; activityNote: string | null } => {
  const raw = reply.trim();
  if (!raw) {
    return { child: null, activityNote: null };
  }
  const childMatch = raw.match(new RegExp(`(${memberAliasPattern()})`, 'i'));
  const child = childMatch ? normalizeChildKey(childMatch[1]) : null;
  const rest = raw
    .replace(new RegExp(`(${memberAliasPattern()})`, 'gi'), ' ')
    .replace(/[,;،]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const activityNote = rest.length > 0 ? rest : null;
  return { child, activityNote };
};

const applyChildToDraftEvents = (events: AiEvent[], child: BaseChildKey): AiEvent[] =>
  events.map((e) => ({ ...e, child }));

const applyActivityDetailToDraftEvents = (events: AiEvent[], detail: string): AiEvent[] => {
  const d = detail.replace(/^אימון\s*/i, '').trim();
  if (!d) {
    return events;
  }
  return events.map((e) => {
    const t = (e.title || '').trim();
    if (t === 'אימון') {
      return { ...e, title: `אימון ${d}`, type: 'sport' as EventType };
    }
    if (/^אימון\s*\(/u.test(t) && !/(כדורסל|שחייה|כושר|ריקוד|משחק|אולם|ספורט|בריכה)/i.test(t)) {
      return { ...e, title: t.replace(/^אימון/u, `אימון ${d}`), type: 'sport' as EventType };
    }
    return e;
  });
};

/** Generous enough for a serverless cold start + DB connect, short enough to never hang forever. */
const SCHEDULE_FETCH_TIMEOUT_MS = 12000;
const SCHEDULE_IDB_NAME = 'family-scheduler';
const SCHEDULE_IDB_STORE = 'kv';

const openScheduleCacheDb = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(SCHEDULE_IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SCHEDULE_IDB_STORE)) {
        db.createObjectStore(SCHEDULE_IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
};

const writeScheduleCacheCopy = (raw: string) => {
  void openScheduleCacheDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(SCHEDULE_IDB_STORE, 'readwrite');
      tx.objectStore(SCHEDULE_IDB_STORE).put(raw, SCHEDULER_STORAGE_KEY);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
    }
  });
};

const readScheduleCacheCopy = async (): Promise<string | null> => {
  const db = await openScheduleCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SCHEDULE_IDB_STORE, 'readonly');
      const request = tx.objectStore(SCHEDULE_IDB_STORE).get(SCHEDULER_STORAGE_KEY);
      request.onsuccess = () => {
        db.close();
        resolve(typeof request.result === 'string' ? request.result : null);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
};

const normalizeChildForSave = (value: string): ChildKey => {
  const trimmed = value.trim();
  if (isAllowedScheduleChild(trimmed)) {
    return resolveMemberKey(trimmed) ?? trimmed;
  }
  return defaultChildKeyValue();
};

const normalizeChildFilterValue = (value: unknown): 'all' | BaseChildKey => {
  if (typeof value !== 'string') return 'all';
  return resolveMemberKey(value) ?? 'all';
};

const detectChildFromText = (text: string): BaseChildKey | null => {
  const match = text.match(new RegExp(`(${memberAliasPattern()})`, 'i'));
  if (match) {
    return normalizeChildKey(match[1]);
  }

  if (/בית\s*דני/i.test(text)) {
    return 'amit';
  }

  if (/(אולם|אימון\s*כדורסל)/i.test(text)) {
    return 'ravid';
  }

  return null;
};

/** מרכאות/גרשיים עבריים (U+05F4) ומירכאות "חכמות" — בלי זה `לו״ז` מהמקלדת לא נתפס כ-`לו"ז`. */
const normalizeScheduleHeaderQuotes = (s: string) =>
  s
    .replace(/\u05F4/g, '"')
    .replace(/\u05F3/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033\u00AB\u00BB]/g, '"');

/** "הלוז הזה הוא של עמית" / "לו״ז של רביד" וכו׳ — שיוך ברירת מחדל לכל השורות בטקסט */
const detectDefaultChildFromScheduleHeader = (text: string): BaseChildKey | null => {
  const head = normalizeScheduleHeaderQuotes(text.slice(0, 1200));
  if (
    /הלוז\s+(?:הזה\s+|השבועי\s+)?(?:הוא\s+)?של\s*עמית|הלוז\s+[^.\n]{0,100}\bשל\s*עמית|לעמית\b|עמית\s+לשבוע|לו["׳']?ז\s+של\s*עמית|לו["׳']?ז\s+עמית\b|לוז\s+עמית\b|for\s*amit\b/i.test(
      head,
    )
  ) {
    return 'amit';
  }
  if (/של\s*אלין|לאלין\b|לו["׳']?ז\s+של\s*אלין|לו["׳']?ז\s+אלין\b|לוז\s+אלין\b|for\s*alin\b/i.test(head)) {
    return 'alin';
  }
  if (
    /לו["׳']?ז\s+ל\s*רביד|לו["׳']?ז\s+לרביד|לו["׳']?ז\s+רביד\b|לוז\s+רביד\b|לרביד\s+לשבוע|של\s*רביד|לרביד(?:\s|$|[,:.\u05BE])|לו["׳']?ז\s+של\s*רביד|לוז\s+של\s*רביד|הלוז\s+של\s*רביד|for\s*ravid\b/i.test(
      head,
    )
  ) {
    return 'ravid';
  }
  for (const member of familyMembersList()) {
    const name = escapeRegExp(member.name);
    const key = escapeRegExp(member.key);
    if (
      new RegExp(
        `של\\s*${name}|ל${name}\\b|${name}\\s+לשבוע|לו["׳']?ז\\s+של\\s*${name}|לו["׳']?ז\\s+${name}\\b|לוז\\s+${name}\\b|for\\s*${key}\\b`,
        'i',
      ).test(head)
    ) {
      return member.key;
    }
  }
  return null;
};

/**
 * גיבוי לזיהוי כותרת לו"ז — חיפוש גמיש בטקסט (בלי ^), תווי כיווניות, מקף בין לו ל-ז.
 * בלי זה שורות בלי "אולם" נופלות לעמית למרות "לו"ז רביד" בראש.
 */
const inferScheduleHeaderChild = (text: string): BaseChildKey | null => {
  let head = normalizeScheduleHeaderQuotes(text.slice(0, 2200));
  head = head.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  const patterns = [
    new RegExp(`לו\\s*["׳'\\u05F3\\u05F4]?\\s*ז\\s+ל\\s*(${memberAliasPattern()})\\b`, 'i'),
    new RegExp(`לו\\s*["׳'\\u05F3\\u05F4]?\\s*ז\\s+(${memberAliasPattern()})\\b`, 'i'),
    new RegExp(`לוז\\s+(${memberAliasPattern()})\\b`, 'i'),
    new RegExp(`לו\\s*ז\\s+(${memberAliasPattern()})\\b`, 'i'),
  ];
  for (const p of patterns) {
    const m = head.match(p);
    if (m) {
      const c = normalizeChildKey(m[1]);
      if (c) {
        return c;
      }
    }
  }
  /** שורת פתיחה חופשית: "רביד לשבוע", "לרביד לשבוע", לו"ז … רביד באותה שורה וכו'. */
  if (
    /(?:לו\s*["׳'\u05F3\u05F4]?\s*ז|לוז)\s+[^\n]{0,48}\bרביד\b/i.test(head) ||
    /\bלרביד\s+לשבוע/i.test(head) ||
    /\bרביד\s+לשבוע/i.test(head)
  ) {
    return 'ravid';
  }
  if (
    /(?:לו\s*["׳'\u05F3\u05F4]?\s*ז|לוז)\s+[^\n]{0,48}\bעמית\b/i.test(head) ||
    /\bעמית\s+לשבוע/i.test(head)
  ) {
    return 'amit';
  }
  if (/(?:לו\s*["׳'\u05F3\u05F4]?\s*ז|לוז)\s+[^\n]{0,48}\bאלין\b/i.test(head) || /\bאלין\s+לשבוע/i.test(head)) {
    return 'alin';
  }
  for (const member of familyMembersList()) {
    const name = escapeRegExp(member.name);
    if (
      new RegExp(`(?:לו\\s*["׳'\\u05F3\\u05F4]?\\s*ז|לוז)\\s+[^\\n]{0,48}${name}`, 'i').test(head) ||
      new RegExp(`ל${name}\\s+לשבוע`, 'i').test(head) ||
      new RegExp(`${name}\\s+לשבוע`, 'i').test(head)
    ) {
      return member.key;
    }
  }
  return null;
};

/** קודם תבניות מפורשות (לו"ז X) — אחרת תבניות רחבות של "עמית" ב-detectDefault עלולות לנצח בטעות לפני רביד. */
const resolveScheduleHeaderChild = (text: string): BaseChildKey | null =>
  inferScheduleHeaderChild(text) ?? detectDefaultChildFromScheduleHeader(text);

/** משימה חוזרת — לפי מילות מפתח בצ'אט (מקומי) או מודל (Gemini). */
const RECURRING_SCHEDULE_HINT =
  /(?:משימה\s*)?קבוע|משימה\s+קבועה|כל\s+שבוע|חוזרת|שבועית|פעילות\s+שבועית|weekly|recurring/i;

const inferRecurringFromScheduleText = (fullText: string, lineText: string): boolean =>
  RECURRING_SCHEDULE_HINT.test(lineText.trim()) || RECURRING_SCHEDULE_HINT.test(fullText);

const minutesFromClock = (value: string) => {
  const normalized = normalizeClock(value);
  if (!normalized) {
    return Number.MAX_SAFE_INTEGER;
  }
  const [hours, minutes] = normalized.split(':').map(Number);
  return hours * 60 + minutes;
};

const sortTimesChronologically = (times: string[]): string[] =>
  [...times].sort((a, b) => minutesFromClock(a) - minutesFromClock(b));

const compareScheduleApiEventsByDateTime = (a: ScheduleApiEvent, b: ScheduleApiEvent) => {
  const da = parseEventDateKey(a.date);
  const db = parseEventDateKey(b.date);
  if (!da && !db) {
    return 0;
  }
  if (!da) {
    return 1;
  }
  if (!db) {
    return -1;
  }
  const c = da.getTime() - db.getTime();
  if (c !== 0) {
    return c;
  }
  return minutesFromClock(a.time) - minutesFromClock(b.time);
};

/** שעת אירוע עיקרי לעומת שעת הסעה (שתי שעות באותה שורה — המשחק/אירוע הוא בדרך כלל המאוחרת) */
const pickMainTimeAndShuttle = (line: string): { mainTime: string | null; shuttleTime: string | null } => {
  const shuttleMatch = line.match(/(?:הסעה|יציאה|יוצאת|מבית\s*דני)[^.]*?(\d{1,2}:\d{2}|\d{3,4})/);
  const shuttleTime = shuttleMatch ? normalizeLooseClock(shuttleMatch[1]) : null;
  const allTimes = extractTimesFromLine(line);
  if (!allTimes.length) {
    return { mainTime: null, shuttleTime };
  }
  if (allTimes.length === 1) {
    return { mainTime: allTimes[0]!, shuttleTime };
  }
  const withoutShuttle = shuttleTime ? allTimes.filter((t) => t !== shuttleTime) : allTimes;
  const pool = withoutShuttle.length ? withoutShuttle : allTimes;
  const mainTime = [...pool].sort((a, b) => minutesFromClock(b) - minutesFromClock(a))[0]!;
  return { mainTime, shuttleTime };
};

/** When users paste a whole paragraph, split before Hebrew day rows so one regex match ≠ wrong day + wrong time. */
const insertBulkScheduleLineBreaks = (raw: string): string => {
  let t = raw.trim();
  t = t.replace(
    /\s+(?=(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?:\s*[–—]|\s+יום\s))/g,
    '\n',
  );
  t = t.replace(
    /([^\n])\s+(?=(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s+\d{1,2}[:：]\d{2})/g,
    '$1\n',
  );
  t = t.replace(
    /([^\n])\s+(?=(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s+\d{3,4}(?:\s|$|[,\u0590-\u05FF]))/g,
    '$1\n',
  );
  /** "שני 17 עד 1830" — שעה דו-ספרתית בלי נקודתיים (לא היה מפוצל קודם). */
  t = t.replace(
    /([^\n])\s+(?=(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s+\d{1,2}\s+עד\b)/g,
    '$1\n',
  );
  /** "שישי 16 עד 1730" — שעה דו-ספרתית ואז עד (בלי רווח לפני עד אחרי מספר 4 ספרות). */
  t = t.replace(
    /([^\n])\s+(?=(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s+\d{1,2}\s+עד\s+\d)/g,
    '$1\n',
  );
  return t;
};

const parseComplexWhatsAppMessage = (
  text: string,
  weekStart: Date,
  defaultChildFromHeader: BaseChildKey | null = null,
): { targetWeekStart: Date; events: AiEvent[] } | null => {
  if (!text.trim()) {
    return null;
  }

  const headerRange = parseHebrewScheduleRange(text);
  const weekAnchor = headerRange ? weekStartDateForRange(headerRange) : getWeekStart(weekStart);
  const isoForScheduleDay = (dayIndex: number, hasToday = false): string => {
    if (hasToday) return toIsoDate(new Date());
    if (headerRange) {
      const inRange = dateForWeekdayInRange(headerRange, dayIndex);
      if (inRange) return inRange;
    }
    return toIsoDate(addDays(weekAnchor, dayIndex));
  };

  try {
    const weekly = parseWeeklyScheduleMessage(text, { viewedWeekStart: weekStart });
    const weeklyHasMatch = Boolean(
      weekly && weekly.events.some((event) => event.type === 'game' || event.notes),
    );
    if (weekly && weekly.events.length > 0 && (headerRange || weeklyHasMatch)) {
      const coachChild = weekly.assigneeName ? normalizeChildKey(weekly.assigneeName) : null;
      const headerChild =
        coachChild ??
        weekly.assigneeName ??
        defaultChildFromHeader ??
        inferScheduleHeaderChild(text) ??
        detectChildFromText(text) ??
        defaultChildKeyValue();
      return {
        targetWeekStart: weekAnchor,
        events: weekly.events.map((event) => ({
          dayIndex: event.dayIndex,
          date: event.date,
          time: event.time,
          child: headerChild,
          title: event.title,
          type: event.type,
          notes: event.notes ?? undefined,
          recurringWeekly: false,
        })),
      };
    }
  } catch (error) {
    console.error('[schedule] weekly range parse failed', error);
  }

  const parseBulkScheduleLines = (
    rawText: string,
    headerChild: BaseChildKey | null,
  ): { targetWeekStart: Date; events: AiEvent[] } | null => {
    const effectiveHeaderChild = inferScheduleHeaderChild(rawText) ?? headerChild;
    const targetWeekStart = weekAnchor;
    const lines = insertBulkScheduleLineBreaks(rawText)
      .split(/\r?\n|•|\u2022|\||;/)
      .map((line) => line.trim())
      .filter(Boolean);

    const events: AiEvent[] = [];
    const seen = new Set<string>();

    /** Times: 18:30, 1830, or "17 עד 1830" (first segment after the weekday is the slot start). */
    const hebrewDayTimePair =
      /(?:^|\s)(?:יום\s+)?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s*[^\d]*?(\d{1,2}:\d{2}|\d{4}|\d{1,2}(?=\s*(?:עד|עד־|עד-|־|–|—)))/g;
    const englishDayTimePair =
      /(?:^|\s)(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\s*[^\d]*(\d{1,2}:\d{2}|\d{3,4})/gi;
    const dayToIndex: Record<string, number> = {
      ראשון: 0,
      שני: 1,
      שלישי: 2,
      רביעי: 3,
      חמישי: 4,
      שישי: 5,
      שבת: 6,
      sunday: 0,
      monday: 1,
      tuesday: 2,
      wednesday: 3,
      thursday: 4,
      friday: 5,
      saturday: 6,
    };

    const resolveBulkDayIndex = (dayWord: string): number | null => {
      const w = dayWord.trim();
      if (Object.prototype.hasOwnProperty.call(dayToIndex, w)) {
        return dayToIndex[w];
      }
      const lower = w.toLowerCase();
      return Object.prototype.hasOwnProperty.call(dayToIndex, lower) ? dayToIndex[lower] : null;
    };

    for (const rawLine of lines) {
      const line = rawLine.replace(/\.+$/u, '').trim();
      if (/^שבת\s+שלום\b/i.test(line) || /^שלום\s*$/i.test(line)) {
        continue;
      }

      if (getDayIndexFromText(line) !== null && !/\d/.test(line) && /יום הזיכרון|יום העצמאות/.test(line)) {
        continue;
      }

      /** If the line has Hebrew day names, ignore English day+time pairs — otherwise "Sunday" matches 16:45 and duplicates ראשון 18:00. */
      const lineHasHebrewWeekday =
        /(?:^|\s)(?:יום\s+)?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?=\s|$|[–—:])/u.test(line);
      const pairMatches = lineHasHebrewWeekday
        ? [...line.matchAll(hebrewDayTimePair)]
        : [...line.matchAll(hebrewDayTimePair), ...line.matchAll(englishDayTimePair)];
      let addedFromDayTimePairs = 0;
      if (pairMatches.length > 0) {
        for (const pairMatch of pairMatches) {
          const dayWord = (pairMatch[1] || '').trim();
          const dayIndex = resolveBulkDayIndex(dayWord);
          const timeFromPair = normalizeLooseClock((pairMatch[2] || '').trim());
          if (dayIndex === null || !timeFromPair) {
            continue;
          }

          const sliceStart = typeof pairMatch.index === 'number' ? pairMatch.index : 0;
          const lineFromMatch = line.slice(sliceStart);
          const { shuttleTime } = pickMainTimeAndShuttle(lineFromMatch);
          const mainTime = timeFromPair;

          const { type, title: baseTitle } = detectTypeAndTitle(lineFromMatch);
          const narrative = stripBulkScheduleLineDescription(lineFromMatch);
          let resolvedTitle =
            narrative.length >= 8
              ? narrative
              : baseTitle;
          resolvedTitle =
            shuttleTime && shuttleTime !== mainTime
              ? `${resolvedTitle} — הסעה יוצאת ${shuttleTime}`
              : resolvedTitle;
          const rangeTimes = sortTimesChronologically(extractTimesFromLine(lineFromMatch));
          if (rangeTimes.length >= 2 && /עד|[-–—]\s*\d/.test(lineFromMatch)) {
            resolvedTitle = `${resolvedTitle} (${rangeTimes[0]}–${rangeTimes[rangeTimes.length - 1]})`;
          }
          const child =
            effectiveHeaderChild ??
            detectChildFromText(lineFromMatch) ??
            detectChildFromText(line) ??
            defaultChildKeyValue();

          const key = `${dayIndex}|${mainTime}|${resolvedTitle}|${child}`;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);

          events.push({
            dayIndex,
            date: isoForScheduleDay(dayIndex),
            time: mainTime,
            child,
            title: resolvedTitle,
            type,
            recurringWeekly: inferRecurringFromScheduleText(rawText, lineFromMatch),
          });
          addedFromDayTimePairs += 1;
        }

        if (addedFromDayTimePairs > 0) {
          continue;
        }
      }

      const dayIndex = getDayIndexFromText(line);
      const ranged = leadingClockRange(line);
      const picked = pickMainTimeAndShuttle(line);
      const mainTime = ranged?.start ?? picked.mainTime;
      const shuttleTime = picked.shuttleTime;
      if (dayIndex === null || !mainTime) {
        continue;
      }

      const { type, title: baseTitle } = detectTypeAndTitle(line);
      const narrativeB = stripBulkScheduleLineDescription(line);
      let resolvedTitle =
        narrativeB.length >= 8
          ? narrativeB
          : baseTitle;
      resolvedTitle =
        shuttleTime && mainTime !== shuttleTime
          ? `${resolvedTitle} — הסעה יוצאת ${shuttleTime}`
          : resolvedTitle;
      const rangeTimesB = sortTimesChronologically(extractTimesFromLine(line));
      if (rangeTimesB.length >= 2 && /עד|[-–—]\s*\d/.test(line)) {
        resolvedTitle = `${resolvedTitle} (${rangeTimesB[0]}–${rangeTimesB[rangeTimesB.length - 1]})`;
      }

      const child = effectiveHeaderChild ?? detectChildFromText(line) ?? defaultChildKeyValue();

      const key = `${dayIndex}|${mainTime}|${resolvedTitle}|${child}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      events.push({
        dayIndex,
        date: isoForScheduleDay(dayIndex),
        time: mainTime,
        child,
        title: resolvedTitle,
        type,
        recurringWeekly: inferRecurringFromScheduleText(rawText, line),
      });
    }

    if (events.length < 1) {
      return null;
    }

    return { targetWeekStart, events };
  };

  const bulkResult = parseBulkScheduleLines(text, defaultChildFromHeader);
  if (bulkResult) {
    return bulkResult;
  }

  const globalChild =
    defaultChildFromHeader ||
    inferScheduleHeaderChild(text) ||
    detectChildFromText(text) ||
    (/בית\s*דני/.test(text) ? 'amit' : null);
  const expandedText = text
    .replace(/(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)\s*[-:]/g, '\n$1 -')
    .replace(/(?:^|\s)(יום\s+[א-ת"׳']+)\s*[-:]/g, '\n$1 -');

  const lines = expandedText
    .split(/\r?\n|•|\u2022|\||;/)
    .map((line) => line.trim())
    .filter(Boolean);

  let currentDayIndex: number | null = null;
  const events: AiEvent[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const hasToday = line.includes('היום');
    const explicitDay = getDayIndexFromText(line);

    if (explicitDay !== null && !/\d/.test(line) && /יום הזיכרון|יום העצמאות/.test(line)) {
      continue;
    }

    if (hasToday) {
      currentDayIndex = new Date().getDay();
    } else if (explicitDay !== null) {
      currentDayIndex = explicitDay;
    }

    if (currentDayIndex === null) {
      continue;
    }

    const ranged = leadingClockRange(line);
    const picked = pickMainTimeAndShuttle(line);
    const chosenTime = ranged?.start ?? picked.mainTime;
    const shuttleTime = picked.shuttleTime;

    if (!chosenTime) {
      continue;
    }

    const inferredChild = detectChildFromText(line) || (/בית\s*דני/.test(line) ? 'amit' : null) || globalChild;
    if (!inferredChild) {
      continue;
    }

    const { type, title } = detectTypeAndTitle(line);
    const description =
      shuttleTime && shuttleTime !== chosenTime
        ? `${title} — הסעה יוצאת ${shuttleTime}`
        : title;

    const key = `${currentDayIndex}|${chosenTime}|${inferredChild}|${type}|${description}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    events.push({
      dayIndex: currentDayIndex,
      date: isoForScheduleDay(currentDayIndex, hasToday),
      time: chosenTime,
      child: inferredChild,
      title: description,
      type,
      recurringWeekly: inferRecurringFromScheduleText(text, line),
    });
  }

  if (!events.length) {
    return null;
  }

  const firstEventDate = events[0]?.date ? parseEventDateKey(events[0].date) : null;
  const targetWeekStart = firstEventDate
    ? getWeekStart(firstEventDate)
    : (text.includes('היום') ? getWeekStart(new Date()) : weekAnchor);
  return { targetWeekStart, events };
};

const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

const fileToGenerativePart = async (file: File) => {
  const base64Data = await fileToBase64(file);
  const safeMimeType = file.type && file.type.startsWith('image/') ? file.type : 'image/png';
  return {
    inlineData: {
      mimeType: safeMimeType,
      data: base64Data,
    },
  };
};

const getEnglishOcrFallbackEvents = (): AiEvent[] => [
  { dayIndex: 1, time: '15:00', child: 'amit', title: 'שיעור אנגלית — Karl', type: 'lesson' },
  { dayIndex: 2, time: '15:00', child: 'alin', title: 'שיעור אנגלית — Rachel (מבחן רמה)', type: 'lesson' },
  { dayIndex: 4, time: '14:00', child: 'amit', title: 'שיעור אנגלית — Karl', type: 'lesson' },
];

const createEmptyWeekDays = (weekStart: Date): DaySchedule[] =>
  dayNames.map((dayName, idx) => {
    const date = addDays(weekStart, idx);
    return {
      date: toDisplayDate(date),
      dayName,
      isoDate: toIsoDate(date),
      events: [],
    };
  });

const normalizePersistedState = (
  payload: PersistedStatePayload | null | undefined,
  fallbackWeekStart: Date
) => {
  const safeWeekStart = getWeekStart(fallbackWeekStart);

  const safeWeeksData = {
    [toIsoDate(safeWeekStart)]: createEmptyWeekDays(safeWeekStart),
  };

  const storedWeeks = normalizeWeekEventsWithDate(payload?.weeksData);
  if (!storedWeeks[toIsoDate(safeWeekStart)]) {
    storedWeeks[toIsoDate(safeWeekStart)] = safeWeeksData[toIsoDate(safeWeekStart)];
  }

  return {
    weekStart: safeWeekStart,
    // Recurring templates are rebuilt from the database. The cached week still shows the last events seen.
    recurringTemplates: [] as RecurringTemplate[],
    weeksData: storedWeeks,
  };
};

const createEvent = (payload: Omit<SchedulerEvent, 'id'>): SchedulerEvent => ({
  id: generateId(),
  ...payload,
});

type JohnnySlot = 'morning' | 'afternoon' | 'evening';

const johnnySlotFromTime = (time: string): JohnnySlot => {
  const normalized = normalizeTimeForPicker(time);
  if (normalized < '12:00') return 'morning';
  if (normalized < '17:00') return 'afternoon';
  return 'evening';
};

/** Stable id per week + day + slot so re-renders never stack chores. */
const johnnyStableEventId = (weekStart: Date, dayIndex: number, time: string): string => {
  const weekKey = toIsoDate(weekStart);
  const slot = johnnySlotFromTime(time);
  return `johnny-${weekKey}-${dayIndex}-${slot}`;
};

/** Current id plus legacy `johnny-{week}-{day}-{HHMM}` rows already in the DB. */
const johnnyIdAliases = (weekStart: Date, dayIndex: number, time: string): string[] => {
  const weekKey = toIsoDate(weekStart);
  const slot = johnnySlotFromTime(time);
  const t = normalizeTimeForPicker(time).replace(':', '');
  return [
    `johnny-${weekKey}-${dayIndex}-${slot}`,
    `johnny-${weekKey}-${dayIndex}-${slot}-${t}`,
    `johnny-${weekKey}-${dayIndex}-${t}`,
  ];
};

const isJohnnyStableId = (id: string | undefined) => typeof id === 'string' && id.startsWith('johnny-');

const clampDayIndex = (value: unknown): number | null => {
  const dayIndex = Number(value);
  return Number.isInteger(dayIndex) && dayIndex >= 0 && dayIndex <= 6 ? dayIndex : null;
};

/** Persisted row title so refetch hides built-in Johnny slots after delete (see upsertJohnnyTombstone). */
const JOHNNY_SUPPRESSED_TITLE = '__JOHNNY_SUPPRESSED__';

/** Event start (local date + time) is still in the future — not "calendar day >= today" only. */
const isScheduleEventUpcoming = (event: ScheduleApiEvent, now: Date): boolean => {
  if (!event?.date || event.title === JOHNNY_SUPPRESSED_TITLE) {
    return false;
  }
  if (event.completed) {
    return false;
  }
  const d = parseEventDateKey(event.date);
  if (!d) {
    return false;
  }
  const t = normalizeTimeForPicker(event.time);
  const match = t.match(/^(\d{1,2}):(\d{2})$/);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (match) {
    at.setHours(Number(match[1]), Number(match[2]), 0, 0);
  } else {
    at.setHours(23, 59, 59, 999);
  }
  return at.getTime() >= now.getTime();
};

/** For list UI: whether the scheduled start is before now (ignores `completed`). */
const isEventStartInPast = (event: ScheduleApiEvent, now: Date): boolean => {
  if (!event?.date) {
    return true;
  }
  const d = parseEventDateKey(event.date);
  if (!d) {
    return true;
  }
  const t = normalizeTimeForPicker(event.time);
  const match = t.match(/^(\d{1,2}):(\d{2})$/);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (match) {
    at.setHours(Number(match[1]), Number(match[2]), 0, 0);
  } else {
    at.setHours(23, 59, 59, 999);
  }
  return at.getTime() < now.getTime();
};

const isJohnnyScheduleTitle = (title: string) => /ג׳וני|ג'וני/i.test(`${title}`);

const isJohnnyEventLike = (event: { type?: string; title?: string }) =>
  String(event.type || '').toLowerCase() === 'dog' || isJohnnyScheduleTitle(String(event.title || ''));

/** Keep at most one Johnny walk per slot (morning / afternoon / evening) on a day. */
const dedupeJohnnyEventsForDay = (events: SchedulerEvent[]): SchedulerEvent[] => {
  const keptSlot = new Map<JohnnySlot, number>();
  const out: SchedulerEvent[] = [];
  for (const event of events) {
    if (!isJohnnyScheduleTitle(String(event.title || ''))) {
      out.push(event);
      continue;
    }
    const slot = johnnySlotFromTime(event.time);
    const existingIndex = keptSlot.get(slot);
    if (existingIndex == null) {
      keptSlot.set(slot, out.length);
      out.push(event);
      continue;
    }
    const existing = out[existingIndex];
    const preferNew = isJohnnyStableId(event.id) && !isJohnnyStableId(existing.id);
    if (preferNew) {
      out[existingIndex] = event;
    }
  }
  return out;
};

const isSwapChild = (value: string): boolean => isChildMemberKey(value);

/** Saturday rule: ravid never walks Johnny on Saturday morning. */
const isRavidSaturdayMorning = (dayIndex: number, time: string, child: string) =>
  dayIndex === 6 && child === 'ravid' && normalizeTimeForPicker(time) < '12:00';

const createJohnnyEvent = (weekStart: Date, dayIndex: number, base: Omit<SchedulerEvent, 'id'>): SchedulerEvent => ({
  ...createEvent(base),
  id: johnnyStableEventId(weekStart, dayIndex, base.time),
});

const statusPillClassName = "text-[10px] font-bold px-2 py-0.5 rounded-full border";

const resolveTargetWeekStartFromEvents = (events: AiEvent[], fallbackWeekStart: Date) => {
  const firstValidDate = events
    .map((event) => (event.date ? parseEventDateKey(event.date) : null))
    .find((date): date is Date => Boolean(date && !Number.isNaN(date.getTime())));

  return firstValidDate ? getWeekStart(firstValidDate) : getWeekStart(fallbackWeekStart);
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const normalizeTypeForStorage = (eventType: string, title: string) => normalizeTaskType(eventType, title);

const clockMinutes = (value?: string) => {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
};

const eventsOverlapInTime = (
  left: { time: string; endTime?: string },
  right: { time: string; endTime?: string },
) => {
  const leftStart = clockMinutes(left.time);
  const rightStart = clockMinutes(right.time);
  if (leftStart == null || rightStart == null) return false;
  const leftEnd = clockMinutes(left.endTime) ?? leftStart + 30;
  const rightEnd = clockMinutes(right.endTime) ?? rightStart + 30;
  return leftStart < rightEnd && rightStart < leftEnd;
};

const getDefaultTitleFromType = (eventType: string) => {
  const normalized = eventType.trim().toLowerCase();
  if (normalized === 'game') return 'משחק';
  if (normalized === 'sport') return 'כדורסל';
  if (normalized === 'gym' || normalized === 'sport') return 'אימון';
  if (normalized === 'lesson') return 'שיעור';
  if (normalized === 'dance') return 'ריקוד';
  if (normalized === 'dog') return 'טיפול בכלב';
  if (normalized === 'tutoring') return 'תגבור';
  if (normalized === 'other') return 'אחר';
  return eventType.trim();
};

const formatSchedulePersistenceError = (error: unknown): string => {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('Missing database configuration')) {
    return 'אין חיבור למסד נתונים. בפיתוח מקומי: צרי קובץ .env.local בשורש הפרויקט והוסיפי SUPABASE_POSTGRES_URL או SUPABASE_DATABASE_URL (מומלץ), או POSTGRES_URL / DATABASE_URL, עם מחרוזת החיבור ל-Postgres, שמרי את הקובץ והפעילי מחדש את שרת הפיתוח (npm run dev).';
  }
  return 'שמירה לשרת נכשלה. נסי שוב.';
};

const getChildKeys = (key: ChildKey): BaseChildKey[] => getMemberKeysFromChildField(key);

const memberVisual = (key: string) => {
  const keys = getMemberKeysFromChildField(key);
  const base = baseChildrenConfigValue()[keys[0] ?? key];
  if (keys.length > 1) {
    const colors = keys.map((memberKey) => baseChildrenConfigValue()[memberKey]?.color ?? '');
    const hexes = colors.filter((color) => color.startsWith('#'));
    const color = hexes.length >= 2
      ? `linear-gradient(90deg, ${hexes[0]} 50%, ${hexes[1]} 50%)`
      : hexes[0] || 'bg-indigo-500';
    return {
      name: labelForMemberKey(key),
      color,
      iconColor: hexes[0] || 'text-indigo-600',
    };
  }
  return {
    name: labelForMemberKey(key),
    color: base?.color ?? 'bg-slate-400',
    iconColor: base?.iconColor ?? 'text-slate-500',
  };
};

const colorDotProps = (color: string, sizeClass: string) => {
  if (color.startsWith('#') || color.startsWith('linear-gradient')) {
    return { className: `${sizeClass} rounded-full`, style: { background: color } as React.CSSProperties };
  }
  return { className: `${sizeClass} rounded-full ${color}` };
};

const remoteLearningTemplates: RecurringTemplate[] = [
  {
    templateId: 'remote-learning-0-1200-amit-alin',
    dayIndex: 0,
    time: '12:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/85124349240#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-1-1000-amit-alin',
    dayIndex: 1,
    time: '10:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/6205065886?pwd=RmlLdazm4FYC2zaBsTA5q0QbRtX43K.1#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-1-1200-amit-alin',
    dayIndex: 1,
    time: '12:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/3055190951#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-2-1000-amit-alin',
    dayIndex: 2,
    time: '10:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/85124349240#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-2-1200-amit-alin',
    dayIndex: 2,
    time: '12:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/85124349240#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-3-1000-amit-alin',
    dayIndex: 3,
    time: '10:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/3055190951#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-3-1200-amit-alin',
    dayIndex: 3,
    time: '12:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/3055190951#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'remote-learning-4-1000-amit-alin',
    dayIndex: 4,
    time: '10:00',
    child: 'amit_alin',
    title: 'למידה מרחוק',
    zoomLink: 'https://edu-il.zoom.us/j/85124349240#success',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'english-1-1500-amit',
    dayIndex: 1,
    time: '15:00',
    child: 'amit',
    title: 'אנגלית',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'english-2-1900-alin',
    dayIndex: 2,
    time: '19:00',
    child: 'alin',
    title: 'אנגלית',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
  {
    templateId: 'english-4-1400-amit',
    dayIndex: 4,
    time: '14:00',
    child: 'amit',
    title: 'אנגלית',
    type: 'lesson',
    isRecurring: true,
    sendNotification: true,
    requireConfirmation: false,
  },
];

const mergeRecurringTemplatesWithDefaults = (templates: RecurringTemplate[]) => {
  const dedupeKey = (template: RecurringTemplate) => {
    const normalizedZoom = (template.zoomLink || '').trim();
    return `${template.dayIndex}|${normalizeTimeForPicker(template.time)}|${template.child}|${template.title.trim()}|${normalizedZoom}`;
  };

  const merged = [...templates];
  const existingKeys = new Set(templates.map(dedupeKey));
  remoteLearningTemplates.forEach((template) => {
    const key = dedupeKey(template);
    if (!existingKeys.has(key)) {
      merged.push(template);
      existingKeys.add(key);
    }
  });

  return merged;
};

/**
 * Saturday Johnny rotation. Walks are generated in code, not stored.
 *
 * Through Saturday 2026-12-05 the historical 2-week cycle stays anchored at
 * ROTATION_ANCHOR_WEEK_START, so those Saturdays are not rewritten.
 * From Saturday 2026-12-12 (SATURDAY_JOHNNY_CYCLE_START) the 6-week cycle
 * starts at index 0. Weeks since that Saturday's week-start are modulo 6,
 * with no end date. Ravid never walks Saturday morning. Each child is exempt
 * twice per cycle, and mornings alternate evenly between amit and alin.
 */
const ROTATION_ANCHOR_WEEK_START = '2026-02-15T00:00:00';
const SATURDAY_JOHNNY_CYCLE_START = '2026-12-12T00:00:00';
type SaturdayJohnnyAssignment = { morning: BaseChildKey; afternoon: BaseChildKey; free: BaseChildKey };
const LEGACY_SATURDAY_JOHNNY_CYCLE: SaturdayJohnnyAssignment[] = [
  { morning: 'amit', afternoon: 'alin', free: 'ravid' },
  { morning: 'alin', afternoon: 'ravid', free: 'amit' },
];
const SATURDAY_JOHNNY_CYCLE: SaturdayJohnnyAssignment[] = [
  { morning: 'amit', afternoon: 'alin', free: 'ravid' },
  { morning: 'alin', afternoon: 'ravid', free: 'amit' },
  { morning: 'amit', afternoon: 'ravid', free: 'alin' },
  { morning: 'alin', afternoon: 'amit', free: 'ravid' },
  { morning: 'alin', afternoon: 'ravid', free: 'amit' },
  { morning: 'amit', afternoon: 'ravid', free: 'alin' },
];

const saturdayCycleIndex = (diffWeeks: number, length: number) =>
  ((diffWeeks % length) + length) % length;

const saturdayWeeksSince = (weekStart: Date, anchor: Date) => {
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  // Math.round absorbs the 1-hour DST shift between local midnights.
  return Math.round((getWeekStart(weekStart).getTime() - getWeekStart(anchor).getTime()) / weekMs);
};

const getSaturdayJohnnyAssignment = (weekStart: Date): SaturdayJohnnyAssignment => {
  const diffWeeks = saturdayWeeksSince(weekStart, new Date(SATURDAY_JOHNNY_CYCLE_START));
  if (diffWeeks >= 0) {
    return SATURDAY_JOHNNY_CYCLE[saturdayCycleIndex(diffWeeks, SATURDAY_JOHNNY_CYCLE.length)];
  }
  const legacyDiff = saturdayWeeksSince(weekStart, new Date(ROTATION_ANCHOR_WEEK_START));
  return LEGACY_SATURDAY_JOHNNY_CYCLE[saturdayCycleIndex(legacyDiff, LEGACY_SATURDAY_JOHNNY_CYCLE.length)];
};

const JOHNNY_WEEKDAY_PLAN: Array<{ dayIndex: number; morning: BaseChildKey; afternoon: BaseChildKey }> = [
  { dayIndex: 0, morning: 'amit', afternoon: 'amit' },
  { dayIndex: 1, morning: 'alin', afternoon: 'ravid' },
  { dayIndex: 2, morning: 'amit', afternoon: 'alin' },
  { dayIndex: 3, morning: 'alin', afternoon: 'ravid' },
  { dayIndex: 4, morning: 'amit', afternoon: 'ravid' },
  { dayIndex: 5, morning: 'alin', afternoon: 'ravid' },
];

const buildJohnnyEvents = (
  weekStart: Date,
  suppressedIds?: Set<string>,
): Array<{ dayIndex: number; event: SchedulerEvent }> => {
  const saturdayAssignment = getSaturdayJohnnyAssignment(weekStart);
  const dateForDay = (dayIndex: number) => toEventDateKey(addDays(weekStart, dayIndex));
  const makeSlot = (
    dayIndex: number,
    time: string,
    child: BaseChildKey,
    title: string,
  ): { dayIndex: number; event: SchedulerEvent } => ({
    dayIndex,
    event: createJohnnyEvent(weekStart, dayIndex, {
      date: dateForDay(dayIndex),
      time,
      child,
      title,
      type: 'dog',
      isRecurring: true,
    }),
  });

  const byId = new Map<string, { dayIndex: number; event: SchedulerEvent }>();
  const addUnique = (item: { dayIndex: number; event: SchedulerEvent }) => {
    const dayIndex = clampDayIndex(item.dayIndex);
    if (dayIndex == null) return;
    const aliases = johnnyIdAliases(weekStart, dayIndex, item.event.time);
    if (aliases.some((id) => suppressedIds?.has(id))) return;
    if (byId.has(item.event.id)) return;
    byId.set(item.event.id, { ...item, dayIndex });
  };

  JOHNNY_WEEKDAY_PLAN.filter((plan) => plan.dayIndex !== 5).forEach((plan) => {
    addUnique(makeSlot(plan.dayIndex, '08:00', plan.morning, 'התור של ג׳וני (בוקר)'));
    addUnique(makeSlot(plan.dayIndex, '13:00', plan.afternoon, 'התור של ג׳וני (צהריים)'));
  });
  // Saturday walks come from the stored 3-week rotation, not from generated weekly slots.
  void saturdayAssignment;

  return [...byId.values()];
};

const sortEvents = (events: SchedulerEvent[]) => {
  const score = (time: string) => {
    const match = time.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) {
      return Number.MAX_SAFE_INTEGER;
    }
    return Number(match[1]) * 60 + Number(match[2]);
  };

  return [...events].sort((a, b) => score(a.time) - score(b.time));
};

/**
 * Weekly templates appear every week. Templates with an interval (e.g. every 2 weeks) appear only in weeks whose
 * distance from the anchor week is a multiple of the interval, and never before the anchor week.
 */
const isRecurringTemplateActiveInWeek = (
  template: Pick<RecurringTemplate, 'recurrenceIntervalWeeks' | 'recurrenceAnchorDate'>,
  weekStart: Date,
): boolean => {
  const interval = Number(template.recurrenceIntervalWeeks);
  if (!Number.isInteger(interval) || interval < 2) return true;
  const anchorKey = template.recurrenceAnchorDate?.trim();
  if (!anchorKey || !/^\d{4}-\d{2}-\d{2}$/.test(anchorKey)) return true;
  const anchorWeekStart = getWeekStart(new Date(`${anchorKey}T00:00:00`));
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  // Math.round absorbs the 1-hour DST shift between local midnights.
  const diffWeeks = Math.round((getWeekStart(weekStart).getTime() - anchorWeekStart.getTime()) / weekMs);
  return diffWeeks >= 0 && diffWeeks % interval === 0;
};

type CreateWeekDaysOptions = {
  /** When true, only use templates from the caller (e.g. DB refetch). Skips merging built-in defaults like remote-learning — otherwise deleted recurring items would reappear after every refresh. */
  skipDefaultRecurringTemplates?: boolean;
  /** Slots whose built-in Johnny row was deleted — ids are `johnny-${weekKey}-…` from johnnyStableEventId. */
  johnnySuppressedIds?: Set<string>;
};

const isBuiltinJohnnyEnabled = () => isJohnnyRotationEnabled();

const createWeekDays = (
  weekStart: Date,
  includeDemo: boolean,
  recurringTemplates: RecurringTemplate[],
  options?: CreateWeekDaysOptions
): DaySchedule[] => {
  // Hardcoded remote-learning / English templates stay off unless a caller opts in.
  const skipDefaults = options?.skipDefaultRecurringTemplates !== false;
  const mergedRecurringTemplates = skipDefaults
    ? recurringTemplates
    : mergeRecurringTemplatesWithDefaults(recurringTemplates);
  const days: DaySchedule[] = dayNames.map((dayName, idx) => {
    const date = addDays(weekStart, idx);
    return {
      date: toDisplayDate(date),
      dayName,
      isoDate: toIsoDate(date),
      events: [],
    };
  });

  const addEvent = (dayIndex: number, event: SchedulerEvent) => {
    const safeDay = clampDayIndex(dayIndex);
    if (safeDay == null) return;
    const fallbackDate = new Date(`${days[safeDay].isoDate}T00:00:00`);
    days[safeDay].events.push({
      ...event,
      date: normalizeEventDateKey(event.date, fallbackDate),
      isRecurring: parseMetadataBoolean(event.isRecurring),
      completed: Boolean(event.completed),
      sendNotification: event.sendNotification ?? true,
      requireConfirmation: Boolean(event.requireConfirmation),
      reminderLeadMinutes: sanitizeReminderLead(event.reminderLeadMinutes),
      notificationCategory: normalizeNotificationCategory(event.notificationCategory)
        ?? undefined,
    });
  };

  if (isBuiltinJohnnyEnabled()) {
    buildJohnnyEvents(weekStart, options?.johnnySuppressedIds).forEach(({ dayIndex, event }) => addEvent(dayIndex, event));
  }

  mergedRecurringTemplates.forEach((template) => {
    if (isBuiltinJohnnyEnabled() && isJohnnyScheduleTitle(String(template.title || '')) && template.dayIndex !== 5) {
      return;
    }
    if (!isRecurringTemplateActiveInWeek(template, weekStart)) {
      return;
    }
    addEvent(template.dayIndex, {
      id: template.persistedRowId ?? `${template.templateId}-${toIsoDate(weekStart)}`,
      date: toEventDateKey(addDays(weekStart, template.dayIndex)),
      time: template.time,
      child: template.child,
      title: template.title,
      zoomLink: template.zoomLink,
      type: template.type,
      isRecurring: template.isRecurring,
      recurringTemplateId: template.templateId,
      recurrenceIntervalWeeks: template.recurrenceIntervalWeeks,
      recurrenceAnchorDate: template.recurrenceAnchorDate,
      sendNotification: template.sendNotification,
      requireConfirmation: template.requireConfirmation,
      reminderLeadMinutes: template.reminderLeadMinutes,
      notificationCategory: template.notificationCategory
        ?? undefined,
      endTime: template.endTime,
      location: template.location,
    });
  });

  if (includeDemo) {
    addEvent(0, createEvent({ date: toEventDateKey(new Date(`${days[0].isoDate}T00:00:00`)), time: '14:45', child: 'alin', title: 'תגבור פלא', type: 'lesson' }));
    addEvent(0, createEvent({ date: toEventDateKey(new Date(`${days[0].isoDate}T00:00:00`)), time: '17:30', child: 'ravid', title: 'אימון', type: 'sport' }));
    addEvent(0, createEvent({ date: toEventDateKey(new Date(`${days[0].isoDate}T00:00:00`)), time: '18:00', child: 'amit', title: 'כדורסל', type: 'sport' }));
    addEvent(1, createEvent({ date: toEventDateKey(new Date(`${days[1].isoDate}T00:00:00`)), time: '15:00', child: 'amit', title: 'אנגלית: עמית (קארל)', type: 'lesson' }));
    addEvent(1, createEvent({ date: toEventDateKey(new Date(`${days[1].isoDate}T00:00:00`)), time: '17:00', child: 'alin', title: 'ריקוד אלין', type: 'dance' }));
  }

  days.forEach((day) => {
    day.events = sortEvents(dedupeJohnnyEventsForDay(day.events));
  });

  return days;
};

const matchStyleForEvent = (event: { type?: string; league?: string; title?: string }) => {
  const fromLeague = fixtureLeagueBadge(`${event.league || ''} ${event.title || ''}`);
  if (fromLeague) return fromLeague;
  if (String(event.type || '').toLowerCase() === 'game') {
    return {
      text: 'משחק',
      wrapClass: 'bg-sky-50 border-sky-300',
      pillClass: 'text-sky-900 bg-sky-100 border-sky-300',
    };
  }
  return null;
};

const getEventIcon = (eventType: EventType, title?: string) => {
  const source = `${eventType} ${title || ''}`;
  if (/אימון\s*מצוינות/i.test(source)) return <Trophy size={18} />;
  if (/dog|כלב|ג׳וני|ג'וני/i.test(source)) return <Dog size={18} />;
  if (/\bgame\b|משחק/i.test(source)) return <Trophy size={18} />;
  if (/gym|כושר|אימון|מצוינות/i.test(source)) return <Dumbbell size={18} />;
  if (/sport|כדורסל|אולם/i.test(source)) return <Trophy size={18} />;
  if (/lesson|שיעור|תגבור|אנגלית|rachel|karl/i.test(source)) return <GraduationCap size={18} />;
  if (/other|אחר/i.test(source)) return <Music size={18} />;
  if (/dance|ריקוד/i.test(source)) return <Music size={18} />;
  return <Music size={18} />;
};

export default function FamilyScheduler() {
  const initialWeekStart = useMemo(() => getWeekStart(new Date()), []);
  const initialWeekKey = useMemo(() => toIsoDate(initialWeekStart), [initialWeekStart]);

  const [inputText, setInputText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [apiError, setApiError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [selectedImagePreview, setSelectedImagePreview] = useState<string | null>(null);
  const [dbSyncStatus, setDbSyncStatus] = useState<{ state: 'idle' | 'saving' | 'saved' | 'error'; message: string }>({
    state: 'idle',
    message: '',
  });
  /** Multi-select member filter; an empty array means "show everyone". */
  const [selectedChildFilters, setSelectedChildFilters] = useState<BaseChildKey[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [weekStart, setWeekStart] = useState(initialWeekStart);
  const [recurringTemplates, setRecurringTemplates] = useState<RecurringTemplate[]>([]);
  const [weeksData, setWeeksData] = useState<Record<string, DaySchedule[]>>(() => ({
    [initialWeekKey]: createWeekDays(initialWeekStart, false, [], { skipDefaultRecurringTemplates: true }),
  }));
  const [scheduleLoadedWeekKey, setScheduleLoadedWeekKey] = useState<string | null>(null);
  const scheduleLoadedWeekKeyRef = useRef<string | null>(null);
  const [cachePaintedWeekKey, setCachePaintedWeekKey] = useState<string | null>(null);
  const [scheduleLoadError, setScheduleLoadError] = useState<string | null>(null);
  const [editingEvent, setEditingEvent] = useState<{
    sourceWeekKey: string;
    dayIndex: number;
    selectedDate: string;
    data: SchedulerEvent;
    recurringWeekly: boolean;
    originalRecurringTemplateId?: string;
    /** Owner when the dialog was opened (used by the Johnny smart swap). */
    originalChild?: ChildKey;
    /** Opened from the "כל המשימות" list: saving must not move the board to the edited task's week. */
    fromList?: boolean;
  } | null>(null);
  const [johnnySwapPrompt, setJohnnySwapPrompt] = useState<{
    updatedEvent: SchedulerEvent;
    targetDayIndex: number;
    targetWeekStart: Date;
    fromChild: BaseChildKey;
    toChild: BaseChildKey;
  } | null>(null);
  const [johnnySwapBusy, setJohnnySwapBusy] = useState(false);
  const [creatingEvent, setCreatingEvent] = useState<NewEventDraft | null>(null);
  const [roster, setRoster] = useState<FamilyRoster>(fallbackRoster);
  const [branding, setBranding] = useState<AppBranding>(() => defaultAppBranding());
  const [showFamilyEditor, setShowFamilyEditor] = useState(false);
  // Background polling (presence / state sync / reminder check) pauses while an edit dialog is open,
  // so it never competes with the user's save for database connections.
  const modalOpenRef = useRef(false);
  const modalOpen = Boolean(editingEvent) || Boolean(creatingEvent) || showFamilyEditor;
  modalOpenRef.current = modalOpen;
  const [, setIsChatOpen] = useState(false);
  const [chatClarificationPending, setChatClarificationPending] = useState<ChatClarificationPending | null>(null);
  const [scheduleImportPreview, setScheduleImportPreview] = useState<ScheduleImportPreviewPending | null>(null);
  const [smartImportEvents, setSmartImportEvents] = useState<ImportPreviewEvent[] | null>(null);
  const [smartImportBusy, setSmartImportBusy] = useState(false);
  const [taskSearch, setTaskSearch] = useState('');
  const smartImportFileRef = useRef<HTMLInputElement | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'family' | 'access' | 'advanced' | 'help'>('family');
  const [sessionRole, setSessionRole] = useState<'admin' | 'member' | null>(null);
  const [includeInviteInShare, setIncludeInviteInShare] = useState(false);
  const [inviteShareFor, setInviteShareFor] = useState('');
  const [shareInstallBusy, setShareInstallBusy] = useState(false);
  const [boardSearch, setBoardSearch] = useState('');
  const [showMonthView, setShowMonthView] = useState(false);
  const [monthTasks, setMonthTasks] = useState<Array<{ id: string; date: string; time: string; title: string; child: string }>>([]);
  const [showUpcomingListModal, setShowUpcomingListModal] = useState(false);
  const [upcomingListTab, setUpcomingListTab] = useState<'future' | 'recurring' | 'past'>('future');
  const [upcomingListLoading, setUpcomingListLoading] = useState(false);
  const [upcomingListEvents, setUpcomingListEvents] = useState<ScheduleApiEvent[]>([]);
  const [deletePasswordModalOpen, setDeletePasswordModalOpen] = useState(false);
  const [deletePasswordInput, setDeletePasswordInput] = useState('');
  const deletePasswordResolverRef = useRef<((value: string | null) => void) | null>(null);
  const [pushSupported, setPushSupported] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);
  const [pushTestStatus, setPushTestStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [ibasketballSyncBusy, setIbasketballSyncBusy] = useState(false);
  const [ibasketballSyncStatus, setIbasketballSyncStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const ibasketballFileRef = useRef<HTMLInputElement | null>(null);
  const [exportImageBusy, setExportImageBusy] = useState(false);
  const [presenceBusy, setPresenceBusy] = useState(false);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [isStandaloneApp, setIsStandaloneApp] = useState(false);
  const [confirmingEventId, setConfirmingEventId] = useState('');
  const [confirmingReminderSeen, setConfirmingReminderSeen] = useState(false);
  const [pendingReminderConfirmation, setPendingReminderConfirmation] = useState<{
    eventId: string;
    childName: string;
    eventTitle: string;
  } | null>(null);
  const [showPushIdentityPrompt, setShowPushIdentityPrompt] = useState(false);
  const [pushUserName, setPushUserName] = useState<PushUserName | ''>('');
  const [hasConfirmedPushIdentitySelection, setHasConfirmedPushIdentitySelection] = useState(false);
  const [hasLoadedPushUser, setHasLoadedPushUser] = useState(false);
  const [parentReceiveAll, setParentReceiveAll] = useState(true);
  const [parentWatchChildren, setParentWatchChildren] = useState<PushChildName[]>([...pushChildOptions()]);
  const [reminderLeadMinutes, setReminderLeadMinutes] = useState<ReminderLeadMinutes>(defaultPushLeadMinutes);
  const [pushSound, setPushSound] = useState<PushSoundPreset>(defaultPushSound);
  const [defaultNotificationLevel, setDefaultNotificationLevel] = useState<NotificationLevel>(defaultNotificationLevelValue);
  const [installToast, setInstallToast] = useState('');
  const [installBusy, setInstallBusy] = useState(false);
  const installToastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [, setSubscriptionEndpoint] = useState("");
  const persistDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestInFlightRef = useRef(false);
  const lastApiRequestAtRef = useRef<number>(0);
  const hasLoadedStorageRef = useRef(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const autoRefetchInFlightRef = useRef(false);
  const autoRefetchWeekKeyRef = useRef<string>('');
  const scheduleRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dayCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scheduleShellRef = useRef<HTMLDivElement | null>(null);
  const autoSyncPushProfileInFlightRef = useRef(false);
  const canViewPresencePanel = isParentPushUser(pushUserName);

  const weekKey = toIsoDate(weekStart);
  const days = weeksData[weekKey] ?? [];
  const todayIso = toIsoDate(new Date());
  // Show a complete cached week immediately, then replace it atomically when the
  // server response arrives. Never paint builtin Johnny-only or a half-fetched week.
  const showScheduleLoading = scheduleLoadedWeekKey === null && cachePaintedWeekKey !== weekKey && !scheduleLoadError;
  const isSyncingSchedule = isHydrated && !showScheduleLoading && scheduleLoadedWeekKey !== weekKey && !scheduleLoadError;
  const isShowingAll = selectedChildFilters.length === 0;
  const toggleChildFilter = (childKey: BaseChildKey) => {
    setSelectedChildFilters((prev) =>
      prev.includes(childKey) ? prev.filter((key) => key !== childKey) : [...prev, childKey],
    );
  };
  const notificationsApproved = pushEnabled || (typeof Notification !== 'undefined' && Notification.permission === 'granted');

  useEffect(() => {
    const readPendingConfirmationFromUrl = () => {
      if (typeof window === 'undefined') {
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const eventId = params.get('confirmEventId')?.trim() || '';
      if (!eventId) {
        return;
      }

      const childName = params.get('confirmChildName')?.trim() || '';
      const eventTitle = params.get('confirmEventTitle')?.trim() || '';
      setPendingReminderConfirmation({ eventId, childName, eventTitle });
    };

    readPendingConfirmationFromUrl();
    window.addEventListener('popstate', readPendingConfirmationFromUrl);
    window.addEventListener('focus', readPendingConfirmationFromUrl);
    return () => {
      window.removeEventListener('popstate', readPendingConfirmationFromUrl);
      window.removeEventListener('focus', readPendingConfirmationFromUrl);
    };
  }, []);

  const applyRoster = useCallback((next: FamilyRoster) => {
    uiRoster = next;
    setRoster(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(toApiUrl('/api/family'), { cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (cancelled) {
          return;
        }
        if (payload?.branding) {
          setBranding(mergeAppBranding(payload.branding));
        }
        if (response.ok && Array.isArray(payload?.members) && payload.members.length) {
          const members = hydrateStoredMembers(payload.members);
          const source: FamilyRosterSource =
            members.some((member) => !isPlaceholderMemberName(member.name)) &&
            (payload.source === 'db' || payload.source === 'env' || payload.source === 'schedule')
              ? payload.source
              : 'default';
          applyRoster(createFamilyRoster(members, source));
        }
      } catch {
        // Missing/empty family_roster stays on the default household silently.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyRoster]);

  // If settings still have placeholders, surface real names already present on this instance's events.
  useEffect(() => {
    const rosterIsPlaceholder = roster.members.every((member) => isPlaceholderMemberName(member.name));
    if (roster.source !== 'default' && !rosterIsPlaceholder) return;
    const extras: StoredFamilyMember[] = [];
    const seen = new Set(roster.members.filter((member) => !isPlaceholderMemberName(member.name)).map((member) => member.key));
    for (const days of Object.values(weeksData)) {
      for (const day of days) {
        for (const event of day.events) {
          const name = String(event.child ?? '').trim();
          if (!name || isPlaceholderMemberName(name)) continue;
          const parts = name.split(/[_+]+/).filter(Boolean);
          const englishParts =
            parts.length > 1 && parts.every((part) => looksLikeMemberId(part) && canonicalHebrewName(part))
              ? parts
              : [];
          if (englishParts.length > 1) {
            const key = englishParts.map((part) => specForName(part).key).join('_');
            if (seen.has(key) || roster.resolveMemberKey(name)) continue;
            seen.add(key);
            extras.push({
              name: englishParts.map((part) => canonicalHebrewName(part) ?? part).join(' ו'),
              role: specForName(englishParts[0]).role,
              key,
            });
            continue;
          }
          const spec = specForName(name);
          if (seen.has(spec.key) || roster.resolveMemberKey(name)) continue;
          seen.add(spec.key);
          extras.push({
            name: looksLikeMemberId(name) ? canonicalHebrewName(name) ?? name : name,
            role: spec.role,
            key: spec.key,
          });
        }
      }
    }
    if (!extras.length) return;
    const kept = roster.serialize().filter((member) => !isPlaceholderMemberName(member.name));
    applyRoster(createFamilyRoster(hydrateStoredMembers([...kept, ...extras]), 'schedule'));
  }, [applyRoster, roster, weeksData]);

  useEffect(() => {
    document.title = branding.app_title;
    applyDocumentFavicon(branding.app_icon);
  }, [branding.app_title, branding.app_icon]);

  const saveAppBrandingFromUi = async (next: AppBranding) => {
    const response = await fetch(toApiUrl('/api/branding'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      throw new Error(String(payload?.error || 'שמירת עיצוב הלוח נכשלה'));
    }
    const saved = mergeAppBranding(payload?.branding || next);
    setBranding(saved);
    setSuccessMessage('שם הלוח והאייקון נשמרו.');
  };

  const saveFamilyRosterFromUi = async (members: StoredFamilyMember[]) => {
    const response = await fetch(toApiUrl('/api/family'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ members }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      throw new Error(String(payload?.error || 'שמירת בני המשפחה נכשלה'));
    }
    const next = createFamilyRoster(
      hydrateStoredMembers(Array.isArray(payload?.members) ? payload.members : []),
      'db',
    );
    applyRoster(next);
    setShowFamilyEditor(false);
    setApiError('');
    setSuccessMessage('בני המשפחה נשמרו בהצלחה.');
    setParentWatchChildren((prev) => {
      const allowed = new Set(next.pushChildNames);
      const kept = prev.filter((name) => allowed.has(name));
      return kept.length ? kept : [...next.pushChildNames];
    });
  };

  const formatPresenceLastSeen = (value: string | null, isOnline: boolean) => {
    if (isOnline) {
      return 'פעיל עכשיו';
    }

    if (!value) {
      return 'לא נראה לאחרונה';
    }

    const diffMs = Date.now() - new Date(value).getTime();
    if (!Number.isFinite(diffMs) || diffMs < 0) {
      return 'נראה לאחרונה לא ידוע';
    }

    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) {
      return 'נראה לאחרונה עכשיו';
    }

    if (minutes < 60) {
      return `נראה לאחרונה לפני ${minutes} דק׳`;
    }

    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
      return `נראה לאחרונה לפני ${hours} שעות`;
    }

    const daysAgo = Math.floor(hours / 24);
    return `נראה לאחרונה לפני ${daysAgo} ימים`;
  };

  const refreshPresenceUsers = useCallback(async () => {
    if (!showSettingsModal || !canViewPresencePanel) {
      setPresenceUsers([]);
      return;
    }

    setPresenceBusy(true);
    try {
      const response = await fetch(toApiUrl('/api/presence'), { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'טעינת סטטוס משתמשים נכשלה');
      }

      const normalized = (Array.isArray(payload?.users) ? payload.users : [])
        .map((row: unknown) => {
          const candidate = row && typeof row === 'object' ? row as Record<string, unknown> : {};
          const userName = typeof candidate.userName === 'string' ? candidate.userName as PushUserName : null;
          if (!userName || !pushUserOptions().includes(userName)) {
            return null;
          }

          return {
            userName,
            registered: Boolean(candidate.registered),
            hasSubscription: Boolean(candidate.hasSubscription),
            isOnline: Boolean(candidate.isOnline),
            lastSeen: typeof candidate.lastSeen === 'string' ? candidate.lastSeen : null,
          } as PresenceUser;
        })
        .filter((row: PresenceUser | null): row is PresenceUser => Boolean(row));

      setPresenceUsers(normalized);
    } catch {
      setPresenceUsers([]);
    } finally {
      setPresenceBusy(false);
    }
  }, [showSettingsModal, canViewPresencePanel]);

  const sendPresenceHeartbeat = useCallback(async () => {
    if (!pushUserName) {
      return;
    }

    await fetch(toApiUrl('/api/presence'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userName: pushUserName }),
    }).catch(() => undefined);
  }, [pushUserName]);

  const playPushSound = (soundUrl: string) => {
    if (typeof window === 'undefined') {
      return;
    }

    const audio = new Audio(soundUrl);
    audio.volume = 0.85;
    void audio.play().catch(() => undefined);
  };

  const ensureServiceWorkerRegistration = useCallback(async () => {
    if (!("serviceWorker" in navigator)) {
      return null;
    }

    const existing = await navigator.serviceWorker.getRegistration();
    const activeScriptUrl = existing?.active?.scriptURL || existing?.waiting?.scriptURL || existing?.installing?.scriptURL || '';
    if (existing && activeScriptUrl.includes(SERVICE_WORKER_URL)) {
      await existing.update().catch(() => undefined);
      if (existing.waiting) {
        existing.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      return existing;
    }

    const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL);
    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }

    return registration;
  }, []);

  const syncPushPreferencesToServiceWorker = useCallback(async () => {
    if (!("serviceWorker" in navigator)) {
      return;
    }

    const registration = await ensureServiceWorkerRegistration();
    if (!registration) {
      return;
    }

    const message = {
      type: 'PUSH_PREFERENCES',
      payload: {
        reminderLeadMinutes,
        sound: pushSound,
      },
    };

    if (registration.active) {
      registration.active.postMessage(message);
      return;
    }

    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(message);
    }
  }, [ensureServiceWorkerRegistration, reminderLeadMinutes, pushSound]);

  useEffect(() => {
    setWeeksData((prev) => {
      if (prev[weekKey]) {
        return prev;
      }
      return {
        ...prev,
        [weekKey]: createWeekDays(weekStart, false, recurringTemplates, {
          skipDefaultRecurringTemplates: true,
        }),
      };
    });
  }, [weekKey, weekStart, recurringTemplates]);

  useEffect(() => {
    if (!showSettingsModal) {
      return;
    }

    void refreshPresenceUsers();
    const timer = setInterval(() => {
      void refreshPresenceUsers();
    }, 30_000);

    return () => {
      clearInterval(timer);
    };
  }, [showSettingsModal, refreshPresenceUsers]);

  useEffect(() => {
    if (!showSettingsModal) return;
    void fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { user?: { role?: 'admin' | 'member' } }) => {
        setSessionRole(data.user?.role === 'admin' ? 'admin' : data.user?.role === 'member' ? 'member' : null);
      })
      .catch(() => setSessionRole(null));
  }, [showSettingsModal]);

  useEffect(() => {
    if (!pushUserName) {
      return;
    }

    const ping = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (modalOpenRef.current) {
        return;
      }
      void sendPresenceHeartbeat();
    };

    ping();
    const timer = setInterval(ping, 45_000);
    const onFocus = () => ping();
    const onVisible = () => ping();

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pushUserName, sendPresenceHeartbeat]);

  useEffect(() => {
    let cancelled = false;

    const hydrateState = async () => {
      // 1) Local cache first: instant, works offline, and never leaves the board blank if the server is slow.
      try {
        const raw = localStorage.getItem(SCHEDULER_STORAGE_KEY) || await readScheduleCacheCopy();
        if (raw) {
          const parsed = JSON.parse(raw) as PersistedStatePayload;
          const normalized = normalizePersistedState(parsed, initialWeekStart);
          if (!cancelled && !scheduleLoadedWeekKeyRef.current) {
            setWeekStart(initialWeekStart);
            setRecurringTemplates(normalized.recurringTemplates);
            setWeeksData(normalized.weeksData);
            const cachedWeek = normalized.weeksData[toIsoDate(initialWeekStart)];
            if (Array.isArray(cachedWeek) && cachedWeek.length === 7) {
              setCachePaintedWeekKey(toIsoDate(initialWeekStart));
            }
          }
          return;
        }
      } catch {
        // corrupt cache: fall through to the server state
      }

      // 2) No usable local cache: ask the server, but never wait forever (5s abort).
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(toApiUrl('/api/state'), { cache: 'no-store', signal: controller.signal });
        if (response.ok) {
          const payload = await response.json() as { state?: PersistedStatePayload };
          if (payload?.state && !cancelled && !scheduleLoadedWeekKeyRef.current) {
            const normalized = normalizePersistedState(payload.state, initialWeekStart);
            setWeekStart(initialWeekStart);
            setRecurringTemplates(normalized.recurringTemplates);
            setWeeksData(normalized.weeksData);
            return;
          }
        }
      } catch {
        // timeout / network error: use the empty fallback below
      } finally {
        clearTimeout(timeoutId);
      }

      // 3) Fresh start. The schedule refetch from the database fills the board right after hydration.
      if (!cancelled) {
        setWeekStart(initialWeekStart);
        setRecurringTemplates([]);
        setWeeksData({
          [toIsoDate(initialWeekStart)]: createWeekDays(initialWeekStart, false, [], { skipDefaultRecurringTemplates: true }),
        });
      }
    };

    void hydrateState().finally(() => {
      if (!cancelled) {
        hasLoadedStorageRef.current = true;
        setIsHydrated(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [initialWeekStart]);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    const normalizedWeeksForPersist = normalizeWeekEventsWithDate(weeksData);

    const payload = {
      weekStart: weekStart.toISOString(),
      recurringTemplates,
      weeksData: normalizedWeeksForPersist,
    };

    try {
      const raw = JSON.stringify(payload);
      localStorage.setItem(SCHEDULER_STORAGE_KEY, raw);
      writeScheduleCacheCopy(raw);
    } catch {
      // no-op: keep app usable even if persistence fails
    }

    if (persistDebounceRef.current) {
      clearTimeout(persistDebounceRef.current);
    }

    // The server snapshot is only a backup (localStorage + /api/schedule are the real sources), so sync it
    // rarely and never while an edit dialog is open — it must not compete with the save for DB connections.
    if (modalOpen) {
      return;
    }
    persistDebounceRef.current = setTimeout(() => {
      void fetch(toApiUrl('/api/state'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {
        // keep UI responsive even if server persistence fails
      });
    }, 30_000);
  }, [isHydrated, weekStart, recurringTemplates, weeksData, modalOpen]);


  useEffect(() => {
    return () => {
      if (persistDebounceRef.current) {
        clearTimeout(persistDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!selectedImage) {
      setSelectedImagePreview(null);
      return;
    }

    const objectUrl = URL.createObjectURL(selectedImage);
    setSelectedImagePreview(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedImage]);

  useEffect(() => {
    if (creatingEvent || editingEvent) {
      setDbSyncStatus({ state: 'idle', message: '' });
    }
  }, [creatingEvent, editingEvent]);

  useEffect(() => {
    try {
      const rawPrefs = localStorage.getItem(NOTIFICATION_SETTINGS_STORAGE_KEY) || localStorage.getItem(PUSH_PREFS_STORAGE_KEY);
      if (!rawPrefs) {
        return;
      }

      const parsed = JSON.parse(rawPrefs) as { reminderLeadMinutes?: unknown; sound?: unknown; notificationLevel?: unknown };
      setReminderLeadMinutes(sanitizeReminderLead(parsed?.reminderLeadMinutes));
      setPushSound(sanitizePushSound(parsed?.sound));
      setDefaultNotificationLevel(normalizeNotificationCategory(parsed?.notificationLevel) ?? defaultNotificationLevelValue);
    } catch {
      // no-op
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(NOTIFICATION_SETTINGS_STORAGE_KEY, JSON.stringify({
        reminderLeadMinutes,
        sound: pushSound,
        notificationLevel: defaultNotificationLevel,
      }));
      localStorage.setItem(PUSH_PREFS_STORAGE_KEY, JSON.stringify({
        reminderLeadMinutes,
        sound: pushSound,
        notificationLevel: defaultNotificationLevel,
      }));
    } catch {
      // no-op
    }

    void syncPushPreferencesToServiceWorker().catch(() => undefined);
  }, [reminderLeadMinutes, pushSound, defaultNotificationLevel, syncPushPreferencesToServiceWorker]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) {
      return;
    }

    const onWorkerMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        payload?: { sound?: string; eventId?: string; childName?: string; eventTitle?: string };
      } | undefined;

      if (data?.type === 'PLAY_PUSH_SOUND') {
        const level = normalizeNotificationCategory(
          (data.payload as { level?: unknown } | undefined)?.level,
        );
        if (level) {
          playNotificationLevelFromPayload(level);
        } else {
          const selectedSound = (typeof data?.payload?.sound === 'string' && data.payload.sound)
            ? data.payload.sound
            : pushSound;
          playPushSound(selectedSound);
        }
        return;
      }

      if (data?.type === 'TASK_CONFIRMED') {
        const eventId = typeof data?.payload?.eventId === 'string' ? data.payload.eventId.trim() : '';
        if (!eventId) {
          return;
        }

        setWeeksData((prev) => {
          const next: Record<string, DaySchedule[]> = {};
          Object.entries(prev).forEach(([key, scheduleDays]) => {
            next[key] = scheduleDays.map((day) => ({
              ...day,
              events: day.events.map((event) => (
                event.id === eventId ? { ...event, completed: true } : event
              )),
            }));
          });
          return next;
        });
        return;
      }

      if (data?.type === 'CONFIRM_REQUIRED') {
        const eventId = typeof data?.payload?.eventId === 'string' ? data.payload.eventId.trim() : '';
        if (!eventId) {
          return;
        }

        setPendingReminderConfirmation({
          eventId,
          childName: typeof data?.payload?.childName === 'string' ? data.payload.childName.trim() : '',
          eventTitle: typeof data?.payload?.eventTitle === 'string' ? data.payload.eventTitle.trim() : '',
        });
      }
    };

    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onWorkerMessage);
    };
  }, [pushSound]);

  useEffect(() => {
    let cancelled = false;

    const setupPush = async () => {
      if (!("serviceWorker" in navigator)) {
        return;
      }

      const supportsPush = "PushManager" in window && "Notification" in window;
      setPushSupported(supportsPush);

      try {
        const migrationDone = localStorage.getItem(PUSH_MIGRATION_FLAG_KEY) === '1';
        if (!migrationDone && supportsPush) {
          const savedUser = localStorage.getItem(PUSH_USER_STORAGE_KEY) || '';
          const hasKnownUser = pushUserOptions().includes(savedUser as PushUserName);
          if (hasKnownUser) {
            localStorage.setItem(PUSH_MIGRATION_FLAG_KEY, '1');
          } else {
            const migrationRegistration = await ensureServiceWorkerRegistration();
            const oldSubscription = migrationRegistration
              ? await migrationRegistration.pushManager.getSubscription()
              : null;

            if (oldSubscription) {
              const serialized = oldSubscription.toJSON();
              const endpoint = serialized.endpoint || oldSubscription.endpoint || '';
              if (endpoint) {
                await fetch(toApiUrl('/api/notifications/subscribe'), {
                  method: 'DELETE',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ endpoint }),
                }).catch(() => undefined);
              }

              await oldSubscription.unsubscribe().catch(() => undefined);
              if (!cancelled) {
                setPushEnabled(false);
                setSubscriptionEndpoint('');
                setSuccessMessage('בוצע רענון חד-פעמי להתראות. יש להפעיל מחדש ולבחור משתמש.');
              }
            }

            localStorage.setItem(PUSH_MIGRATION_FLAG_KEY, '1');
          }
        }

        const registration = await ensureServiceWorkerRegistration();
        if (!registration || !supportsPush) {
          return;
        }

        const configResponse = await fetch(toApiUrl('/api/notifications/subscribe'), { cache: 'no-store' });
        const configPayload = await readJsonSafe(configResponse);
        if (!configResponse.ok || !configPayload?.enabled || !configPayload?.publicKey) {
          return;
        }

        const existing = await registration.pushManager.getSubscription();
        if (!existing) {
          return;
        }

        const serialized = existing.toJSON();
        if (!cancelled) {
          setPushEnabled(true);
          setSubscriptionEndpoint(serialized.endpoint || '');
        }
      } catch {
      }
    };

    void setupPush();

    return () => {
      cancelled = true;
    };
  }, [ensureServiceWorkerRegistration]);

  useLayoutEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)');
    const readStandalone = () =>
      media.matches || Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);

    setIsStandaloneApp(readStandalone());

    const handleDisplayMode = () => setIsStandaloneApp(readStandalone());
    const handleInstalled = () => setIsStandaloneApp(true);

    media.addEventListener('change', handleDisplayMode);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      media.removeEventListener('change', handleDisplayMode);
      window.removeEventListener('appinstalled', handleInstalled);
      if (installToastTimeoutRef.current) {
        clearTimeout(installToastTimeoutRef.current);
      }
    };
  }, []);

  const showInstallToast = (message: string) => {
    setInstallToast(message);
    if (installToastTimeoutRef.current) {
      clearTimeout(installToastTimeoutRef.current);
    }
    installToastTimeoutRef.current = setTimeout(() => {
      setInstallToast('');
      installToastTimeoutRef.current = null;
    }, 4500);
  };

  const installFallbackMessage = () => {
    const isiOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return isiOS
      ? "להתקנה: לחצו על כפתור השיתוף ובחרו 'הוסף למסך הבית'"
      : "להתקנה: לחצו על תפריט הדפדפן (⋮) ובחרו 'התקן אפליקציה'";
  };

  const installApp = async () => {
    if (isStandaloneApp) {
      return;
    }

    const promptEvent = getPwaInstallPrompt();
    if (promptEvent) {
      setInstallBusy(true);
      try {
        await promptEvent.prompt();
        const result = await promptEvent.userChoice;
        clearPwaInstallPrompt();
        if (result.outcome === 'accepted') {
          setIsStandaloneApp(true);
        }
      } catch {
        showInstallToast(installFallbackMessage());
      } finally {
        setInstallBusy(false);
      }
      return;
    }

    showInstallToast(installFallbackMessage());
  };

  const toggleParentTrackedChild = (child: PushChildName) => {
    setParentWatchChildren((prev) => {
      if (prev.includes(child)) {
        return prev.filter((value) => value !== child);
      }
      return [...prev, child];
    });
  };

  const selectPushUser = (user: PushUserName) => {
    setPushUserName(user);
    setHasConfirmedPushIdentitySelection(true);
    try {
      localStorage.setItem(PUSH_USER_STORAGE_KEY, user);
    } catch {
      // no-op
    }

    if (isParentUserOption(user)) {
      setParentReceiveAll(true);
      setParentWatchChildren([...pushChildOptions()]);
    }
  };

  useEffect(() => {
    try {
      const savedUser = localStorage.getItem(PUSH_USER_STORAGE_KEY);
      if (!savedUser) {
        setHasLoadedPushUser(true);
        return;
      }

      const resolved = uiRoster.getMemberByAnyName(savedUser)?.pushName || (
        pushUserOptions().includes(savedUser as PushUserName) ? savedUser : ''
      );
      if (resolved) {
        const user = resolved as PushUserName;
        setPushUserName(user);
        setHasConfirmedPushIdentitySelection(true);
        setShowPushIdentityPrompt(false);
        if (isParentUserOption(user)) {
          setParentReceiveAll(true);
          setParentWatchChildren([...pushChildOptions()]);
        }
      }
    } catch {
      // no-op
    } finally {
      setHasLoadedPushUser(true);
    }
  }, []);

  useEffect(() => {
    if (!hasLoadedPushUser) {
      return;
    }
    let saved = pushUserName;
    if (!saved) {
      try {
        saved = localStorage.getItem(PUSH_USER_STORAGE_KEY) || '';
      } catch {
        saved = '';
      }
    }
    if (!saved) {
      return;
    }
    const member = roster.getMemberByAnyName(saved);
    if (!member) {
      return;
    }
    setParentWatchChildren((prev) => {
      const mapped = prev
        .map((name) => roster.getMemberByAnyName(name)?.pushName)
        .filter((name): name is string => Boolean(name));
      const unique = [...new Set(mapped)];
      const next = unique.length ? unique : [...roster.pushChildNames];
      if (next.length === prev.length && next.every((name, index) => name === prev[index])) {
        return prev;
      }
      return next;
    });
    if (pushUserName === member.pushName) {
      return;
    }
    setPushUserName(member.pushName);
    setHasConfirmedPushIdentitySelection(true);
    try {
      localStorage.setItem(PUSH_USER_STORAGE_KEY, member.pushName);
    } catch {
      // no-op
    }
  }, [roster, hasLoadedPushUser, pushUserName]);

  useEffect(() => {
    if (!hasLoadedPushUser) {
      return;
    }

    if (pushUserName) {
      setShowPushIdentityPrompt(false);
      return;
    }

    setHasConfirmedPushIdentitySelection(false);
    setShowPushIdentityPrompt(true);
  }, [pushUserName, hasLoadedPushUser]);

  const openPushIdentityPrompt = () => {
    if (pushBusy) {
      return;
    }

    setApiError('');
    setHasConfirmedPushIdentitySelection(false);
    setShowPushIdentityPrompt(true);
  };

  const switchDeviceUser = () => {
    try {
      localStorage.removeItem(PUSH_USER_STORAGE_KEY);
    } catch {
      // no-op
    }
    setPushUserName('');
    setHasConfirmedPushIdentitySelection(false);
    setShowSettingsModal(false);
    setShowPushIdentityPrompt(true);
  };

  const savePushSubscriptionProfile = async (serialized: PushSubscriptionJSON) => {
    const selectedUserName = typeof pushUserName === 'string' ? pushUserName.trim() : '';
    if (!selectedUserName) {
      throw new Error('יש לבחור שם משתמש לפני הפעלת התראות.');
    }

    const isParent = isParentPushUser(pushUserName);
    const receiveAll = isParent ? parentReceiveAll : false;
    const watchChildren = isParent && !receiveAll ? parentWatchChildren : [];

    const saveResponse = await fetch(toApiUrl('/api/notifications/subscribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: serialized,
        userName: selectedUserName,
        receiveAll,
        watchChildren,
        reminderLeadMinutes,
      }),
    });

    if (!saveResponse.ok) {
      const body = await saveResponse.json().catch(() => ({}));
      throw new Error(body?.error || 'Failed to save notification subscription');
    }

    const savedBody = await saveResponse.json().catch(() => ({}));
    if (typeof savedBody?.userName === 'string' && savedBody.userName.trim() !== selectedUserName) {
      throw new Error('שמירת שם המשתמש בהרשמת ההתראות נכשלה.');
    }
  };

  const ensureNotificationPermission = async (report: (message: string) => void = setApiError) => {
    if (!("Notification" in window)) {
      report('התראות אינן נתמכות כרגע בדפדפן במכשיר זה.');
      return false;
    }

    const currentPermission = Notification.permission;
    if (currentPermission === 'granted') {
      return true;
    }

    if (currentPermission === 'denied') {
      report('התראות חסומות בדפדפן - אפשרו התראות בהגדרות האתר');
      return false;
    }

    const requestedPermission = await Notification.requestPermission();
    if (requestedPermission !== 'granted') {
      report(requestedPermission === 'denied'
        ? 'התראות חסומות בדפדפן - אפשרו התראות בהגדרות האתר'
        : 'לא אושרו התראות בדפדפן.');
      return false;
    }

    return true;
  };

  const updatePushProfileForExistingSubscription = async () => {
    if (pushBusy) {
      return;
    }

    if (!pushSupported) {
      setApiError('התראות אינן נתמכות כרגע בדפדפן במכשיר זה.');
      return;
    }

    setPushBusy(true);
    try {
      const registration = await ensureServiceWorkerRegistration();
      if (!registration) {
        setApiError('Service Worker לא זמין בדפדפן זה.');
        return;
      }

      let existing = await registration.pushManager.getSubscription();
      if (!existing) {
        const hasPermission = await ensureNotificationPermission();
        if (!hasPermission) {
          return;
        }

        const configResponse = await fetch(toApiUrl('/api/notifications/subscribe'), { cache: 'no-store' });
        const configPayload = await readJsonSafe(configResponse);
        if (!configResponse.ok || !configPayload?.enabled || !configPayload?.publicKey) {
          setApiError('התראות אינן זמינות כרגע בשרת.');
          return;
        }

        existing = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(String(configPayload.publicKey)),
        });
      }

      const serialized = existing.toJSON();
      await savePushSubscriptionProfile(serialized);
      setPushEnabled(true);
      setSubscriptionEndpoint(serialized.endpoint || '');
      setSuccessMessage('פרופיל ההתראות עודכן בהצלחה.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'עדכון פרופיל התראות נכשל';
      setApiError(message);
    } finally {
      setPushBusy(false);
    }
  };

  const confirmEnablePushNotifications = async () => {
    if (!pushUserName || !hasConfirmedPushIdentitySelection) {
      setApiError('בחר מי אתה כדי להפעיל התראות.');
      return;
    }

    if (isParentPushUser(pushUserName) && !parentReceiveAll && parentWatchChildren.length === 0) {
      setApiError('בחר לפחות ילד אחד למעקב או סמן קבלת התראות לכולם.');
      return;
    }

    setShowPushIdentityPrompt(false);

    if (pushEnabled) {
      await updatePushProfileForExistingSubscription();
    } else {
      await enablePushNotifications();
    }
  };

  const enablePushNotifications = async () => {
    if (pushBusy) {
      return;
    }

    if (!pushSupported) {
      setApiError('התראות אינן נתמכות כרגע בדפדפן במכשיר זה.');
      return;
    }

    if (!pushUserName) {
      openPushIdentityPrompt();
      return;
    }

    setPushBusy(true);
    try {
      const hasPermission = await ensureNotificationPermission();
      if (!hasPermission) {
        return;
      }

      const registration = await ensureServiceWorkerRegistration();
      if (!registration) {
        setApiError('Service Worker לא זמין בדפדפן זה.');
        return;
      }

      const configResponse = await fetch(toApiUrl('/api/notifications/subscribe'), { cache: 'no-store' });
      const configPayload = await readJsonSafe(configResponse);
      if (!configResponse.ok || !configPayload?.enabled || !configPayload?.publicKey) {
        setApiError('התראות אינן זמינות כרגע בשרת.');
        return;
      }

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(String(configPayload.publicKey)),
        });
      }

      const serialized = subscription.toJSON();
      await savePushSubscriptionProfile(serialized);

      setPushEnabled(true);
      setSubscriptionEndpoint(serialized.endpoint || '');
      setSuccessMessage('התראות הופעלו בהצלחה.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'הפעלת התראות נכשלה';
      setApiError(message);
    } finally {
      setPushBusy(false);
    }
  };

  const ensurePushSubscriptionReady = async (report: (message: string) => void = setApiError) => {
    if (!pushSupported) {
      report('התראות אינן נתמכות כרגע בדפדפן במכשיר זה.');
      return false;
    }

    if (!pushUserName) {
      report('בחרו קודם מי אתם (בהגדרות ההתראות) ואז נסו שוב.');
      openPushIdentityPrompt();
      return false;
    }

    const registration = await ensureServiceWorkerRegistration();
    if (!registration) {
      report('Service Worker לא זמין בדפדפן זה.');
      return false;
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const hasPermission = await ensureNotificationPermission(report);
      if (!hasPermission) {
        return false;
      }

      const configResponse = await fetch(toApiUrl('/api/notifications/subscribe'), { cache: 'no-store' });
      const configPayload = await readJsonSafe(configResponse);
      if (!configResponse.ok || !configPayload?.enabled || !configPayload?.publicKey) {
        report('התראות אינן זמינות כרגע בשרת (חסר מפתח VAPID ציבורי).');
        return false;
      }

      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(String(configPayload.publicKey)),
      });
    }

    const serialized = subscription.toJSON();
    await savePushSubscriptionProfile(serialized);
    setPushEnabled(true);
    setSubscriptionEndpoint(serialized.endpoint || '');
    return true;
  };

  useEffect(() => {
    if (!pushEnabled || !pushSupported || !pushUserName || showPushIdentityPrompt) {
      return;
    }

    if (autoSyncPushProfileInFlightRef.current) {
      return;
    }

    autoSyncPushProfileInFlightRef.current = true;
    const syncProfile = async () => {
      try {
        const registration = await ensureServiceWorkerRegistration();
        if (!registration) {
          return;
        }

        const existing = await registration.pushManager.getSubscription();
        if (!existing) {
          return;
        }

        const serialized = existing.toJSON();
        await savePushSubscriptionProfile(serialized);
        setSubscriptionEndpoint(serialized.endpoint || '');
      } catch {
        // no-op
      } finally {
        autoSyncPushProfileInFlightRef.current = false;
      }
    };

    void syncProfile();
  }, [
    pushEnabled,
    pushSupported,
    pushUserName,
    showPushIdentityPrompt,
    parentReceiveAll,
    parentWatchChildren,
    reminderLeadMinutes,
    ensureServiceWorkerRegistration,
  ]);

  const sendTestPushNotification = async () => {
    if (pushTestBusy) {
      return;
    }

    setPushTestBusy(true);
    setPushTestStatus(null);
    const fail = (message: string) => {
      console.error('[push:test] client failure:', message);
      setPushTestStatus({ kind: 'error', text: message });
    };
    try {
      // Makes sure there is a registration + permission + subscription saved on the server
      // (re-subscribes with NEXT_PUBLIC_VAPID_PUBLIC_KEY via /api/notifications/subscribe if missing).
      const ready = await ensurePushSubscriptionReady(fail);
      if (!ready) {
        return;
      }

      // Send only to THIS device: use the endpoint of the current push subscription.
      let currentEndpoint = '';
      try {
        const registration = await navigator.serviceWorker.ready;
        const current = await registration.pushManager.getSubscription();
        currentEndpoint = current?.endpoint || '';
      } catch (error) {
        console.error('[push:test] serviceWorker.ready failed', error);
      }
      if (!currentEndpoint) {
        fail('המכשיר לא רשום להתראות (אין מנוי Push פעיל). לחצו "הפעל התראות" ונסו שוב.');
        return;
      }

      const response = await fetch(toApiUrl('/api/push/test'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: currentEndpoint }),
      });
      const payload = await readJsonSafe(response);
      if (!response.ok || payload?.ok === false) {
        fail(String(payload?.error || `שליחת התראת הבדיקה נכשלה (HTTP ${response.status})`));
        return;
      }

      setPushTestStatus({ kind: 'success', text: 'התראת בדיקה נשלחה בהצלחה! בדקו את הנייד' });
    } catch (error) {
      console.error('[push:test] unexpected error', error);
      fail(error instanceof Error && error.message ? error.message : 'שליחת התראת הבדיקה נכשלה');
    } finally {
      setPushTestBusy(false);
    }
  };

  const confirmReminderSeen = async () => {
    if (!pendingReminderConfirmation || confirmingReminderSeen) {
      return;
    }

    setConfirmingReminderSeen(true);
    try {
      const response = await fetch(toApiUrl('/api/notifications/ack'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: pendingReminderConfirmation.eventId,
          childName: pendingReminderConfirmation.childName,
          eventTitle: pendingReminderConfirmation.eventTitle,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'שליחת אישור צפייה נכשלה');
      }

      const confirmedEventId = pendingReminderConfirmation.eventId;
      setWeeksData((prev) => {
        const next: Record<string, DaySchedule[]> = {};
        Object.entries(prev).forEach(([key, scheduleDays]) => {
          next[key] = scheduleDays.map((day) => ({
            ...day,
            events: day.events.map((event) => (
              event.id === confirmedEventId ? { ...event, completed: true } : event
            )),
          }));
        });
        return next;
      });

      setPendingReminderConfirmation(null);
      if (typeof window !== 'undefined') {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('confirmEventId');
        nextUrl.searchParams.delete('confirmChildName');
        nextUrl.searchParams.delete('confirmEventTitle');
        window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      }

      setSuccessMessage('האישור נשלח בהצלחה.');
      if (apiError) {
        setApiError('');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'שליחת אישור צפייה נכשלה';
      setApiError(message);
    } finally {
      setConfirmingReminderSeen(false);
    }
  };

  const confirmEventFromBoard = async (eventToConfirm: SchedulerEvent) => {
    if (confirmingEventId === eventToConfirm.id) {
      return;
    }

    setConfirmingEventId(eventToConfirm.id);
    try {
      const childName = (!isParentPushUser(pushUserName) && pushUserName)
        ? pushUserName
        : memberVisual(getChildKeys(eventToConfirm.child)[0]).name;

      const response = await fetch(toApiUrl('/api/notifications/ack'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: eventToConfirm.id,
          childName,
          eventTitle: eventToConfirm.title,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'שליחת אישור נכשלה');
      }

      setWeeksData((prev) => {
        const next: Record<string, DaySchedule[]> = {};
        Object.entries(prev).forEach(([key, scheduleDays]) => {
          next[key] = scheduleDays.map((day) => ({
            ...day,
            events: day.events.map((event) => (
              event.id === eventToConfirm.id ? { ...event, completed: true } : event
            )),
          }));
        });
        return next;
      });

      setSuccessMessage('האישור נשלח בהצלחה.');
      if (apiError) {
        setApiError('');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'שליחת אישור נכשלה';
      setApiError(message);
    } finally {
      setConfirmingEventId('');
    }
  };

  useEffect(() => {
    let isRunning = false;

    const triggerReminderCheck = async () => {
      if (isRunning || modalOpenRef.current) {
        return;
      }

      isRunning = true;
      try {
        await fetch(toApiUrl('/api/notifications/check?client=1'), {
          method: 'GET',
          cache: 'no-store',
        });
      } catch {
      } finally {
        isRunning = false;
      }
    };

    void triggerReminderCheck();
    const timer = setInterval(() => {
      void triggerReminderCheck();
    }, 60_000);

    return () => {
      clearInterval(timer);
    };
  }, []);

  const weekRangeStartLabel = toDisplayDate(weekStart);
  const weekRangeEndLabel = toDisplayDate(addDays(weekStart, 6));
  const weekRangeLabel = `${weekRangeStartLabel} – ${weekRangeEndLabel}`;
  const pushProfileLabel = pushUserName
    ? (roster.getMemberByAnyName(pushUserName)?.name || pushUserName)
    : '';

  const restoreCachedWeek = async (targetWeekStart: Date) => {
    try {
      const raw = localStorage.getItem(SCHEDULER_STORAGE_KEY) || await readScheduleCacheCopy();
      if (!raw) return false;
      const parsed = JSON.parse(raw) as PersistedStatePayload;
      const normalized = normalizePersistedState(parsed, targetWeekStart);
      const key = toIsoDate(targetWeekStart);
      const days = normalized.weeksData[key];
      if (!days) return false;
      setWeeksData((prev) => ({ ...prev, ...normalized.weeksData }));
      setScheduleLoadError(null);
      return days.some((day) => day.events.length > 0);
    } catch {
      return false;
    }
  };

  const refetchEventsFromDatabase = async (
    targetWeekStart: Date,
    options?: { attempt?: number },
  ) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), SCHEDULE_FETCH_TIMEOUT_MS);
    try {
      const weekStartIso = toIsoDate(targetWeekStart);
      const weekEndIso = toIsoDate(addDays(targetWeekStart, 6));
      const query = new URLSearchParams({
        weekStart: weekStartIso,
        start: weekStartIso,
        end: weekEndIso,
      });
      console.log('[API] GET /api/schedule -> start');
      const response = await fetch(toApiUrl(`/api/schedule?${query.toString()}`), {
        cache: 'no-store',
        signal: controller.signal,
      });
      const payload = await readJsonSafe(response);
      console.log('[API] GET /api/schedule ->', response.status, payload);
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed fetching events');
      }

      const allEventsRaw = (Array.isArray(payload?.events) ? payload.events : []) as ScheduleApiEvent[];
      const johnnySuppressedIds = new Set(
        allEventsRaw
          .filter(
            (e) =>
              e.title === JOHNNY_SUPPRESSED_TITLE &&
              typeof e.id === 'string' &&
              e.id.startsWith('johnny-'),
          )
          .map((e) => e.id),
      );
      const allEvents = allEventsRaw.filter((e) => e.title !== JOHNNY_SUPPRESSED_TITLE);
      const recurringRows = allEvents.filter((event) => {
        if (!parseMetadataBoolean(event.isRecurring)) return false;
        if (isBuiltinJohnnyEnabled() && isJohnnyScheduleTitle(String(event.title || '')) && event.dayIndex !== 5) return false;
        return true;
      });

    const templatesMap = new Map<string, RecurringTemplate>();
    recurringRows.forEach((event) => {
      const templateId = event.recurringTemplateId || event.id;
      if (!templatesMap.has(templateId)) {
        templatesMap.set(templateId, {
          templateId,
          persistedRowId: event.id,
          dayIndex: event.dayIndex,
          time: normalizeTimeForPicker(event.time),
          child: event.child,
          title: event.title,
          zoomLink: event.zoomLink,
          type: event.type,
          isRecurring: true,
          recurrenceIntervalWeeks: event.recurrenceIntervalWeeks,
          recurrenceAnchorDate: event.recurrenceAnchorDate,
          sendNotification: event.sendNotification ?? true,
          requireConfirmation: Boolean(event.requireConfirmation),
          reminderLeadMinutes: sanitizeReminderLead(event.reminderLeadMinutes),
          notificationCategory: normalizeNotificationCategory(event.notificationCategory)
            ?? undefined,
          endTime: event.endTime,
          location: event.location,
        });
      }
    });

      const templates = [...templatesMap.values()];
      const targetWeekKey = toIsoDate(targetWeekStart);
      const weekDays = createWeekDays(targetWeekStart, false, templates, {
        skipDefaultRecurringTemplates: true,
        johnnySuppressedIds,
      }).map((day) => ({
        ...day,
        events: [...day.events],
      }));

      allEvents
      .filter((event) => !parseMetadataBoolean(event.isRecurring))
      .forEach((event) => {
        const eventDate = parseEventDateKey(event.date);
        if (!eventDate) {
          return;
        }
        /** Calendar week of the stored date only — do not "slide" one-off rows into the viewed week by dayIndex
         *  (that made every non-recurring task appear on the same weekday in every week). */
        const eventWeekKey = toIsoDate(getWeekStart(eventDate));
        if (eventWeekKey !== targetWeekKey) {
          return;
        }
        const dayIndex = eventDate.getDay();
        if (isBuiltinJohnnyEnabled() && isJohnnyScheduleTitle(String(event.title || '')) && !String(event.id).startsWith('johnny-sat-')) {
          const aliases = johnnyIdAliases(targetWeekStart, dayIndex, event.time);
          const isThisWeekSlot = aliases.includes(String(event.id));
          const alreadyHasSlot = weekDays[dayIndex].events.some(
            (existing) =>
              isJohnnyScheduleTitle(String(existing.title || '')) &&
              johnnySlotFromTime(existing.time) === johnnySlotFromTime(event.time),
          );
          if (!isThisWeekSlot && alreadyHasSlot) {
            return;
          }
        }
        const mapped: SchedulerEvent = {
          id: event.id,
          date: toEventDateKey(eventDate),
          time: normalizeTimeForPicker(event.time),
          child: event.child,
          title: event.title,
          zoomLink: event.zoomLink,
          type: event.type,
          isRecurring: false,
          recurringTemplateId: undefined,
          completed: Boolean(event.completed),
          sendNotification: event.sendNotification ?? true,
          requireConfirmation: Boolean(event.requireConfirmation),
          reminderLeadMinutes: sanitizeReminderLead(event.reminderLeadMinutes),
          notificationCategory: normalizeNotificationCategory(event.notificationCategory)
            ?? undefined,
          league: event.league,
          notes: event.notes,
          endTime: event.endTime,
          location: event.location,
          eveningBefore: Boolean(event.eveningBefore),
        };
        const dayEvents = weekDays[dayIndex].events;
        const existingIdx = dayEvents.findIndex((e) => e.id === mapped.id);
        if (existingIdx >= 0) {
          dayEvents[existingIdx] = mapped;
        } else {
          dayEvents.push(mapped);
        }
        weekDays[dayIndex].events = sortEvents(dedupeJohnnyEventsForDay(dayEvents));
      });

      setRecurringTemplates(templates);
      setWeeksData((prev) => ({ ...prev, [targetWeekKey]: weekDays }));
      setScheduleLoadError(null);
      if (scheduleRetryTimerRef.current) {
        clearTimeout(scheduleRetryTimerRef.current);
        scheduleRetryTimerRef.current = null;
      }
      scheduleLoadedWeekKeyRef.current = targetWeekKey;
      setScheduleLoadedWeekKey(targetWeekKey);
      return true;
    } catch (error) {
      console.error('[API] GET /api/schedule client failed', error);
      await restoreCachedWeek(targetWeekStart);
      // Keep the saved week on screen and retry quietly. No yellow banner while that is happening.
      setScheduleLoadError(null);
      const attempt = options?.attempt ?? 0;
      if (attempt < 3) {
        if (scheduleRetryTimerRef.current) clearTimeout(scheduleRetryTimerRef.current);
        scheduleRetryTimerRef.current = setTimeout(() => {
          scheduleRetryTimerRef.current = null;
          void refetchEventsFromDatabase(targetWeekStart, { attempt: attempt + 1 });
        }, 4000 * (attempt + 1));
        return false;
      }
      const loadedKey = toIsoDate(targetWeekStart);
      scheduleLoadedWeekKeyRef.current = loadedKey;
      setScheduleLoadedWeekKey(loadedKey);
      return false;
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const shareInstallLinkOnWhatsApp = async () => {
    const url = window.location.origin;
    const title = branding.app_title || 'הלו״ז המשפחתי שלנו';
    const lines = [
      'היי! הנה הקישור ללוח הזמנים המשפחתי שלנו:',
      '',
      'כדי להתקין כאפליקציה בנייד:',
      "באייפון: לוחצים על כפתור השיתוף (ריבוע עם חץ) ⭢ 'הוסף למסך הבית'",
      "באנדרואיד: לוחצים על 3 הנקודות בדפדפן ⭢ 'התקן אפליקציה' / 'הוסף למסך הבית'",
    ];
    if (sessionRole === 'admin' && includeInviteInShare) {
      setShareInstallBusy(true);
      try {
        const res = await fetch('/api/auth/invites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ intendedFor: inviteShareFor.trim() || null }),
        });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !data.url) {
          setApiError(data.error || 'יצירת קישור ההזמנה נכשלה');
          return;
        }
        const inviteUrl = `${window.location.origin}${data.url}`;
        lines.push(
          '',
          inviteShareFor.trim() ? `קישור הזמנה עבור ${inviteShareFor.trim()} (בתוקף ל-7 ימים):` : 'קישור הזמנה ליצירת חשבון (בתוקף ל-7 ימים):',
          inviteUrl,
          'כל מי שיש לו את קישור ההזמנה יכול ליצור חשבון.',
        );
      } finally {
        setShareInstallBusy(false);
      }
    }
    const text = lines.join('\n');

    const shareFile = await fileFromBrandingIcon(branding.app_icon);
    const shareData: ShareData = { title, text, url };
    if (
      shareFile
      && typeof navigator.canShare === 'function'
      && navigator.canShare({ files: [shareFile] })
    ) {
      shareData.files = [shareFile];
    }

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share(shareData);
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }
        if (shareData.files) {
          try {
            await navigator.share({ title, text, url });
            return;
          } catch (retryError) {
            if (retryError instanceof DOMException && retryError.name === 'AbortError') {
              return;
            }
          }
        }
      }
    }

    const whatsappText = `${text}\n\n${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(whatsappText)}`, '_blank', 'noopener,noreferrer');
  };

  const handleManualRefresh = async () => {
    if (isRefreshing) {
      return;
    }

    setIsRefreshing(true);
    try {
      const ok = await refetchEventsFromDatabase(weekStart);
      if (ok) {
        setSuccessMessage('הלוח עודכן.');
        if (apiError) {
          setApiError('');
        }
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const syncIbasketballGames = async (file: File) => {
    if (ibasketballSyncBusy) return;
    setIbasketballSyncBusy(true);
    setIbasketballSyncStatus(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(toApiUrl('/api/sync-ibasketball'), { method: 'POST', body });
      const payload = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        added?: number;
        updated?: number;
        fetched?: number;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || payload.message || 'סנכרון האיגוד נכשל');
      }
      const text =
        payload.message ||
        `נמצאו ${payload.fetched ?? 0} משחקים בקובץ — נוספו ${payload.added ?? 0}, עודכנו ${payload.updated ?? 0}.`;
      setIbasketballSyncStatus({ kind: 'success', text });
      setSuccessMessage(text);
      await refetchEventsFromDatabase(weekStart);
    } catch (error) {
      const text = error instanceof Error ? error.message : 'סנכרון האיגוד נכשל';
      setIbasketballSyncStatus({ kind: 'error', text });
    } finally {
      setIbasketballSyncBusy(false);
      if (ibasketballFileRef.current) ibasketballFileRef.current.value = '';
    }
  };

  const upsertEventToDatabase = async (event: SchedulerEvent, dayIndex: number) => {
    try {
      console.log('[API] POST /api/schedule -> start', event);
      const parsedEventDate = parseEventDateKey(event.date);
      const normalizedApiDate = parsedEventDate
        ? toIsoDate(parsedEventDate)
        : toIsoDate(getNextOccurrenceDate(dayIndex, new Date()));
      /** `Boolean("false")` is true in JS — must match server `parseMetadataBoolean` / `parseBooleanValue`. */
      const isRecurringSave = parseMetadataBoolean(event.isRecurring);

      let response = await fetch(toApiUrl('/api/schedule'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: {
            ...event,
            date: normalizedApiDate,
            dayIndex,
            isRecurring: isRecurringSave,
            recurringTemplateId: isRecurringSave ? event.recurringTemplateId : undefined,
          },
        }),
      });

      if (!response.ok && (response.status === 404 || response.status === 405)) {
        response = await fetch(toApiUrl('/api/schedule'), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: {
              ...event,
              date: normalizedApiDate,
              dayIndex,
              isRecurring: isRecurringSave,
              recurringTemplateId: isRecurringSave ? event.recurringTemplateId : undefined,
            },
          }),
        });
      }

      const payload = await readJsonSafe(response);
      console.log('[API] POST /api/schedule ->', response.status, payload);
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed saving event');
      }

      return payload;
    } catch (error) {
      console.error('[API] POST /api/schedule client failed', error);
      throw error;
    }
  };

  const upsertJohnnyTombstone = async (source: SchedulerEvent, targetWeekStart: Date, dayIndex: number) => {
    const parsedEventDate = parseEventDateKey(source.date);
    const normalizedApiDate = parsedEventDate
      ? toIsoDate(parsedEventDate)
      : toIsoDate(addDays(targetWeekStart, dayIndex));
    const slotId = johnnyStableEventId(targetWeekStart, dayIndex, source.time);
    const tombstone: SchedulerEvent = {
      ...source,
      id: slotId,
      title: JOHNNY_SUPPRESSED_TITLE,
      isRecurring: false,
      recurringTemplateId: undefined,
      sendNotification: false,
    };
    const response = await fetch(toApiUrl('/api/schedule'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: {
          ...tombstone,
          date: normalizedApiDate,
          dayIndex,
        },
      }),
    });
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      throw new Error(payload?.error || 'Failed saving Johnny tombstone');
    }
    return payload;
  };

  const deleteEventFromDatabase = async (payload: { eventId: string; recurringTemplateId?: string }, deletePassword: string) => {
    try {
      const eventId = payload.eventId.trim();
      const recurringTemplateId = payload.recurringTemplateId?.trim();
      console.log('[API] DELETE /api/schedule -> start', { eventId, recurringTemplateId });
      const query = new URLSearchParams();
      if (eventId) {
        query.set('id', eventId);
      }
      if (recurringTemplateId) {
        query.set('recurringTemplateId', recurringTemplateId);
      }

      const response = await fetch(toApiUrl(`/api/schedule?${query.toString()}`), {
        method: 'DELETE',
        headers: {
          'x-delete-password': deletePassword,
        },
      });
      const body = await readJsonSafe(response);
      console.log('[API] DELETE /api/schedule ->', response.status, body);
      if (!response.ok) {
        throw new Error(body?.error || 'Failed deleting event');
      }
    } catch (error) {
      console.error('[API] DELETE /api/schedule client failed', error);
      throw error;
    }
  };

  const setEventCompletionInDatabase = async (eventId: string, completed: boolean) => {
    const confirmer = !isParentPushUser(pushUserName) && pushUserName ? pushUserName : undefined;

    const response = await fetch(toApiUrl('/api/schedule'), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: completed ? 'confirm' : 'unconfirm',
        eventId,
        confirmedBy: confirmer,
      }),
    });

    const payload = await readJsonSafe(response);
    if (!response.ok) {
      throw new Error(payload?.error || 'Failed updating completion');
    }

    return payload;
  };

  /** Optimistic UI: show a one-off event on the board immediately; the server sync happens in the background. */
  const addEventLocally = (event: SchedulerEvent) => {
    if (parseMetadataBoolean(event.isRecurring)) {
      return; // recurring series are materialised from templates by the refetch
    }
    const eventDate = parseEventDateKey(event.date);
    if (!eventDate) {
      return;
    }
    const eventWeekStart = getWeekStart(eventDate);
    const key = toIsoDate(eventWeekStart);
    setWeeksData((prev) => {
      const weekDays = prev[key]
        ? prev[key].map((day) => ({ ...day, events: [...day.events] }))
        : createWeekDays(eventWeekStart, false, recurringTemplates, { skipDefaultRecurringTemplates: true });
      const dayIdx = eventDate.getDay();
      const mapped: SchedulerEvent = {
        ...event,
        date: toEventDateKey(eventDate),
        time: normalizeTimeForPicker(event.time),
      };
      const list = weekDays[dayIdx].events;
      const existing = list.findIndex((e) => e.id === mapped.id);
      if (existing >= 0) {
        list[existing] = mapped;
      } else {
        list.push(mapped);
      }
      weekDays[dayIdx].events = sortEvents(list);
      return { ...prev, [key]: weekDays };
    });
  };

  const removeEventLocally = (eventId: string) => {
    setWeeksData((prev) => {
      const next: Record<string, DaySchedule[]> = {};
      Object.entries(prev).forEach(([key, week]) => {
        next[key] = week.map((day) => ({ ...day, events: day.events.filter((e) => e.id !== eventId) }));
      });
      return next;
    });
  };

  const handleSubmit = async (event: SchedulerEvent, dayIndex: number, targetWeekStart: Date) => {
    console.log('Action triggered:', 'save');
    setDbSyncStatus({ state: 'saving', message: 'שומר...' });
    addEventLocally(event);
    try {
      await upsertEventToDatabase(event, dayIndex);
      setDbSyncStatus({ state: 'saved', message: 'נשמר' });
      // Silent background sync; the optimistic row is already on screen.
      void refetchEventsFromDatabase(targetWeekStart).catch((err) => {
        console.error('[API] background refetch after save failed', err);
      });
    } catch (error) {
      console.error('[API] handleSubmit failed', error);
      removeEventLocally(event.id);
      // Restore the true server state (matters when this was an edit of an existing row).
      void refetchEventsFromDatabase(targetWeekStart).catch(() => {});
      setDbSyncStatus({ state: 'error', message: 'שמירה נכשלה' });
      throw error;
    }
  };

  const requestDeletePassword = useCallback((): Promise<string | null> => {
    return new Promise((resolve) => {
      deletePasswordResolverRef.current = resolve;
      setDeletePasswordInput('');
      setDeletePasswordModalOpen(true);
    });
  }, []);

  const finishDeletePasswordModal = useCallback((value: string | null) => {
    const resolve = deletePasswordResolverRef.current;
    deletePasswordResolverRef.current = null;
    setDeletePasswordModalOpen(false);
    setDeletePasswordInput('');
    resolve?.(value);
  }, []);

  const confirmDeletePasswordFromModal = useCallback(() => {
    const trimmed = deletePasswordInput.trim();
    if (!trimmed) {
      setApiError('יש להזין סיסמת מחיקה.');
      return;
    }
    setApiError('');
    finishDeletePasswordModal(trimmed);
  }, [deletePasswordInput, finishDeletePasswordModal]);

  const verifySettingsResetPassword = () => {
    const entered = window.prompt('הקלידי סיסמה לאיפוס הגדרות');
    if (entered === null) {
      return false;
    }

    const trimmed = entered.trim();
    if (trimmed !== '2101') {
      setApiError('סיסמה שגויה. איפוס הגדרות בוטל.');
      return false;
    }

    return true;
  };

  const resetSettingsWithPassword = () => {
    if (!verifySettingsResetPassword()) {
      return;
    }

    try {
      localStorage.removeItem(NOTIFICATION_SETTINGS_STORAGE_KEY);
      localStorage.removeItem(PUSH_PREFS_STORAGE_KEY);
      localStorage.removeItem(PUSH_USER_STORAGE_KEY);
    } catch {
      // no-op
    }

    setPushUserName('');
    setParentReceiveAll(true);
    setParentWatchChildren([...pushChildOptions()]);
    setReminderLeadMinutes(defaultPushLeadMinutes);
    setPushSound(defaultPushSound);
    setDefaultNotificationLevel(defaultNotificationLevelValue);
    setSuccessMessage('ההגדרות אופסו בהצלחה.');
    if (apiError) {
      setApiError('');
    }
  };

  const handleDelete = async (
    payload: {
      eventId: string;
      recurringTemplateId?: string;
      sourceEvent?: SchedulerEvent;
      sourceDayIndex?: number;
    },
    targetWeekStart: Date,
    afterDeleteApi?: () => void,
  ): Promise<boolean> => {
    console.log('Action triggered:', 'delete');
    const deletePassword = await requestDeletePassword();
    if (!deletePassword) {
      return false;
    }

    setDbSyncStatus({ state: 'saving', message: 'מוחק...' });
    const trimmedEventId = payload.eventId.trim();
    const trimmedTemplateId = payload.recurringTemplateId?.trim();
    try {
      await deleteEventFromDatabase(
        { eventId: trimmedEventId, recurringTemplateId: trimmedTemplateId },
        deletePassword,
      );

      void fetch(toApiUrl('/api/state'), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: trimmedEventId || undefined,
          recurringTemplateId: trimmedTemplateId || undefined,
        }),
      }).catch(() => {
        // Server snapshot cleanup is best-effort; schedule DB is authoritative.
      });

      const src = payload.sourceEvent;
      const srcDay = payload.sourceDayIndex;
      let johnnySlotIds: string[] = [];
      if (src && isJohnnyScheduleTitle(src.title)) {
        const dayIdx =
          typeof srcDay === 'number' && srcDay >= 0 && srcDay <= 6
            ? srcDay
            : (parseEventDateKey(src.date)?.getDay() ?? 0);
        johnnySlotIds = johnnyIdAliases(targetWeekStart, dayIdx, src.time);
        await upsertJohnnyTombstone(src, targetWeekStart, dayIdx);
      }

      afterDeleteApi?.();

      const targetWeekKey = toIsoDate(targetWeekStart);
      setWeeksData((prev) => {
        const tombstoneIds =
          johnnySlotIds.length ? new Set<string>(johnnySlotIds) : undefined;
        const weekDays = prev[targetWeekKey]
          ? prev[targetWeekKey].map((day) => ({ ...day, events: [...day.events] }))
          : createWeekDays(targetWeekStart, false, recurringTemplates, {
              skipDefaultRecurringTemplates: true,
              johnnySuppressedIds: tombstoneIds,
            });

        const nextWeekDays = weekDays.map((day) => ({
          ...day,
          events: day.events.filter((event) => {
            if (trimmedTemplateId) {
              return event.recurringTemplateId !== trimmedTemplateId && event.id !== trimmedEventId;
            }
            if (johnnySlotIds.length && (johnnySlotIds.includes(event.id) || event.id === trimmedEventId)) {
              return false;
            }
            return event.id !== trimmedEventId;
          }),
        }));

        return { ...prev, [targetWeekKey]: nextWeekDays };
      });

      setDbSyncStatus({ state: 'idle', message: '' });
      void refetchEventsFromDatabase(targetWeekStart).catch((err) => {
        console.error('[API] refetch after delete failed', err);
      });
      return true;
    } catch (error) {
      console.error('[API] handleDelete failed', error);
      setDbSyncStatus({ state: 'error', message: 'מחיקה נכשלה' });
      throw error;
    }
  };

  const loadUpcomingList = useCallback(async (options?: { silent?: boolean }) => {
    // Silent reloads (after an edit) keep the current list on screen and do not touch error messages.
    const silent = Boolean(options?.silent);
    if (!silent) {
      setUpcomingListLoading(true);
      setApiError('');
    }
    try {
      const listStart = toIsoDate(addDays(new Date(), -730));
      const listEnd = toIsoDate(addDays(new Date(), 180));
      const listQuery = new URLSearchParams({ start: listStart, end: listEnd });
      const listController = new AbortController();
      const listTimeout = setTimeout(() => listController.abort(), SCHEDULE_FETCH_TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetch(toApiUrl(`/api/schedule?${listQuery.toString()}`), {
          cache: 'no-store',
          signal: listController.signal,
        });
      } finally {
        clearTimeout(listTimeout);
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(payload?.error || 'טעינת המשימות נכשלה');
      }
      const raw = (Array.isArray(payload?.events) ? payload.events : []) as ScheduleApiEvent[];
      const next = raw
        .filter((e) => e.title !== JOHNNY_SUPPRESSED_TITLE)
        .sort(compareScheduleApiEventsByDateTime);
      setUpcomingListEvents(next);
    } catch (error) {
      if (silent) {
        console.warn('[UI] silent list reload failed', error);
        return;
      }
      console.warn('[UI] task list refresh failed; keeping the saved copy', error);
    } finally {
      if (!silent) {
        setUpcomingListLoading(false);
      }
    }
  }, []);

  const deleteFromUpcomingList = useCallback(
    async (event: ScheduleApiEvent) => {
      const parsed = parseEventDateKey(event.date);
      if (!parsed) {
        return;
      }
      const ws = getWeekStart(parsed);
      const tid = event.recurringTemplateId?.trim();
      try {
        const ok = await handleDelete(
          { eventId: event.id.trim(), recurringTemplateId: tid || undefined },
          ws,
        );
        if (ok) {
          setSuccessMessage('המשימה נמחקה.');
          await loadUpcomingList();
        }
      } catch {
        // handleDelete / deleteEventFromDatabase מסמנים שגיאה
      }
    },
    [handleDelete, loadUpcomingList],
  );

  useEffect(() => {
    if (showUpcomingListModal) {
      setUpcomingListTab('future');
      void loadUpcomingList();
    }
  }, [showUpcomingListModal, loadUpcomingList]);

  // "Past" = the event's calendar day is before today. Today onward counts as future.
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const isPastDay = (ev: ScheduleApiEvent) => {
    const d = parseEventDateKey(ev.date);
    return !d || d.getTime() < startOfToday.getTime();
  };
  const isRecurringListEvent = (ev: ScheduleApiEvent) =>
    parseMetadataBoolean(ev.isRecurring) || Boolean(ev.recurringTemplateId?.trim());
  const oneOffListEvents = upcomingListEvents.filter((ev) => !isRecurringListEvent(ev));
  const futureListEvents = oneOffListEvents.filter((ev) => !isPastDay(ev) && !ev.archived); // nearest first
  const pastListEvents = oneOffListEvents.filter(isPastDay).reverse(); // newest first
  /** Opens the regular edit dialog pre-filled from a row of the "כל המשימות" list. */
  const openEditFromList = (ev: ScheduleApiEvent) => {
    const rowDate = parseEventDateKey(ev.date);
    if (!rowDate) {
      setApiError('תאריך המשימה לא תקין, לא ניתן לערוך.');
      return;
    }
    const recurring = parseMetadataBoolean(ev.isRecurring);
    const interval = Number(ev.recurrenceIntervalWeeks);
    const intervalWeeks = recurring && Number.isInteger(interval) && interval >= 2 ? interval : undefined;

    // A recurring series is shown on its next real occurrence; one-off tasks on their own date.
    let shownDate = rowDate;
    if (recurring) {
      const dayIdx = rowDate.getDay();
      const base = getWeekStart(new Date());
      for (let k = 0; k < 60; k += 1) {
        const ws = addDays(base, 7 * k);
        if (!isRecurringTemplateActiveInWeek({ recurrenceIntervalWeeks: intervalWeeks, recurrenceAnchorDate: ev.recurrenceAnchorDate }, ws)) {
          continue;
        }
        const candidate = addDays(ws, dayIdx);
        if (candidate.getTime() >= startOfToday.getTime()) {
          shownDate = candidate;
          break;
        }
      }
    }

    const templateId = recurring ? (ev.recurringTemplateId?.trim() || ev.id) : undefined;
    setApiError('');
    setEditingEvent({
      sourceWeekKey: toIsoDate(getWeekStart(shownDate)),
      dayIndex: shownDate.getDay(),
      selectedDate: toIsoDate(shownDate),
      recurringWeekly: recurring,
      originalRecurringTemplateId: templateId,
      originalChild: String(ev.child),
      fromList: true,
      data: {
        id: ev.id,
        date: toEventDateKey(shownDate),
        time: normalizeTimeForPicker(ev.time),
        child: normalizeChildForSave(String(ev.child)),
        title: ev.title,
        zoomLink: ev.zoomLink,
        type: ev.type,
        isRecurring: recurring,
        recurringTemplateId: templateId,
        recurrenceIntervalWeeks: intervalWeeks,
        recurrenceAnchorDate: intervalWeeks ? ev.recurrenceAnchorDate : undefined,
        completed: Boolean(ev.completed),
        sendNotification: ev.sendNotification ?? true,
        requireConfirmation: Boolean(ev.requireConfirmation),
        reminderLeadMinutes: sanitizeReminderLead(ev.reminderLeadMinutes),
        notificationCategory: normalizeNotificationCategory(ev.notificationCategory)
          ?? undefined,
        league: ev.league,
        notes: ev.notes,
        endTime: ev.endTime,
        location: ev.location,
      },
    });
  };

  // Recurring: one row per series (template), ordered Sunday -> Saturday, then by time.
  const recurringListEvents = (() => {
    const seen = new Set<string>();
    return upcomingListEvents
      .filter(isRecurringListEvent)
      .filter((ev) => {
        const key = ev.recurringTemplateId?.trim() || ev.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort(
        (a, b) =>
          (Number(a.dayIndex) || 0) - (Number(b.dayIndex) || 0) ||
          normalizeTimeForPicker(a.time).localeCompare(normalizeTimeForPicker(b.time)),
      );
  })();
  const searchedListEvents = upcomingListEvents.filter((ev) => {
    const q = taskSearch.trim();
    if (!q) return true;
    return `${ev.title} ${ev.notes ?? ''} ${ev.location ?? ''} ${ev.date}`.includes(q);
  });
  const visibleListEvents = taskSearch.trim()
    ? searchedListEvents
    : upcomingListTab === 'future' ? futureListEvents : upcomingListTab === 'recurring' ? recurringListEvents : pastListEvents;

  const clearPastEvents = async () => {
    // Recurring series are skipped: deleting one would remove the whole series.
    const targets = pastListEvents.filter(
      (ev) => !parseMetadataBoolean(ev.isRecurring) && !ev.recurringTemplateId?.trim(),
    );
    if (targets.length === 0) {
      setApiError('אין משימות שעברו למחיקה (משימות קבועות לא נמחקות כאן).');
      return;
    }
    if (!window.confirm(`למחוק ${targets.length} משימות שעברו? הפעולה אינה הפיכה.`)) {
      return;
    }
    const deletePassword = await requestDeletePassword();
    if (!deletePassword) {
      return;
    }
    setDbSyncStatus({ state: 'saving', message: 'מוחק היסטוריה...' });
    setApiError('');
    try {
      for (const ev of targets) {
        await deleteEventFromDatabase({ eventId: ev.id.trim() }, deletePassword);
      }
      setSuccessMessage(`${targets.length} משימות שעברו נמחקו.`);
      setDbSyncStatus({ state: 'idle', message: '' });
      await loadUpcomingList();
      await refetchEventsFromDatabase(weekStart);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      setApiError(msg.includes('Invalid delete password') ? 'סיסמת המחיקה שגויה.' : 'מחיקת ההיסטוריה נכשלה.');
      setDbSyncStatus({ state: 'error', message: 'מחיקה נכשלה' });
      await loadUpcomingList();
    }
  };

  useEffect(() => {
    console.log('[UI] auto refetch trigger', { weekKey });

    if (autoRefetchInFlightRef.current && autoRefetchWeekKeyRef.current === weekKey) {
      return;
    }

    autoRefetchInFlightRef.current = true;
    autoRefetchWeekKeyRef.current = weekKey;

    const targetWeekStart = new Date(`${weekKey}T00:00:00`);
    void refetchEventsFromDatabase(targetWeekStart)
      .finally(() => {
        autoRefetchInFlightRef.current = false;
      });
  }, [weekKey]);

  useLayoutEffect(() => {
    if (!isHydrated || days.length === 0 || showScheduleLoading) {
      return;
    }

    const today = new Date();
    const currentWeekKey = toIsoDate(getWeekStart(today));
    if (weekKey !== currentWeekKey) {
      return;
    }

    const todayIndex = days.findIndex((day) => day.isoDate === todayIso);
    const index = todayIndex >= 0 ? todayIndex : today.getDay();
    let cancelled = false;

    const scrollToToday = () => {
      if (cancelled) {
        return false;
      }
      const targetDayCard = dayCardRefs.current[index] ?? document.getElementById('today-day-card');
      if (!targetDayCard) {
        return false;
      }
      const scroller = scheduleShellRef.current
        ?? targetDayCard.closest('.print-scheduler-shell')
        ?? (document.scrollingElement as HTMLElement | null);
      if (scroller) {
        const scrollerRect = scroller.getBoundingClientRect();
        const targetRect = targetDayCard.getBoundingClientRect();
        const top = scroller.scrollTop + (targetRect.top - scrollerRect.top) - 12;
        scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
      } else {
        targetDayCard.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' });
      }
      return true;
    };

    scrollToToday();
    const timers = [50, 200, 500, 1000, 2000].map((delay) => window.setTimeout(scrollToToday, delay));
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [isHydrated, weekKey, days.length, scheduleLoadedWeekKey, showScheduleLoading, todayIso]);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const parseInstructionFallback = (text: string): { targetWeekStart: Date; events: AiEvent[] } | null => {
    const timeMatch = extractTimesFromLine(text)[0];
    const child = detectChildFromText(text);
    if (!timeMatch || !child) {
      return null;
    }

    const normalizedTime = normalizeLooseClock(timeMatch);
    if (!normalizedTime) {
      return null;
    }

    const today = new Date();
    const hasTodayKeyword = text.includes('היום');
    const explicitDayIndex = getDayIndexFromText(text);
    if (!hasTodayKeyword && explicitDayIndex === null) {
      return null;
    }

    const dayIndex = hasTodayKeyword ? today.getDay() : explicitDayIndex!;
    const targetDate = hasTodayKeyword ? today : getNextOccurrenceDate(dayIndex, today);
    const targetWeekStart = getWeekStart(targetDate);
    const { type, title } = detectTypeAndTitle(text);

    return {
      targetWeekStart,
      events: [{ dayIndex, date: toIsoDate(targetDate), time: normalizedTime, child, title, type }],
    };
  };

  const renderChildBadges = (childKey: ChildKey) => {
    const keys = getChildKeys(childKey);
    if (keys.length > 1) {
      const config = memberVisual(childKey);
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 shadow-sm">
            <span {...colorDotProps(config.color, 'h-2.5 w-2.5')} />
            <span>{config.name}</span>
          </span>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {keys.map((baseKey) => {
          const config = memberVisual(baseKey);
          return (
            <span
              key={`${childKey}-${baseKey}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 shadow-sm"
            >
              <span {...colorDotProps(config.color, 'h-2.5 w-2.5')} />
              <span>{config.name}</span>
            </span>
          );
        })}
      </div>
    );
  };

  const exportAsImage = async () => {
    if (exportImageBusy) {
      return;
    }

    setExportImageBusy(true);
    try {
      const outputWidth = 1080;
      const outputHeight = 1080;
      const padding = 36;
      const titleHeight = 80;
      const fileName = `family-schedule-${weekKey}.png`;

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = outputWidth;
      exportCanvas.height = outputHeight;
      const context = exportCanvas.getContext('2d');
      if (!context) {
        setApiError('לא הצלחתי ליצור תמונה. נסי שוב.');
        return;
      }

      const canvasToBlob = async (canvas: HTMLCanvasElement) => {
        const fromBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png', 1));
        if (fromBlob) {
          return fromBlob;
        }

        const base64 = canvas.toDataURL('image/png');
        const res = await fetch(base64);
        return res.blob();
      };

      const downloadBlob = (blob: Blob) => {
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
      };

      const shareOrDownload = async (blob: Blob) => {
        const file = new File([blob], fileName, { type: 'image/png' });
        const canUseNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
        let shared = false;

        if (canUseNativeShare) {
          try {
            const canShareFiles = typeof navigator.canShare === 'function'
              ? navigator.canShare({ files: [file] })
              : false;
            if (canShareFiles) {
              await navigator.share({
                title: 'לו״ז שבועי',
                text: `לו״ז שבועי ${weekRangeLabel}`,
                files: [file],
              });
              shared = true;
            }
          } catch {
            shared = false;
          }
        }

        if (shared) {
          setSuccessMessage('התמונה מוכנה לשיתוף בוואטסאפ.');
          return;
        }

        downloadBlob(blob);
        setSuccessMessage('התמונה נשמרה להורדה.');
      };

      const drawFallbackImage = () => {
        const drawRoundedRect = (x: number, y: number, width: number, height: number, radius: number) => {
          const r = Math.min(radius, width / 2, height / 2);
          context.beginPath();
          context.moveTo(x + r, y);
          context.lineTo(x + width - r, y);
          context.quadraticCurveTo(x + width, y, x + width, y + r);
          context.lineTo(x + width, y + height - r);
          context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
          context.lineTo(x + r, y + height);
          context.quadraticCurveTo(x, y + height, x, y + height - r);
          context.lineTo(x, y + r);
          context.quadraticCurveTo(x, y, x + r, y);
          context.closePath();
        };

        const truncate = (value: string, maxLen: number) => {
          if (value.length <= maxLen) {
            return value;
          }
          return `${value.slice(0, maxLen - 1)}…`;
        };

        const childColorHex: Record<BaseChildKey, string> = {
          ravid: '#3b82f6',
          amit: '#22c55e',
          alin: '#ec4899',
          roi: '#f97316',
          sivan: '#8b5cf6',
        };

        const dayAccent = ['#c7d2fe', '#bfdbfe', '#bbf7d0', '#fde68a', '#fecaca', '#ddd6fe', '#fbcfe8'];

        context.fillStyle = '#eef2ff';
        context.fillRect(0, 0, outputWidth, outputHeight);

        drawRoundedRect(padding, padding, outputWidth - (padding * 2), titleHeight, 20);
        context.fillStyle = '#1e293b';
        context.fill();

        context.fillStyle = '#ffffff';
        context.font = 'bold 36px Arial';
        context.textAlign = 'right';
        context.textBaseline = 'middle';
        context.fillText('לו״ז שבועי משפחתי', outputWidth - (padding + 24), padding + 30);

        context.fillStyle = '#cbd5e1';
        context.font = '22px Arial';
        context.fillText(weekRangeLabel, outputWidth - (padding + 24), padding + 62);

        const gridTop = padding + titleHeight + 16;
        const gridHeight = outputHeight - gridTop - padding;
        const columns = 3;
        const rows = 3;
        const gap = 16;
        const cardWidth = Math.floor((outputWidth - (padding * 2) - (gap * (columns - 1))) / columns);
        const cardHeight = Math.floor((gridHeight - (gap * (rows - 1))) / rows);

        days.slice(0, 7).forEach((day, index) => {
          const row = Math.floor(index / columns);
          const col = index % columns;
          const rtlCol = (columns - 1) - col;
          const isLastSingleCard = index === 6;
          const x = isLastSingleCard
            ? Math.floor((outputWidth - cardWidth) / 2)
            : padding + (rtlCol * (cardWidth + gap));
          const y = gridTop + (row * (cardHeight + gap));

          drawRoundedRect(x, y, cardWidth, cardHeight, 18);
          context.fillStyle = '#ffffff';
          context.fill();
          context.strokeStyle = '#cbd5e1';
          context.lineWidth = 2;
          context.stroke();

          drawRoundedRect(x + 2, y + 2, cardWidth - 4, 36, 14);
          context.fillStyle = dayAccent[index % dayAccent.length] || '#dbeafe';
          context.fill();

          context.fillStyle = '#0f172a';
          context.font = 'bold 24px Arial';
          context.textAlign = 'right';
          context.textBaseline = 'top';
          context.fillText(day.dayName, x + cardWidth - 14, y + 12);

          context.fillStyle = '#475569';
          context.font = '20px Arial';
          context.textAlign = 'left';
          context.fillText(day.date, x + 14, y + 14);

          const cardEvents = [...day.events]
            .sort((a, b) => a.time.localeCompare(b.time))
            .slice(0, 4);

          if (cardEvents.length === 0) {
            context.fillStyle = '#94a3b8';
            context.font = '20px Arial';
            context.textAlign = 'center';
            context.fillText('אין משימות', x + (cardWidth / 2), y + (cardHeight / 2));
            return;
          }

          let lineY = y + 50;
          cardEvents.forEach((event) => {
            const childKeys = getChildKeys(event.child);
            const childName = childKeys.map((key) => memberVisual(key).name).join(' + ');
            const eventLine = truncate(`${event.time}  ${event.title}`, 27);
            const childLine = truncate(childName, 26);

            drawRoundedRect(x + 8, lineY - 4, cardWidth - 16, 44, 10);
            context.fillStyle = '#f8fafc';
            context.fill();

            let dotX = x + 18;
            childKeys.forEach((childKey) => {
              context.beginPath();
              context.arc(dotX, lineY + 19, 5, 0, Math.PI * 2);
              context.fillStyle = childColorHex[childKey];
              context.fill();
              dotX += 14;
            });

            context.fillStyle = '#0f172a';
            context.font = 'bold 18px Arial';
            context.textAlign = 'right';
            context.fillText(eventLine, x + cardWidth - 12, lineY);

            lineY += 22;
            context.fillStyle = '#64748b';
            context.font = '16px Arial';
            context.fillText(childLine, x + cardWidth - 12, lineY);

            lineY += 22;
            context.strokeStyle = '#e2e8f0';
            context.lineWidth = 1;
            context.beginPath();
            context.moveTo(x + 12, lineY);
            context.lineTo(x + cardWidth - 12, lineY);
            context.stroke();
            lineY += 10;
          });
        });
      };

      const scheduleElement = document.getElementById('schedule-table');
      if (scheduleElement) {
        try {
          if (typeof document !== 'undefined' && 'fonts' in document) {
            await (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready;
          }

          const sourceCanvas = await html2canvas(scheduleElement, {
            backgroundColor: '#ffffff',
            scale: Math.max(2, Math.min(3, window.devicePixelRatio * 1.5)),
            useCORS: true,
            logging: false,
            ignoreElements: (element) => element.classList?.contains('capture-ignore') ?? false,
          });

          context.fillStyle = '#f8fafc';
          context.fillRect(0, 0, outputWidth, outputHeight);
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = 'high';

          context.fillStyle = '#1e293b';
          context.font = 'bold 40px Arial';
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText('לו״ז שבועי משפחתי', outputWidth / 2, padding + 22);

          const availableWidth = outputWidth - (padding * 2);
          const availableHeight = outputHeight - (padding * 2) - titleHeight;
          const scale = Math.min(availableWidth / sourceCanvas.width, availableHeight / sourceCanvas.height);
          const renderWidth = Math.floor(sourceCanvas.width * scale);
          const renderHeight = Math.floor(sourceCanvas.height * scale);
          const offsetX = Math.floor((outputWidth - renderWidth) / 2);
          const offsetY = padding + titleHeight + Math.floor((availableHeight - renderHeight) / 2);

          context.drawImage(sourceCanvas, offsetX, offsetY, renderWidth, renderHeight);
        } catch {
          drawFallbackImage();
        }
      } else {
        drawFallbackImage();
      }

      const blob = await canvasToBlob(exportCanvas);
      if (!blob) {
        setApiError('לא הצלחתי לשמור את התמונה. נסי שוב.');
        return;
      }

      await shareOrDownload(blob);

      if (apiError) {
        setApiError('');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'יצירת תמונה לוואטסאפ נכשלה';
      setApiError(message || 'יצירת תמונה לוואטסאפ נכשלה');
    } finally {
      setExportImageBusy(false);
    }
  };

  const shiftWeek = (offset: number) => {
    setWeekStart((prev) => addDays(prev, offset * 7));
  };

  const mutateSchedule = async (key: string, targetWeekStart: Date) => {
    if (key !== '/api/schedule') {
      return;
    }

    await refetchEventsFromDatabase(targetWeekStart);
  };

  const hardRefreshScheduleAfterSuccess = async (targetWeekStart: Date) => {
    await mutateSchedule('/api/schedule', targetWeekStart);
  };

  const handleClearAll = async () => {
    const confirmed = window.confirm('למחוק את כל המשימות מהלו״ז?');
    if (!confirmed) {
      return;
    }

    const deletePassword = await requestDeletePassword();
    if (!deletePassword) {
      return;
    }

    try {
      console.log('Action triggered:', 'delete');
      setDbSyncStatus({ state: 'saving', message: 'Clearing database...' });
      console.log('[API] DELETE /api/schedule -> start clearAll');
      const response = await fetch(toApiUrl('/api/schedule?clearAll=true'), {
        method: 'DELETE',
        headers: {
          'x-delete-password': deletePassword,
        },
      });
      const payload = await readJsonSafe(response);
      console.log('[API] DELETE /api/schedule ->', response.status, payload);
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to clear events');
      }

      setRecurringTemplates([]);
      setWeeksData({
        [weekKey]: createWeekDays(weekStart, false, [], { skipDefaultRecurringTemplates: true }),
      });

      await refetchEventsFromDatabase(weekStart);
      setDbSyncStatus({ state: 'saved', message: 'Cleared' });
    } catch (error) {
      console.error('[API] DELETE /api/schedule clearAll client failed', error);
      setDbSyncStatus({ state: 'error', message: 'Failed' });
      const msg = error instanceof Error ? error.message : '';
      if (msg.includes('Invalid delete password')) {
        setApiError('סיסמת המחיקה שגויה.');
      } else {
        setApiError(formatSchedulePersistenceError(error));
      }
      return;
    }
    setSuccessMessage('הנתונים נוקו. ניתן להתחיל הזנה מחדש ללא הכפילויות הישנות.');
    if (apiError) {
      setApiError('');
    }
  };

  const handleClearImportedFixtures = async (childName: string): Promise<{ deleted: number } | null> => {
    const confirmed = window.confirm(`למחוק את המשחקים המיובאים של ${childName} מהלו״ז? אפשר לייבא את הקובץ מחדש אחר כך.`);
    if (!confirmed) {
      return null;
    }
    const deletePassword = await requestDeletePassword();
    if (!deletePassword) {
      return null;
    }
    try {
      setDbSyncStatus({ state: 'saving', message: 'מוחק משחקים מיובאים...' });
      const query = new URLSearchParams({ clearFixtures: '1', child: childName });
      const response = await fetch(toApiUrl(`/api/schedule?${query.toString()}`), {
        method: 'DELETE',
        headers: {
          'x-delete-password': deletePassword,
        },
      });
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to clear imported fixtures');
      }
      const deleted = Number(payload?.deleted) || 0;
      await refetchEventsFromDatabase(weekStart);
      setDbSyncStatus({ state: 'saved', message: 'נמחק' });
      setSuccessMessage(`נמחקו ${deleted} משחקים מיובאים של ${childName}. אפשר לייבא מחדש.`);
      if (apiError) {
        setApiError('');
      }
      return { deleted };
    } catch (error) {
      console.error('[API] DELETE imported fixtures failed', error);
      setDbSyncStatus({ state: 'error', message: 'Failed' });
      const msg = error instanceof Error ? error.message : '';
      if (msg.includes('Invalid delete password')) {
        setApiError('סיסמת המחיקה שגויה.');
      } else {
        setApiError(formatSchedulePersistenceError(error));
      }
      return null;
    }
  };

  const persistAiEventsToDatabase = async (
    events: AiEvent[],
    targetWeekStart: Date,
    scheduleFullText = '',
  ): Promise<string> => {
    setDbSyncStatus({ state: 'saving', message: 'Saving AI events...' });
    let normalizedEvents = events.map((e) => normalizeAiEventForImport(e, scheduleFullText));
    normalizedEvents = dedupeAiEvents(normalizedEvents);
    const twinMerged: AiEvent[] = [];
    for (const event of normalizedEvents) {
      const twin = twinMerged.find((other) =>
        other.date === event.date &&
        other.time === event.time &&
        other.title === event.title &&
        ((other.child === 'amit' && event.child === 'alin') || (other.child === 'alin' && event.child === 'amit')),
      );
      if (twin) {
        twin.child = 'amit_alin';
        continue;
      }
      twinMerged.push({ ...event });
    }
    normalizedEvents = twinMerged;
    const resolvedTargetWeekStart = resolveTargetWeekStartFromEvents(normalizedEvents, targetWeekStart);
    const persisted: AiEvent[] = [];
    await Promise.all(normalizedEvents.map(async (eventData) => {
      if (!Number.isInteger(eventData.dayIndex) || eventData.dayIndex < 0 || eventData.dayIndex > 6) {
        return;
      }
      const normalizedChild = coerceBaseChildKey(String(eventData.child ?? ''));

      const parsedEventDate = eventData.date ? parseEventDateKey(eventData.date) : null;
      const resolvedEventDate = parsedEventDate ?? addDays(resolvedTargetWeekStart, eventData.dayIndex);
      const eventDate = toEventDateKey(resolvedEventDate);
      const recurringTemplateId = eventData.recurringWeekly ? generateId() : undefined;
      const event: SchedulerEvent = {
        id: generateId(),
        date: toApiDateString(eventDate, resolvedEventDate),
        time: normalizeTimeForPicker(eventData.time),
        child: normalizeChildForSave(normalizedChild),
        title: eventData.title,
        notes: eventData.notes,
        type: normalizeTypeForStorage(eventData.type, eventData.title),
        isRecurring: parseMetadataBoolean(eventData.recurringWeekly),
        recurringTemplateId,
        completed: false,
        sendNotification: true,
        requireConfirmation: false,
      };

      await upsertEventToDatabase(event, eventData.dayIndex);
      persisted.push({ ...eventData, child: normalizedChild });
    }));

    setWeekStart(resolvedTargetWeekStart);
    await refetchEventsFromDatabase(resolvedTargetWeekStart);
    setDbSyncStatus({ state: 'saved', message: 'Saved' });
    return buildLocalBulkImportSummary(persisted, resolvedTargetWeekStart);
  };

  const openScheduleImportPreview = (baseText: string, events: AiEvent[], targetWeekStart: Date) => {
    const draftEvents = dedupeAiEvents(events.map((e) => normalizeAiEventForImport(e, baseText)));
    setScheduleImportPreview({ baseText, draftEvents, targetWeekStart });
    setIsChatOpen(true);
    setChatClarificationPending(null);
    setSuccessMessage(
      'לפני שמירה: בדקי את השיוך לכל ילד. אפשר לשנות בשורות או לשייך את כולן בבת אחת — ואז לחצי «אשר והוסף ללוח».',
    );
    setApiError('');
  };

  const updateSchedulePreviewChild = (index: number, child: BaseChildKey) => {
    setScheduleImportPreview((prev) => {
      if (!prev) {
        return null;
      }
      const next = [...prev.draftEvents];
      next[index] = { ...next[index], child };
      return { ...prev, draftEvents: next };
    });
  };

  const applySchedulePreviewChildToAll = (child: BaseChildKey) => {
    setScheduleImportPreview((prev) => {
      if (!prev) {
        return null;
      }
      return {
        ...prev,
        draftEvents: prev.draftEvents.map((e) => ({ ...e, child })),
      };
    });
  };

  const confirmScheduleImportPreview = async () => {
    if (!scheduleImportPreview || isSubmitting) {
      return;
    }
    const { baseText, draftEvents, targetWeekStart } = scheduleImportPreview;
    setIsSubmitting(true);
    try {
      const summary = await persistAiEventsToDatabase(draftEvents, targetWeekStart, baseText);
      const preview = dedupeAiEvents(draftEvents.map((e) => normalizeAiEventForImport(e, baseText)));
      const fallbackSummary = buildLocalBulkImportSummary(preview, targetWeekStart);
      setSuccessMessage(
        summary ||
          fallbackSummary ||
          `נוספו ${preview.length} משימות (זיהוי מקומי). בדקי את הלוח לפרטים.`,
      );
      setScheduleImportPreview(null);
      setInputText('');
      setSelectedImage(null);
      await hardRefreshScheduleAfterSuccess(targetWeekStart);
    } finally {
      setIsSubmitting(false);
    }
  };

  const sendMessageNow = async (text: string, imageFile: File | null) => {
    if ((!text && !imageFile) || isSubmitting || requestInFlightRef.current) {
      return;
    }
    if (scheduleImportPreview && (text.trim() || imageFile)) {
      setApiError('יש לאשר או לבטל את התצוגה המקדימה לפני שליחה חדשה.');
      return;
    }

    setApiError('');
    setSuccessMessage('');
    if (imageFile) {
      setChatClarificationPending(null);
    }

    requestInFlightRef.current = true;
    setIsSubmitting(true);

    try {
      const now = Date.now();
      const minRequestGap = 900;
      const waitMs = Math.max(0, minRequestGap - (now - lastApiRequestAtRef.current));
      if (waitMs > 0) {
        await delay(waitMs);
      }
      lastApiRequestAtRef.current = Date.now();

      if (chatClarificationPending && text.trim() && !imageFile) {
        const p = chatClarificationPending;
        const looksLikeNewSchedulePaste =
          text.length > 80 && /(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.test(text);
        if (!looksLikeNewSchedulePaste) {
          const { child, activityNote } = parseClarificationReply(text);
          let ev = p.draftEvents.map((e) => ({ ...e }));
          if (child) {
            ev = applyChildToDraftEvents(ev, child);
          }
          if (activityNote) {
            ev = applyActivityDetailToDraftEvents(ev, activityNote);
          }
          const mergedContext = `${p.baseText}\n${text}`;
          const effectiveHeader = child ?? resolveScheduleHeaderChild(p.baseText);
          const clar = buildScheduleClarification(mergedContext, effectiveHeader, ev);
          if (clar.questions.length > 0) {
            setChatClarificationPending({
              questions: clar.questions,
              baseText: p.baseText,
              draftEvents: ev,
              targetWeekStart: p.targetWeekStart,
            });
            setSuccessMessage(`עדיין חסר פרט:\n• ${clar.questions.join('\n• ')}`);
            setApiError('');
            setInputText('');
            return;
          }
          openScheduleImportPreview(mergedContext, ev, p.targetWeekStart);
          setInputText('');
          setSelectedImage(null);
          return;
        }
        setChatClarificationPending(null);
      }

      const headerChild = resolveScheduleHeaderChild(text);
      const localSchedule = parseComplexWhatsAppMessage(text, weekStart, headerChild);
      if (!imageFile && localSchedule && localSchedule.events.length > 0) {
        const clar = buildScheduleClarification(text, headerChild, localSchedule.events);
        if (clar.questions.length > 0) {
          setChatClarificationPending({
            questions: clar.questions,
            baseText: text,
            draftEvents: localSchedule.events,
            targetWeekStart: localSchedule.targetWeekStart,
          });
          setSuccessMessage(`לפני שמירה — נא להבהיר:\n• ${clar.questions.join('\n• ')}`);
          setApiError('');
          setInputText('');
          return;
        }
        openScheduleImportPreview(text, localSchedule.events, localSchedule.targetWeekStart);
        setInputText('');
        setSelectedImage(null);
        return;
      }

      setChatClarificationPending(null);
      const imagePart = imageFile ? await fileToGenerativePart(imageFile) : undefined;
      const outgoingText = text || 'נתח את התמונה והוסף אירועים ללו״ז';
      const response = await fetch(toApiUrl('/api/schedule'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: outgoingText,
          weekStart: weekKey,
          systemPrompt: buildAiOcrSystemPrompt(uiRoster),
          model: PRIMARY_GEMINI_MODEL,
          fallbackModel: FALLBACK_GEMINI_MODEL,
          imagePart,
        }),
      });

      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(payload?.error || 'שגיאה בעדכון הלו״ז');
      }

      const rawEvents = payload?.events ?? payload?.event ?? [];
      const events = (Array.isArray(rawEvents) ? rawEvents : [rawEvents]) as AiEvent[];
      if (events.length) {
        if (payload?.ok === true && payload?.preview !== true) {
          const previewRes = await fetch(toApiUrl('/api/import/preview'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ events }),
          });
          const previewPayload = await readJsonSafe(previewRes);
          setSmartImportEvents(Array.isArray(previewPayload?.events) ? previewPayload.events : []);
          setInputText('');
          setSelectedImage(null);
          return;
        } else {
          const targetWs = resolveTargetWeekStartFromEvents(events, weekStart);
          openScheduleImportPreview(outgoingText, events, targetWs);
          setInputText('');
          setSelectedImage(null);
          return;
        }
      } else {
        if (imageFile) {
          const fallbackEvents = getEnglishOcrFallbackEvents();
          openScheduleImportPreview('זיהוי מתמונה (ברירת מחדל)', fallbackEvents, weekStart);
          setInputText('');
          setSelectedImage(null);
          return;
        } else {
          setApiError('לא זוהו אירועים חדשים בטקסט. נסה ניסוח מפורט יותר.');
          return;
        }
      }

      setInputText('');
      setSelectedImage(null);
      await hardRefreshScheduleAfterSuccess(weekStart);
    } catch (error) {
      console.error('[API] POST /api/schedule client failed', error);
      const message = error instanceof Error ? error.message : 'לא הצלחתי לעדכן את הלו"ז';
      if (message.includes('429') || message.toLowerCase().includes('quota')) {
        setApiError('חריגה ממכסת Gemini (429). נסה שוב עוד מעט או כתוב ניסוח קצר וברור.');
      } else if ((message.includes('404') || message.toLowerCase().includes('not found')) && imageFile) {
        const fallbackEvents = getEnglishOcrFallbackEvents();
        openScheduleImportPreview('זיהוי מתמונה (fallback)', fallbackEvents, weekStart);
        setInputText('');
        setSelectedImage(null);
      } else if (message.includes('502') && imageFile) {
        const fallbackEvents = getEnglishOcrFallbackEvents();
        openScheduleImportPreview('זיהוי מתמונה (fallback)', fallbackEvents, weekStart);
        setInputText('');
        setSelectedImage(null);
      } else {
        setApiError(message);
      }
    } finally {
      requestInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSendMessage = () => {
    const text = inputText.trim();
    const imageFile = selectedImage;
    if ((!text && !imageFile) || isSubmitting || requestInFlightRef.current) {
      return;
    }

    void sendMessageNow(text, imageFile);
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (isSubmitting || requestInFlightRef.current) {
      return;
    }

    const file = event.target.files?.[0] || null;
    setSelectedImage(file);
    setChatClarificationPending(null);
    setScheduleImportPreview(null);
    if (successMessage) {
      setSuccessMessage('');
    }
    if (apiError) {
      setApiError('');
    }
  };

  const openCreateEventModal = (dayIndex: number) => {
    const selectedDate = toIsoDate(addDays(weekStart, dayIndex));
    setCreatingEvent({
      selectedDate,
      recurringWeekly: false,
      data: {
        time: '08:00',
        child: defaultChildKeyValue(),
        title: '',
        type: 'lesson',
        sendNotification: true,
        requireConfirmation: false,
        reminderLeadMinutes,
        notificationCategory: defaultNotificationLevel,
      },
    });
  };

  const saveCreatedEvent = async () => {
    console.log('Action triggered:', 'add');
    if (!creatingEvent) {
      console.warn('[UI] add aborted: creatingEvent is missing');
      return;
    }

    const title = creatingEvent.data.title.trim() || getDefaultTitleFromType(creatingEvent.data.type) || 'פעילות';
    if (!title) {
      console.warn('[UI] add aborted: missing title');
      setApiError('יש להזין כותרת למשימה לפני שמירה.');
      return;
    }

    const selectedDate = new Date(`${creatingEvent.selectedDate}T00:00:00`);
    if (Number.isNaN(selectedDate.getTime())) {
      console.warn('[UI] add aborted: invalid selectedDate', creatingEvent.selectedDate);
      setApiError('יש לבחור תאריך תקין לפני שמירה.');
      return;
    }

    const targetWeekStart = getWeekStart(selectedDate);
    const targetDayIndex = selectedDate.getDay();
    const recurringTemplateId = creatingEvent.recurringWeekly ? generateId() : undefined;
    const normalizedChild = normalizeChildForSave(creatingEvent.data.child);
    if (
      isJohnnyEventLike({ type: creatingEvent.data.type, title }) &&
      isRavidSaturdayMorning(targetDayIndex, creatingEvent.data.time, normalizedChild)
    ) {
      setApiError('רביד לא מוריד את ג׳וני בשבת בבוקר. אפשר לשבץ אותו בשבת בצהריים (13:00).');
      return;
    }
    const eventToSave: SchedulerEvent = {
      id: generateId(),
      date: toApiDateString(selectedDate, selectedDate),
      time: normalizeTimeForPicker(creatingEvent.data.time),
      child: normalizedChild,
      title,
      type: normalizeTypeForStorage(creatingEvent.data.type || 'lesson', title),
      isRecurring: creatingEvent.recurringWeekly,
      recurringTemplateId,
      completed: false,
      sendNotification: Boolean(creatingEvent.data.sendNotification),
      requireConfirmation: Boolean(creatingEvent.data.requireConfirmation),
      reminderLeadMinutes: sanitizeReminderLead(creatingEvent.data.reminderLeadMinutes),
      notificationCategory: normalizeNotificationCategory(creatingEvent.data.notificationCategory)
        ?? defaultNotificationLevel,
      endTime: creatingEvent.data.endTime,
      location: creatingEvent.data.location,
      eveningBefore: Boolean(creatingEvent.data.eveningBefore),
    };

    const candidateKeys = roster.getMemberKeysFromChildField(normalizedChild);
    const overlap = (weeksData[toIsoDate(getWeekStart(selectedDate))] ?? createWeekDays(getWeekStart(selectedDate), false, recurringTemplates, { skipDefaultRecurringTemplates: true }))
      .flatMap((day) => day.events)
      .find((event) => {
        if (event.date !== creatingEvent.selectedDate) return false;
        const keys = roster.getMemberKeysFromChildField(event.child);
        if (!keys.some((key) => candidateKeys.includes(key))) return false;
        return eventsOverlapInTime(
          { time: normalizeTimeForPicker(creatingEvent.data.time), endTime: creatingEvent.data.endTime },
          event,
        );
      });
    if (overlap) {
      const proceed = window.confirm(`יש חפיפה ל${memberVisual(normalizedChild).name}: ${overlap.title} ב-${overlap.time}. להמשיך בכל זאת?`);
      if (!proceed) return;
    }

    const targetWeekKey = toIsoDate(targetWeekStart);
    if (targetWeekKey !== weekKey) {
      setWeekStart(targetWeekStart);
    }

    // Close the dialog right away; the event appears on the board optimistically. If saving fails
    // the dialog reopens with the same data so nothing is lost.
    const creatingSnapshot = creatingEvent;
    setCreatingEvent(null);
    setSuccessMessage('המשימה נוספה ללו״ז.');
    try {
      console.log('[UI] add submit payload', { targetDayIndex, targetWeekStart: toIsoDate(targetWeekStart), eventToSave });
      await handleSubmit(eventToSave, targetDayIndex, targetWeekStart);
    } catch (error) {
      setSuccessMessage('');
      setCreatingEvent(creatingSnapshot);
      setApiError(formatSchedulePersistenceError(error));
      return;
    }

    if (apiError) {
      setApiError('');
    }
  };

  /** Shows an edited task in the "כל המשימות" list immediately (the real list is reloaded after the save). */
  const patchUpcomingListLocally = (updated: SchedulerEvent, date: Date) => {
    setUpcomingListEvents((prev) => {
      const patch: ScheduleApiEvent = {
        id: updated.id,
        date: toIsoDate(date),
        dayIndex: date.getDay(),
        time: updated.time,
        child: updated.child,
        title: updated.title,
        zoomLink: updated.zoomLink,
        type: updated.type,
        isRecurring: updated.isRecurring,
        recurringTemplateId: updated.recurringTemplateId,
        recurrenceIntervalWeeks: updated.recurrenceIntervalWeeks,
        recurrenceAnchorDate: updated.recurrenceAnchorDate,
        completed: updated.completed,
        sendNotification: updated.sendNotification,
        requireConfirmation: updated.requireConfirmation,
        reminderLeadMinutes: updated.reminderLeadMinutes,
        league: updated.league,
        notes: updated.notes,
        endTime: updated.endTime,
        location: updated.location,
      };
      const exists = prev.some((e) => e.id === updated.id);
      const next = exists ? prev.map((e) => (e.id === updated.id ? { ...e, ...patch } : e)) : [...prev, patch];
      return next.sort(compareScheduleApiEventsByDateTime);
    });
  };

  /** Re-materialises an edited recurring series in every week already loaded on the board. */
  const applyRecurringEditLocally = (updated: SchedulerEvent, dayIndex: number) => {
    const templateId = updated.recurringTemplateId || updated.id;
    const template: RecurringTemplate = {
      templateId,
      persistedRowId: updated.id,
      dayIndex,
      time: updated.time,
      child: updated.child,
      title: updated.title,
      zoomLink: updated.zoomLink,
      type: updated.type,
      isRecurring: true,
      recurrenceIntervalWeeks: updated.recurrenceIntervalWeeks,
      recurrenceAnchorDate: updated.recurrenceAnchorDate,
      sendNotification: updated.sendNotification,
      requireConfirmation: updated.requireConfirmation,
      reminderLeadMinutes: updated.reminderLeadMinutes,
      endTime: updated.endTime,
      location: updated.location,
    };
    setRecurringTemplates((prev) => [...prev.filter((t) => t.templateId !== templateId && t.persistedRowId !== updated.id), template]);
    setWeeksData((prev) => {
      const next: Record<string, DaySchedule[]> = {};
      Object.entries(prev).forEach(([key, week]) => {
        const ws = new Date(`${key}T00:00:00`);
        const days = week.map((day) => ({
          ...day,
          events: day.events.filter((e) => e.recurringTemplateId !== templateId && e.id !== updated.id),
        }));
        if (!Number.isNaN(ws.getTime()) && isRecurringTemplateActiveInWeek(template, ws)) {
          const date = addDays(ws, dayIndex);
          days[dayIndex].events = sortEvents([
            ...days[dayIndex].events,
            {
              id: updated.id,
              date: toEventDateKey(date),
              time: normalizeTimeForPicker(updated.time),
              child: updated.child,
              title: updated.title,
              zoomLink: updated.zoomLink,
              type: updated.type,
              isRecurring: true,
              recurringTemplateId: templateId,
              recurrenceIntervalWeeks: updated.recurrenceIntervalWeeks,
              recurrenceAnchorDate: updated.recurrenceAnchorDate,
              completed: false,
              sendNotification: updated.sendNotification ?? true,
              requireConfirmation: Boolean(updated.requireConfirmation),
              reminderLeadMinutes: sanitizeReminderLead(updated.reminderLeadMinutes),
            },
          ]);
        }
        next[key] = days;
      });
      return next;
    });
  };

  const saveEditedEvent = async () => {
    console.log('Action triggered:', 'edit');
    if (!editingEvent) {
      console.warn('[UI] edit aborted: editingEvent is missing');
      return;
    }

    if (editingEvent.data.completed) {
      setApiError('לא ניתן לערוך משימה שסומנה כבוצעה. ניתן ללחוץ על "בטל אישור".');
      return;
    }

    const trimmedTitle = editingEvent.data.title.trim() || getDefaultTitleFromType(editingEvent.data.type) || 'פעילות';
    if (!trimmedTitle) {
      console.warn('[UI] edit aborted: missing title');
      setApiError('יש להזין כותרת למשימה לפני שמירה.');
      return;
    }

    const selectedDate = new Date(`${editingEvent.selectedDate}T00:00:00`);
    if (Number.isNaN(selectedDate.getTime())) {
      console.warn('[UI] edit aborted: invalid selectedDate', editingEvent.selectedDate);
      setApiError('יש לבחור תאריך תקין לפני שמירה.');
      return;
    }

    const targetWeekStart = getWeekStart(selectedDate);
    const targetWeekKey = toIsoDate(targetWeekStart);
    const targetDayIndex = selectedDate.getDay();
    const normalizedChild = normalizeChildForSave(editingEvent.data.child);
    const requestedInterval = Number(editingEvent.data.recurrenceIntervalWeeks);
    const intervalWeeks = editingEvent.recurringWeekly && Number.isInteger(requestedInterval) && requestedInterval >= 2
      ? requestedInterval
      : undefined;
    const rawAnchor = editingEvent.data.recurrenceAnchorDate?.trim() || '';
    const anchorDate = intervalWeeks
      ? (/^\d{4}-\d{2}-\d{2}$/.test(rawAnchor) ? rawAnchor : editingEvent.selectedDate)
      : undefined;
    const updatedEvent: SchedulerEvent = {
      ...editingEvent.data,
      date: toApiDateString(selectedDate, selectedDate),
      child: normalizedChild,
      title: trimmedTitle,
      time: normalizeTimeForPicker(editingEvent.data.time),
      reminderLeadMinutes: sanitizeReminderLead(editingEvent.data.reminderLeadMinutes),
      notificationCategory: normalizeNotificationCategory(editingEvent.data.notificationCategory)
        ?? defaultNotificationLevel,
      isRecurring: editingEvent.recurringWeekly,
      recurringTemplateId: editingEvent.recurringWeekly
        ? (editingEvent.originalRecurringTemplateId ?? editingEvent.data.recurringTemplateId ?? generateId())
        : undefined,
      recurrenceIntervalWeeks: intervalWeeks,
      recurrenceAnchorDate: anchorDate,
    };

    if (isJohnnyEventLike(updatedEvent)) {
      if (isRavidSaturdayMorning(targetDayIndex, updatedEvent.time, normalizedChild)) {
        setApiError('רביד לא מוריד את ג׳וני בשבת בבוקר. אפשר לשבץ אותו בשבת בצהריים (13:00).');
        return;
      }

      // Built-in Johnny slots are generated in code; a one-off row with the same stable id overrides them.
      // (A "recurring" row would be ignored on reload, so the change would silently disappear.)
      if (updatedEvent.id.startsWith('johnny-')) {
        updatedEvent.isRecurring = false;
        updatedEvent.recurringTemplateId = undefined;

        const fromChild = editingEvent.originalChild;
        if (fromChild && isSwapChild(fromChild) && isSwapChild(normalizedChild) && fromChild !== normalizedChild) {
          setJohnnySwapPrompt({
            updatedEvent,
            targetDayIndex,
            targetWeekStart,
            fromChild,
            toChild: normalizedChild,
          });
          return;
        }
      }
    }

    const candidateKeys = roster.getMemberKeysFromChildField(normalizedChild);
    const overlap = (weeksData[targetWeekKey] ?? createWeekDays(targetWeekStart, false, recurringTemplates, { skipDefaultRecurringTemplates: true }))
      .flatMap((day) => day.events)
      .find((event) => {
        if (event.id === updatedEvent.id || event.date !== updatedEvent.date) return false;
        const keys = roster.getMemberKeysFromChildField(event.child);
        if (!keys.some((key) => candidateKeys.includes(key))) return false;
        return eventsOverlapInTime(updatedEvent, event);
      });
    if (overlap) {
      const proceed = window.confirm(`יש חפיפה ל${memberVisual(normalizedChild).name}: ${overlap.title} ב-${overlap.time}. להמשיך בכל זאת?`);
      if (!proceed) return;
    }

    const fromList = Boolean(editingEvent.fromList);
    // Edits started from the full list keep the board on the week the user is looking at.
    if (!fromList && targetWeekKey !== weekKey) {
      setWeekStart(targetWeekStart);
    }

    // Optimistic UI: the list and the board show the change right away; the save below confirms or rolls back.
    if (showUpcomingListModal) {
      patchUpcomingListLocally(updatedEvent, selectedDate);
    }
    if (updatedEvent.isRecurring) {
      applyRecurringEditLocally(updatedEvent, targetDayIndex);
    }

    try {
      console.log('[UI] edit submit payload', { targetDayIndex, targetWeekStart: toIsoDate(targetWeekStart), updatedEvent });
      await handleSubmit(updatedEvent, targetDayIndex, fromList ? weekStart : targetWeekStart);
    } catch (error) {
      setApiError(formatSchedulePersistenceError(error));
      if (showUpcomingListModal) {
        void loadUpcomingList({ silent: true }); // restore the true server state
      }
      return;
    }

    if (showUpcomingListModal) {
      void loadUpcomingList({ silent: true });
    }
    setEditingEvent(null);
    setSuccessMessage('המשימה עודכנה בהצלחה.');
    if (apiError) {
      setApiError('');
    }
  };

  /** Next future Johnny slot at the same time of day (morning vs morning) currently held by `toChild`. */
  const findNextJohnnySwapSlot = async (prompt: NonNullable<typeof johnnySwapPrompt>) => {
    const response = await fetch(toApiUrl('/api/schedule'), { cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload?.error || 'טעינת התורנויות נכשלה');
    }
    const raw = (Array.isArray(payload?.events) ? payload.events : []) as ScheduleApiEvent[];
    const suppressed = new Set(
      raw.filter((e) => e.title === JOHNNY_SUPPRESSED_TITLE && String(e.id).startsWith('johnny-')).map((e) => e.id),
    );
    const overrides = new Map(
      raw
        .filter((e) => e.title !== JOHNNY_SUPPRESSED_TITLE && String(e.id).startsWith('johnny-'))
        .map((e) => [e.id, e] as const),
    );

    const editedDate = parseEventDateKey(prompt.updatedEvent.date);
    if (!editedDate) {
      return null;
    }
    const slotTime = normalizeTimeForPicker(prompt.updatedEvent.time);
    const [eh, em] = slotTime.split(':').map(Number);
    const editedStart = new Date(editedDate.getFullYear(), editedDate.getMonth(), editedDate.getDate(), eh || 0, em || 0);
    const baseWeek = getWeekStart(editedDate);

    for (let k = 0; k < 12; k += 1) {
      const ws = addDays(baseWeek, 7 * k);
      const slots = buildJohnnyEvents(ws, suppressed).sort((a, b) => a.dayIndex - b.dayIndex);
      for (const { dayIndex, event } of slots) {
        if (normalizeTimeForPicker(event.time) !== slotTime) {
          continue;
        }
        const day = parseEventDateKey(event.date);
        if (!day) {
          continue;
        }
        const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), eh || 0, em || 0);
        if (start.getTime() <= editedStart.getTime()) {
          continue;
        }
        const currentChild = String(overrides.get(event.id)?.child ?? event.child);
        if (currentChild !== prompt.toChild) {
          continue;
        }
        if (isRavidSaturdayMorning(dayIndex, event.time, prompt.fromChild)) {
          continue;
        }
        return {
          event: { ...event, child: prompt.fromChild as ChildKey, isRecurring: false, recurringTemplateId: undefined },
          dayIndex,
          weekStart: ws,
        };
      }
    }
    return null;
  };

  const finishJohnnySwap = async (doSwap: boolean) => {
    const prompt = johnnySwapPrompt;
    if (!prompt || johnnySwapBusy) {
      return;
    }
    setJohnnySwapBusy(true);
    try {
      if (toIsoDate(prompt.targetWeekStart) !== weekKey) {
        setWeekStart(prompt.targetWeekStart);
      }
      // 1) the point change (always)
      await handleSubmit(prompt.updatedEvent, prompt.targetDayIndex, prompt.targetWeekStart);

      // 2) the balancing swap (optional)
      let message = 'התורנות עודכנה להיום בלבד.';
      if (doSwap) {
        const next = await findNextJohnnySwapSlot(prompt);
        if (next) {
          await handleSubmit(next.event, next.dayIndex, next.weekStart);
          const nextDate = parseEventDateKey(next.event.date);
          const nextLabel = nextDate ? `${dayNames[nextDate.getDay()]} ${toDisplayDate(nextDate)}` : 'בהמשך';
          message = `בוצעה החלפה: ${memberVisual(prompt.fromChild).name} מורידה את ג׳וני ב${nextLabel} (${next.event.time}) במקום ${memberVisual(prompt.toChild).name}.`;
        } else {
          message = 'התורנות עודכנה. לא נמצאה תורנות עתידית מתאימה להחלפה.';
        }
      }
      setJohnnySwapPrompt(null);
      setEditingEvent(null);
      setSuccessMessage(message);
      if (apiError) {
        setApiError('');
      }
    } catch (error) {
      setJohnnySwapPrompt(null);
      setApiError(formatSchedulePersistenceError(error));
    } finally {
      setJohnnySwapBusy(false);
    }
  };

  const undoCompletedEvent = async () => {
    if (!editingEvent) {
      return;
    }

    const selectedDate = new Date(`${editingEvent.selectedDate}T00:00:00`);
    const targetWeekStart = Number.isNaN(selectedDate.getTime()) ? weekStart : getWeekStart(selectedDate);

    setDbSyncStatus({ state: 'saving', message: 'Updating completion...' });
    try {
      await setEventCompletionInDatabase(editingEvent.data.id, false);
      await refetchEventsFromDatabase(targetWeekStart);
      setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, completed: false } }) : prev);
      setDbSyncStatus({ state: 'saved', message: 'Updated' });
      setSuccessMessage('אישור המשימה בוטל.');
    } catch {
      setDbSyncStatus({ state: 'error', message: 'Failed' });
      setApiError('עדכון סטטוס משימה נכשל. נסה שוב.');
    }
  };

  const deleteEditedEvent = async () => {
    console.log('Action triggered:', 'delete');
    if (!editingEvent) {
      return;
    }

    const deletingEventId = editingEvent.data.id.trim();
    const existingTemplateId = (editingEvent.originalRecurringTemplateId ?? editingEvent.data.recurringTemplateId)?.trim();
    const selectedDate = new Date(`${editingEvent.selectedDate}T00:00:00`);
    const deleteTargetWeekStart = Number.isNaN(selectedDate.getTime()) ? weekStart : getWeekStart(selectedDate);

    try {
      const deleted = await handleDelete(
        {
          eventId: deletingEventId,
          recurringTemplateId: existingTemplateId,
          sourceEvent: editingEvent.data,
          sourceDayIndex: editingEvent.dayIndex,
        },
        deleteTargetWeekStart,
        () => {
          setEditingEvent(null);
          setDbSyncStatus({ state: 'idle', message: '' });
        },
      );
      if (!deleted) {
        return;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (msg.includes('Invalid delete password')) {
        setApiError('סיסמת המחיקה שגויה.');
      } else {
        setApiError('מחיקה מבסיס הנתונים נכשלה. נסה שוב.');
      }
      return;
    }

    setSuccessMessage('המשימה נמחקה מהלו״ז.');
  };

  return (
    <div
      ref={scheduleShellRef}
      id="app-scroll-root"
      className="print-scheduler-shell h-dvh w-full max-w-full overflow-x-hidden overflow-y-auto overscroll-y-none bg-[#f8fafc] px-3 pt-3 pb-20 md:px-4 md:pt-4 md:pb-24 dir-rtl"
      dir="rtl"
    >
      <div className="max-w-6xl mx-auto mb-3 w-full min-w-0 print:hidden">
        {pendingReminderConfirmation && (
          <div className="mb-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3 flex items-center justify-between gap-3">
            <div className="text-sm text-indigo-900 font-semibold">
              התקבלה תזכורת למשימה. לחצו לאישור צפייה.
            </div>
            <button
              type="button"
              onClick={() => { void confirmReminderSeen(); }}
              disabled={confirmingReminderSeen}
              className="shrink-0 rounded-lg bg-indigo-600 text-white px-3 py-1.5 text-sm font-semibold hover:bg-indigo-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {confirmingReminderSeen ? 'שולח אישור...' : 'אישרתי שראיתי'}
            </button>
          </div>
        )}
        <div className="flex w-full min-w-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            className="h-10 w-10 shrink-0 rounded-full bg-slate-800 text-white shadow-md hover:bg-slate-700 transition flex items-center justify-center"
            aria-label="פתח הגדרות"
          >
            <Settings size={17} />
          </button>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-0.5">
            <AppIconView icon={branding.app_icon} size={32} className="shrink-0 shadow-sm border border-slate-200" />
            <h1 className="min-w-0 truncate text-sm sm:text-2xl font-black text-slate-800 tracking-tight text-center">
              {branding.app_title}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => { void handleManualRefresh(); }}
            disabled={isRefreshing}
            className="h-9 shrink-0 rounded-full bg-white border border-slate-200 text-slate-700 shadow-sm hover:bg-slate-50 transition print:hidden flex items-center justify-center gap-1 px-2 sm:px-3 disabled:opacity-60 disabled:cursor-not-allowed"
            aria-label="רענן"
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
            <span className="hidden text-xs font-bold sm:inline">רענן</span>
          </button>
          <button
            type="button"
            onClick={switchDeviceUser}
            className="h-9 min-w-[3.25rem] max-w-[5.75rem] sm:max-w-[9.5rem] shrink-0 truncate rounded-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            aria-label="החלף משתמש במכשיר זה"
            title="החלף משתמש במכשיר זה"
          >
            {pushProfileLabel || 'בחרו משתמש'}
          </button>
        </div>
        <div className="mt-3 flex justify-center">
          <div className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-white border border-slate-200 shadow-sm p-1">
            <button
              type="button"
              onClick={() => shiftWeek(-1)}
              className="h-10 w-10 shrink-0 rounded-full hover:bg-slate-100 text-slate-700 transition flex items-center justify-center"
              aria-label="שבוע קודם"
            >
              <ChevronRight size={20} />
            </button>
            <div className="min-w-0 px-1 sm:px-6 text-center text-slate-800 font-extrabold text-sm sm:text-xl tracking-tight">
              <bdi dir="ltr">{weekRangeStartLabel} – {weekRangeEndLabel}</bdi>
            </div>
            <button
              type="button"
              onClick={() => shiftWeek(1)}
              className="h-10 w-10 shrink-0 rounded-full hover:bg-slate-100 text-slate-700 transition flex items-center justify-center"
              aria-label="שבוע הבא"
            >
              <ChevronLeft size={20} />
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto mb-2 w-full min-w-0 bg-white border border-slate-200 rounded-2xl p-2 shadow-sm print:hidden space-y-2">
        <div className="rounded-2xl bg-white border border-slate-200 p-2.5 shadow-sm flex w-full min-w-0 flex-col gap-2">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowUpcomingListModal(true)}
              className="h-9 w-9 shrink-0 rounded-full bg-indigo-600 text-white shadow-md hover:bg-indigo-700 transition flex items-center justify-center"
              aria-label="כל המשימות מהמסד"
            >
              <ClipboardList size={17} />
            </button>
            <button
              type="button"
              onClick={() => smartImportFileRef.current?.click()}
              className="h-9 shrink-0 px-2.5 rounded-full bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              ייבוא לוח
            </button>
            <button
              type="button"
              onClick={() => {
                setShowMonthView(true);
                const now = new Date();
                const from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
                const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
                const to = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
                void fetch(toApiUrl(`/api/tasks?from=${from}&to=${to}`), { cache: 'no-store' })
                  .then((res) => res.json())
                  .then((data: { tasks?: Array<{ id: string; date: string; time: string; title: string; child: string }> }) => {
                    setMonthTasks(Array.isArray(data.tasks) ? data.tasks : []);
                  })
                  .catch(() => setMonthTasks([]));
              }}
              className="h-9 shrink-0 px-2.5 rounded-full bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              חודש
            </button>
            <input
              value={boardSearch}
              onChange={(event) => setBoardSearch(event.target.value)}
              placeholder="חיפוש בלוח"
              className="h-9 min-w-0 flex-1 basis-[8.5rem] rounded-full border border-slate-300 px-3 text-xs"
            />
            <input
              ref={smartImportFileRef}
              type="file"
              accept="image/*,.pdf,.xlsx,.xls,.csv,.json,.txt"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                void (async () => {
                  setSmartImportBusy(true);
                  try {
                    const buffer = await file.arrayBuffer();
                    const bytes = new Uint8Array(buffer);
                    let binary = '';
                    bytes.forEach((b) => { binary += String.fromCharCode(b); });
                    const fileBase64 = btoa(binary);
                    const res = await fetch(toApiUrl('/api/import/preview'), {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        fileBase64,
                        fileMimeType: file.type,
                        fileName: file.name,
                        text: file.type.startsWith('text') || file.name.endsWith('.json') ? new TextDecoder().decode(bytes) : '',
                      }),
                    });
                    const payload = await readJsonSafe(res);
                    if (!res.ok) throw new Error(payload?.error || 'התצוגה המקדימה נכשלה');
                    setSmartImportEvents(Array.isArray(payload?.events) ? payload.events : []);
                  } catch (error) {
                    setApiError(error instanceof Error ? error.message : 'הייבוא נכשל');
                  } finally {
                    setSmartImportBusy(false);
                  }
                })();
              }}
            />
          </div>
          <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-2">
          {(Object.keys(roster.baseChildrenConfig) as BaseChildKey[]).map((childKey) => {
            const config = memberVisual(childKey);
            const isActive = selectedChildFilters.includes(childKey);
            return (
              <button
                key={childKey}
                type="button"
                aria-pressed={isActive}
                onClick={() => toggleChildFilter(childKey)}
                title={isActive ? 'לחצו שוב להסרה מהסינון' : `הוסף את ${config.name} לסינון`}
                className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 sm:py-2 shadow-sm transition ${
                  isActive
                    ? 'bg-slate-800 border-slate-800 ring-2 ring-offset-1 ring-slate-400'
                    : isShowingAll
                      ? 'bg-white border-slate-200 hover:bg-slate-50'
                      : 'bg-white border-slate-200 opacity-50 hover:opacity-100'
                }`}
              >
                <span {...colorDotProps(config.color, 'w-3 h-3')} />
                <span className={`text-sm font-bold ${isActive ? 'text-white' : 'text-slate-700'}`}>{config.name}</span>
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={isShowingAll}
            onClick={() => setSelectedChildFilters([])}
            className={`rounded-xl border px-2.5 py-1.5 sm:px-3 sm:py-2 text-sm font-bold shadow-sm transition ${
              isShowingAll
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            הצג הכל
          </button>
          </div>
        </div>

      </div>

      <div className="max-w-6xl mx-auto mb-4 print:hidden">
        <h2 className="text-base font-bold text-slate-700">לו״ז שבועי</h2>
      </div>

      {isSyncingSchedule && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-xs font-semibold text-slate-500 shadow print:hidden pointer-events-none">
          <RefreshCw size={12} className="animate-spin text-indigo-500" aria-hidden />
          מסנכרן…
        </div>
      )}
      {scheduleLoadError ? (
        <div className="max-w-6xl mx-auto mb-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 print:hidden">
          <span>הסנכרון עם השרת נכשל זמנית: {scheduleLoadError}</span>
          <button
            type="button"
            onClick={() => { void refetchEventsFromDatabase(weekStart); }}
            className="shrink-0 rounded-lg bg-amber-700 px-3 py-1 text-xs font-bold text-white hover:bg-amber-800 transition"
          >
            נסה שוב
          </button>
        </div>
      ) : null}
      {showScheduleLoading ? (
        <div className="max-w-6xl mx-auto py-16 flex flex-col items-center justify-center gap-2 text-slate-600 print:hidden">
          <RefreshCw size={22} className="animate-spin text-indigo-600" aria-hidden />
          <span className="text-sm font-semibold">טוען לו״ז מהשרת…</span>
        </div>
      ) : (
      <div id="schedule-table" className="printable-schedule max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {days.map((day, dayIndex) => {
          const currentCellDate = toEventDateKey(new Date(`${day.isoDate}T00:00:00`));
          const visibleEvents = day.events.filter((event) => {
            const isRecurringEvent = parseMetadataBoolean(event.isRecurring);
            const matchesChild =
              isShowingAll || getChildKeys(event.child).some((key) => selectedChildFilters.includes(key));
            if (!matchesChild) {
              return false;
            }
            if (boardSearch.trim()) {
              const hay = `${event.title} ${event.notes || ''} ${event.location || ''} ${memberVisual(event.child).name}`.toLowerCase();
              if (!hay.includes(boardSearch.trim().toLowerCase())) return false;
            }
            if (isRecurringEvent) {
              return true;
            }
              return normalizeEventDateKey(event.date, new Date(`${day.isoDate}T00:00:00`)) === currentCellDate;
          });

          const isToday = day.isoDate === todayIso;
          return (
          <div
            key={day.isoDate}
            ref={(element) => {
              dayCardRefs.current[dayIndex] = element;
            }}
            id={isToday ? 'today-day-card' : undefined}
            className={`bg-white rounded-3xl shadow-xl overflow-hidden border print-day-card flex flex-col min-h-[280px] ${
              isToday
                ? 'border-indigo-400 ring-2 ring-indigo-400 ring-offset-2 ring-offset-[#f8fafc]'
                : 'border-slate-100 ring-1 ring-slate-200'
            }`}
          >
            <div className={`text-white p-4 flex justify-between items-center shrink-0 ${isToday ? 'bg-indigo-700' : 'bg-[#1e293b]'}`}>
              <span className="font-bold text-lg flex items-center gap-2">
                {day.dayName}
                {isToday ? (
                  <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-extrabold tracking-wide">היום</span>
                ) : null}
              </span>
              <span className="text-sm font-mono opacity-70">{day.date}</span>
            </div>

            <div className="flex flex-col flex-1 min-h-0 print-day-content">
            <div
              className="p-4 space-y-3 min-h-[120px] max-h-[min(70dvh,720px)] overflow-y-auto print-day-content"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  openCreateEventModal(dayIndex);
                }
              }}
            >
              {visibleEvents.length === 0 && (
                <button
                  type="button"
                  onClick={() => openCreateEventModal(dayIndex)}
                  className="w-full text-sm text-slate-500 border border-dashed border-slate-300 rounded-2xl p-3 text-center hover:bg-slate-50 transition capture-ignore print-edit"
                >
                  אין אירועים כרגע — לחץ להוספת משימה
                </button>
              )}
              {visibleEvents.map((event) => {
                const mainIconColor = memberVisual(getChildKeys(event.child)[0]).iconColor;
                const eventLink = typeof event.zoomLink === 'string' ? event.zoomLink.trim() : '';
                const leagueBadge = matchStyleForEvent(event);
                return (
                  <div
                    key={event.id}
                    onClick={(clickEvent) => {
                      const target = clickEvent.target as HTMLElement;
                      if (target.closest('[data-confirm-button="1"]') || target.closest('[data-link-button="1"]')) {
                        return;
                      }

                      setEditingEvent({
                        sourceWeekKey: weekKey,
                        dayIndex,
                        selectedDate: day.isoDate,
                        data: {
                          ...event,
                          time: normalizeTimeForPicker(event.time),
                          child: normalizeChildForSave(String(event.child)),
                        },
                        recurringWeekly: parseMetadataBoolean(event.isRecurring),
                        originalRecurringTemplateId: event.recurringTemplateId,
                        originalChild: normalizeChildForSave(String(event.child)),
                      });
                    }}
                    className={`w-full text-right flex items-center justify-between p-3 rounded-2xl border transition print:pointer-events-none print-event-item ${
                      leagueBadge ? `${leagueBadge.wrapClass} hover:brightness-[0.98]` : 'bg-slate-50 border-transparent hover:border-slate-200'
                    }`}
                  >
                    <span className="text-slate-500 font-medium text-sm w-16">{event.time}{event.endTime ? `–${event.endTime}` : ''}</span>
                    <div className="flex-1 min-w-0 flex items-start gap-3">
                      {renderChildBadges(event.child)}
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          {event.completed && (
                            <span className={`${statusPillClassName} text-emerald-700 bg-emerald-50 border-emerald-200`}>בוצע</span>
                          )}
                          {leagueBadge && (
                            <span className={`${statusPillClassName} ${leagueBadge.pillClass}`}>{leagueBadge.text}</span>
                          )}
                          <span className="text-slate-700 font-semibold text-sm break-words whitespace-pre-wrap max-w-full">{event.title}</span>
                          {event.sendNotification !== false && (
                            <span className={`${statusPillClassName} text-indigo-700 bg-indigo-50 border-indigo-200`}>התראה</span>
                          )}
                          {event.requireConfirmation && (
                            <span className={`${statusPillClassName} text-amber-700 bg-amber-50 border-amber-200`}>אישור ילד</span>
                          )}
                          {parseMetadataBoolean(event.isRecurring) && (
                            <span className={`${statusPillClassName} text-blue-700 bg-blue-50 border-blue-200`}>קבוע</span>
                          )}
                          {event.requireConfirmation && !event.completed && (
                            <button
                              type="button"
                              data-confirm-button="1"
                              onClick={(buttonEvent) => {
                                buttonEvent.stopPropagation();
                                void confirmEventFromBoard(event);
                              }}
                              disabled={confirmingEventId === event.id}
                              className="rounded-lg bg-indigo-600 text-white px-2.5 py-1 text-xs font-semibold hover:bg-indigo-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {confirmingEventId === event.id ? 'שולח אישור...' : 'אישרתי שראיתי'}
                            </button>
                          )}
                          {!parseMetadataBoolean(event.isRecurring) && (
                            <button
                              type="button"
                              data-confirm-button="1"
                              onClick={(buttonEvent) => {
                                buttonEvent.stopPropagation();
                                const dayDate = new Date(`${day.isoDate}T00:00:00`);
                                void handleDelete(
                                  { eventId: event.id, sourceEvent: event, sourceDayIndex: dayIndex },
                                  Number.isNaN(dayDate.getTime()) ? weekStart : getWeekStart(dayDate),
                                  () => setDbSyncStatus({ state: 'idle', message: '' }),
                                );
                              }}
                              className="rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50 p-1 transition capture-ignore print:hidden"
                              title="מחק משימה"
                              aria-label={`מחק ${event.title}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                        {event.location ? (
                          <p className="text-[11px] leading-snug text-slate-500 break-words">{event.location}</p>
                        ) : null}
                        {event.notes ? (
                          <p className="text-[11px] leading-snug text-slate-500 break-words">{event.notes}</p>
                        ) : null}
                        {eventLink && (
                          <a
                            href={eventLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-link-button="1"
                            onClick={(linkEvent) => {
                              linkEvent.stopPropagation();
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 text-white px-3 py-1.5 text-xs font-semibold hover:bg-blue-700 transition max-w-full"
                          >
                            <Video size={14} />
                            פתח Zoom
                          </a>
                        )}
                      </div>
                    </div>
                    <div className={mainIconColor}>
                      {getEventIcon(event.type, event.title)}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-4 pb-4 pt-2 shrink-0 border-t border-slate-100 bg-white">
              <button
                type="button"
                onClick={() => openCreateEventModal(dayIndex)}
                className="w-full flex items-center justify-center gap-2 text-sm text-slate-600 border border-dashed border-slate-300 rounded-2xl p-2.5 hover:bg-slate-50 transition print:hidden capture-ignore print-edit"
              >
                <Plus size={16} /> הוסף משימה
              </button>
            </div>
            </div>
          </div>
        )})}
      </div>
      )}

      {showUpcomingListModal && (
        <div className="fixed inset-0 z-[60] bg-black/35 backdrop-blur-[1px] flex items-start sm:items-center justify-center p-3 pt-6 print:hidden">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-hidden flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200">
            <div className="shrink-0 flex justify-between items-center border-b border-slate-200 px-4 py-3 gap-2">
              <div>
                <h3 className="text-lg font-bold text-slate-800">כל המשימות (מהמסד)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  רשימה מלאה לפי מסד הנתונים, לסידור ומחיקה.
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => { void loadUpcomingList(); }}
                  disabled={upcomingListLoading}
                  className="h-9 px-2 rounded-lg text-slate-600 hover:bg-slate-100 text-xs font-bold disabled:opacity-50"
                >
                  רענון
                </button>
                <button
                  type="button"
                  onClick={() => setShowUpcomingListModal(false)}
                  className="h-8 w-8 rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200 flex items-center justify-center"
                  aria-label="סגור"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="shrink-0 px-4 py-2 border-b border-slate-100">
              <input
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder="חיפוש בכל המשימות, כולל ארכיון"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="shrink-0 flex items-center gap-2 border-b border-slate-200 px-4 py-2">
              {([
                { key: 'future', label: 'משימות עתידיות', count: futureListEvents.length },
                { key: 'recurring', label: 'משימות קבועות', count: recurringListEvents.length },
                { key: 'past', label: 'משימות שעברו', count: pastListEvents.length },
              ] as const).map((tab) => {
                const active = upcomingListTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setUpcomingListTab(tab.key)}
                    aria-pressed={active}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                      active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {tab.label}
                    <span className={`rounded-full px-1.5 text-xs ${active ? 'bg-white/25 text-white' : 'bg-white text-slate-600'}`}>
                      {tab.count}
                    </span>
                  </button>
                );
              })}
              {upcomingListTab === 'past' && pastListEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => { void clearPastEvents(); }}
                  disabled={dbSyncStatus.state === 'saving'}
                  className="mr-auto rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  מחק את כל המשימות שעברו
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3 min-h-0">
              {upcomingListLoading ? (
                <div className="flex flex-col items-center justify-center py-16 gap-2 text-slate-500">
                  <RefreshCw size={22} className="animate-spin text-indigo-600" />
                  <span className="text-sm font-semibold">טוען...</span>
                </div>
              ) : visibleListEvents.length === 0 ? (
                <p className="text-center text-slate-500 py-12 text-sm">
                  {upcomingListTab === 'future'
                    ? 'אין משימות עתידיות.'
                    : upcomingListTab === 'recurring'
                      ? 'אין משימות קבועות.'
                      : 'אין משימות שעברו.'}
                </p>
              ) : (
                <ul className="space-y-2">
                  {visibleListEvents.map((ev) => {
                    const evChildKeys = getChildKeys(String(ev.child));
                    const childKey = normalizeChildKey(String(ev.child)) ?? evChildKeys[0] ?? null;
                    const childName = evChildKeys.length > 1
                      ? memberVisual(String(ev.child)).name
                      : childKey ? memberVisual(childKey).name : String(ev.child);
                    const now = new Date();
                    const past = isEventStartInPast(ev, now);
                    const leagueBadge = matchStyleForEvent(ev);
                    return (
                      <li
                        key={ev.id}
                        className={`flex items-start gap-2 rounded-xl border p-3 text-right ${
                          ev.completed
                            ? 'border-slate-200 bg-slate-100/90 opacity-80'
                            : past
                              ? 'border-slate-200 bg-slate-50/80'
                              : 'border-emerald-200 bg-emerald-50/40'
                        }`}
                      >
                        <div className="shrink-0 mt-0.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditFromList(ev)}
                            disabled={dbSyncStatus.state === 'saving'}
                            className="h-9 w-9 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 hover:border-indigo-200 flex items-center justify-center disabled:opacity-50"
                            title="ערוך משימה"
                            aria-label={`ערוך ${ev.title}`}
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => { void deleteFromUpcomingList(ev); }}
                            disabled={dbSyncStatus.state === 'saving'}
                            className="h-9 w-9 rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50 flex items-center justify-center disabled:opacity-50"
                            title="מחק משימה"
                            aria-label={`מחק ${ev.title}`}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 justify-end">
                            {leagueBadge && (
                              <span className={`${statusPillClassName} ${leagueBadge.pillClass}`}>{leagueBadge.text}</span>
                            )}
                            <span className="text-sm font-extrabold text-slate-900 break-words">{ev.title}</span>
                            {ev.completed && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-800">בוצע</span>
                            )}
                            {!ev.completed && past && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-300 bg-white text-slate-600">עבר</span>
                            )}
                            {!ev.completed && !past && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200 bg-white text-emerald-800">עתידי</span>
                            )}
                            {parseMetadataBoolean(ev.isRecurring) && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-blue-800">קבוע</span>
                            )}
                          </div>
                          {ev.location ? (
                            <p className="text-[11px] leading-snug text-slate-500 break-words mt-0.5">{ev.location}</p>
                          ) : null}
                          {ev.notes ? (
                            <p className="text-[11px] leading-snug text-slate-500 break-words mt-0.5">{ev.notes}</p>
                          ) : null}
                          <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 justify-end">
                            <span className="font-semibold">
                              {upcomingListTab === 'recurring'
                                ? `${dayNames[Number(ev.dayIndex)] ?? formatUpcomingListDayLabel(ev.date)} · ${
                                  Number(ev.recurrenceIntervalWeeks) === 2
                                    ? 'כל שבועיים'
                                    : Number(ev.recurrenceIntervalWeeks) > 2
                                      ? `כל ${ev.recurrenceIntervalWeeks} שבועות`
                                      : 'כל שבוע'
                                }`
                                : formatUpcomingListDayLabel(ev.date)}
                            </span>
                            <span>·</span>
                            <span>{normalizeTimeForPicker(ev.time)}</span>
                            <span>·</span>
                            <span className={`inline-flex items-center gap-1 ${evChildKeys.length > 1 ? 'text-indigo-700' : childKey ? memberVisual(childKey).iconColor : 'text-slate-600'}`}>
                              <span {...colorDotProps(evChildKeys.length > 1 ? memberVisual(String(ev.child)).color : childKey ? memberVisual(childKey).color : 'bg-slate-400', 'h-2 w-2')} />
                              {childName}
                            </span>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="shrink-0 border-t border-slate-100 px-4 py-2.5 bg-slate-50 rounded-b-2xl">
              <p className="text-[11px] text-slate-500 text-center">
                מחיקה: לחיצה על הפח פותחת אישור סיסמת מחיקה (כמו בלוח השבועי).
              </p>
            </div>
          </div>
        </div>
      )}

      {showSettingsModal && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-start sm:items-center justify-center p-3 pt-6 print:hidden">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 space-y-3">
            <div className="sticky top-0 z-10 bg-white flex justify-between items-center border-b border-slate-200 pb-2">
              <h3 className="text-lg font-bold text-slate-800">הגדרות</h3>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="h-8 w-8 rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200 flex items-center justify-center"
                aria-label="סגור"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {([
                ['family', 'משפחה וצבעים'],
                ['access', 'גישה למיוז / API'],
                ['advanced', 'מתקדם'],
                ['help', 'עזרה'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSettingsTab(key)}
                  className={`rounded-lg px-2 py-1.5 text-xs font-bold ${settingsTab === key ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {settingsTab === 'family' && (
              <>
            <AppBrandingEditor value={branding} onSaved={saveAppBrandingFromUi} />

            <button
              type="button"
              onClick={() => {
                setShowSettingsModal(false);
                setShowFamilyEditor(true);
              }}
              className="w-full flex items-center justify-center gap-2 bg-slate-800 text-white font-bold px-4 py-2 rounded-lg hover:bg-slate-700 transition"
            >
              עריכת בני המשפחה
            </button>

            <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
              <div className="text-xs font-bold text-slate-700">ברירת מחדל להתראות</div>
              <p className="text-[11px] text-slate-500">הרמה הזו נבחרת במשימה חדשה. אפשר לשמוע כל צליל לפני הבחירה.</p>
              <NotificationLevelPicker
                name="default-notification-level"
                value={defaultNotificationLevel}
                onChange={setDefaultNotificationLevel}
              />
            </div>

            {notificationsApproved && (
              <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
                <div>
                  <div className="text-xs text-slate-500 mb-1">זמן התראה</div>
                  <select
                    value={reminderLeadMinutes}
                    onChange={(event) => setReminderLeadMinutes(sanitizeReminderLead(event.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-blue-400"
                  >
                    {reminderLeadOptions.map((minutes) => (
                      <option key={`settings-lead-${minutes}`} value={minutes}>{reminderLeadLabel(minutes)}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
              </>
            )}

            {settingsTab === 'access' && (
              <>
            <AccessSettingsPanel section="access" />
            <button
              type="button"
              onClick={switchDeviceUser}
              className="w-full flex items-center justify-center gap-2 bg-white border border-slate-300 text-slate-800 font-bold px-4 py-2 rounded-lg hover:bg-slate-50 transition"
            >
              החלף משתמש במכשיר זה
            </button>
              </>
            )}

            {settingsTab === 'advanced' && (
              <>
            <div className="space-y-1.5 border border-orange-200 rounded-xl p-2.5 bg-orange-50/60">
                <div className="text-xs font-bold text-orange-900">סנכרון משחקים מאיגוד הכדורסל</div>
                <p className="text-[11px] text-orange-800">
                  האתר חוסם הורדה מהשרת. פתחו את עמוד הליגה, לחצו «יצוא לאקסל», ואז העלו את הקובץ כאן.
                </p>
                {!isFriendDeployment() && (
                  <a
                    href={IBBA_YOUTH_TA_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center justify-center gap-2 bg-white text-orange-900 border border-orange-200 font-bold px-4 py-2 rounded-lg hover:bg-orange-100 transition"
                  >
                    <ExternalLink size={16} /> פתח עמוד ליגה להורדת אקסל (נערים ב&apos; — רביד ואריאל)
                  </a>
                )}
                {isFriendDeployment() && (
                  <>
                    <a
                      href={IBBA_YOUTH_TA_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full flex items-center justify-center gap-2 bg-white text-orange-900 border border-orange-200 font-bold px-4 py-2 rounded-lg hover:bg-orange-100 transition"
                    >
                      <ExternalLink size={16} /> עמוד ליגה — אריאל (נערים ב&apos; ת״א)
                    </a>
                    <a
                      href={IBBA_KIDS_CENTER_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full flex items-center justify-center gap-2 bg-white text-orange-900 border border-orange-200 font-bold px-4 py-2 rounded-lg hover:bg-orange-100 transition"
                    >
                      <ExternalLink size={16} /> עמוד ליגה — אלון (ילדים ב&apos; מרכז)
                    </a>
                  </>
                )}
                <input
                  ref={ibasketballFileRef}
                  type="file"
                  accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void syncIbasketballGames(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => ibasketballFileRef.current?.click()}
                  disabled={ibasketballSyncBusy}
                  className="w-full flex items-center justify-center gap-2 bg-orange-600 text-white font-bold px-4 py-2 rounded-lg hover:bg-orange-700 transition disabled:opacity-60"
                >
                  {ibasketballSyncBusy ? <RefreshCw size={18} className="animate-spin" /> : <Upload size={18} />}
                  {ibasketballSyncBusy
                    ? 'מסנכרן משחקים...'
                    : isFriendDeployment()
                      ? 'העלה קובץ אקסל מהאיגוד (אריאל / אלון)'
                      : 'העלה קובץ אקסל מהאיגוד'}
                </button>
                {ibasketballSyncStatus && (
                  <div
                    role="status"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold ${
                      ibasketballSyncStatus.kind === 'success'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-red-50 text-red-700 border-red-200'
                    }`}
                  >
                    {ibasketballSyncStatus.kind === 'success' ? '✅ ' : '⚠️ '}{ibasketballSyncStatus.text}
                  </div>
                )}
              </div>
            <button
              type="button"
              onClick={() => {
                void fetch('/api/backup', { cache: 'no-store' })
                  .then((res) => res.json())
                  .then((data) => {
                    const blob = new Blob([JSON.stringify(data.backup ?? data, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `family-scheduler-backup-${new Date().toISOString().slice(0, 10)}.json`;
                    link.click();
                    URL.revokeObjectURL(url);
                  });
              }}
              className="w-full rounded-lg bg-white border border-slate-300 text-xs font-bold px-3 py-2"
            >
              הורדת גיבוי JSON
            </button>
            <label className="block w-full rounded-lg bg-white border border-slate-300 text-xs font-bold px-3 py-2 text-center cursor-pointer">
              שחזור מקובץ גיבוי
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  const typed = window.prompt('להמשך השחזור הקלידו RESTORE');
                  if (typed !== 'RESTORE') return;
                  void file.text().then(async (text) => {
                    const backup = JSON.parse(text);
                    const res = await fetch('/api/backup/restore', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ backup: backup.backup ?? backup, confirm: 'RESTORE' }),
                    });
                    if (!res.ok) setApiError('השחזור נכשל');
                    else window.location.reload();
                  });
                }}
              />
            </label>
            <AccessSettingsPanel section="audit" />
            <button
              type="button"
              onClick={resetSettingsWithPassword}
              className="w-full rounded-xl bg-rose-600 px-3 py-2 text-sm font-bold text-white hover:bg-rose-700 transition"
            >
              איפוס הגדרות (עם סיסמה)
            </button>
              </>
            )}

            {settingsTab === 'help' && (
              <>
            <button
              type="button"
              onClick={() => { void installApp(); }}
              disabled={installBusy || isStandaloneApp}
              className={`w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-bold transition ${
                isStandaloneApp
                  ? 'bg-slate-100 text-slate-500 border border-slate-200 cursor-default'
                  : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 disabled:opacity-60'
              }`}
            >
              {isStandaloneApp ? 'האפליקציה כבר מותקנת ✓' : installBusy ? 'פותח התקנה...' : 'התקן אפליקציה'}
            </button>

            <div className="space-y-1.5">
              {sessionRole === 'admin' && (
                <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <label className="flex items-center gap-2 text-sm font-bold text-amber-900">
                    <input
                      type="checkbox"
                      checked={includeInviteInShare}
                      onChange={(event) => setIncludeInviteInShare(event.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    כלול קישור הזמנה
                  </label>
                  {includeInviteInShare && (
                    <>
                      <select
                        value={inviteShareFor}
                        onChange={(event) => setInviteShareFor(event.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="">למי ההזמנה (אופציונלי)</option>
                        {roster.members.map((member) => (
                          <option key={`share-invite-${member.key}`} value={member.name}>{member.name}</option>
                        ))}
                      </select>
                      <p className="text-[11px] text-amber-800">כל מי שיש לו את קישור ההזמנה יכול ליצור חשבון. הקישור בתוקף ל-7 ימים.</p>
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => { void shareInstallLinkOnWhatsApp(); }}
                disabled={shareInstallBusy}
                className="w-full flex items-center justify-center gap-2 bg-[#25D366] text-white font-bold border border-[#1ebe5a] px-4 py-2 rounded-lg shadow-sm hover:bg-[#1ebe5a] transition disabled:opacity-60"
              >
                <Share2 size={18} /> {shareInstallBusy ? 'יוצר קישור הזמנה...' : 'שתף קישור להתקנה בוואטסאפ'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSettingsModal(false);
                  void openPushIdentityPrompt();
                }}
                disabled={pushBusy}
                className="w-full flex items-center justify-center gap-2 bg-blue-50 text-blue-700 border border-blue-200 px-4 py-1.5 rounded-lg hover:bg-blue-100 transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {pushEnabled
                  ? `משתמש במכשיר: ${pushProfileLabel || 'לא נבחר'}`
                  : (pushBusy ? 'מפעיל התראות...' : 'הפעל התראות')}
              </button>
              <button
                type="button"
                onClick={() => { void sendTestPushNotification(); }}
                disabled={pushBusy || pushTestBusy}
                className="w-full flex items-center justify-center gap-2 bg-indigo-50 text-indigo-700 border border-indigo-200 px-4 py-1.5 rounded-lg hover:bg-indigo-100 transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {pushTestBusy ? 'שולח...' : 'שלח התראת בדיקה לנייד'}
              </button>
              {pushTestStatus && (
                <div
                  role="status"
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold ${
                    pushTestStatus.kind === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-red-50 text-red-700 border-red-200'
                  }`}
                >
                  {pushTestStatus.kind === 'success' ? '✅ ' : '⚠️ '}{pushTestStatus.text}
                </div>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="w-full flex items-center justify-center gap-2 bg-white border border-slate-200 px-4 py-1.5 rounded-lg hover:bg-slate-50 transition"
              >
                <Printer size={18} /> הדפסה
              </button>
              {pushProfileLabel && (
                <div className="text-xs text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-2 py-2 text-center">
                  פרופיל התראות: {pushProfileLabel}
                </div>
              )}
            </div>

            {canViewPresencePanel && (
              <div className="space-y-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-700">מי רשום ומי פעיל</div>
                <button
                  type="button"
                  onClick={() => { void refreshPresenceUsers(); }}
                  disabled={presenceBusy}
                  className="text-[11px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-600 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {presenceBusy ? 'טוען...' : 'רענן סטטוס'}
                </button>
              </div>

              {presenceUsers.filter((user) => user.registered).length === 0 ? (
                <div className="text-xs text-slate-500">אין משתמשים רשומים כרגע.</div>
              ) : (
                <div className="space-y-1.5">
                  {presenceUsers
                    .filter((user) => user.registered)
                    .map((user) => (
                      <div key={`presence-${user.userName}`} className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-sm font-semibold text-slate-700">
                          {roster.getMemberByAnyName(user.userName)?.name || user.userName}
                        </div>
                        <div className="flex flex-col items-end gap-0.5">
                          <div className={`text-[11px] font-bold ${user.hasSubscription ? 'text-indigo-600' : 'text-rose-600'}`}>
                            {user.hasSubscription ? 'פוש פעיל' : 'ללא פוש פעיל'}
                          </div>
                          <div className={`text-xs font-bold ${user.isOnline ? 'text-emerald-600' : 'text-slate-500'}`}>
                            {formatPresenceLastSeen(user.lastSeen, user.isOnline)}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              )}
                </div>
              )}

              </>
            )}
          </div>
        </div>
      )}

      {showMonthView && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-start sm:items-center justify-center p-3 print:hidden">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-800">תצוגת חודש</h3>
              <button type="button" onClick={() => setShowMonthView(false)} className="h-8 w-8 rounded-full bg-slate-100">×</button>
            </div>
            {monthTasks.length === 0 ? (
              <p className="text-sm text-slate-500">אין משימות בחודש הזה.</p>
            ) : (
              <ul className="space-y-1.5">
                {monthTasks.map((task) => (
                  <li key={task.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                    <span className="font-bold">{task.date}</span> · {task.time} · {memberVisual(task.child).name} · {task.title}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {showPushIdentityPrompt && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4 print:hidden">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-800">מי משתמש במכשיר זה?</h3>
              {pushUserName && (
                <button
                  type="button"
                  onClick={() => {
                    setShowPushIdentityPrompt(false);
                    setHasConfirmedPushIdentitySelection(false);
                  }}
                  className="text-slate-500 hover:text-slate-700"
                  aria-label="סגור"
                >
                  <X size={18} />
                </button>
              )}
            </div>

            <p className="text-xs text-slate-500">יש לבחור שם משתמש למכשיר כדי שסטטוס הפעילות יעבוד בצורה מדויקת.</p>

            <div className="grid grid-cols-2 gap-2">
              {roster.members.map((member) => (
                <button
                  key={`push-user-${member.key}`}
                  type="button"
                  onClick={() => selectPushUser(member.pushName)}
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${pushUserName === member.pushName ? 'bg-blue-50 border-blue-400 text-blue-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                >
                  {member.name}
                </button>
              ))}
            </div>

            {isParentPushUser(pushUserName) && (
              <div className="space-y-3 border border-slate-200 rounded-xl p-3 bg-slate-50">
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={parentReceiveAll}
                    onChange={(event) => setParentReceiveAll(event.target.checked)}
                  />
                  קבל/י את כל ההתראות של כל הילדים
                </label>

                {!parentReceiveAll && (
                  <div>
                    <div className="text-xs text-slate-500 mb-2">בחר/י ילדים למעקב:</div>
                    <div className="flex flex-wrap gap-2">
                      {roster.children.map((child) => {
                        const checked = parentWatchChildren.includes(child.pushName);
                        return (
                          <button
                            key={`watch-${child.key}`}
                            type="button"
                            onClick={() => toggleParentTrackedChild(child.pushName)}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${checked ? 'bg-indigo-50 border-indigo-400 text-indigo-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                          >
                            {child.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowPushIdentityPrompt(false);
                  setHasConfirmedPushIdentitySelection(false);
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 transition"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={() => { void confirmEnablePushNotifications(); }}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700 transition"
              >
                {pushEnabled ? 'שמור פרופיל' : 'הפעל התראות'}
              </button>
            </div>
          </div>
        </div>
      )}


      {smartImportEvents && (
        <ImportPreviewModal
          events={smartImportEvents}
          busy={smartImportBusy}
          onCancel={() => setSmartImportEvents(null)}
          onConfirm={(payload) => {
            void (async () => {
              setSmartImportBusy(true);
              try {
                const res = await fetch(toApiUrl('/api/import/commit'), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                const data = await readJsonSafe(res);
                if (!res.ok) throw new Error(data?.error || 'הייבוא נכשל');
                setSmartImportEvents(null);
                setSuccessMessage(`יובאו ${data?.saved ?? 0} משימות.`);
                await refetchEventsFromDatabase(weekStart);
              } catch (error) {
                setApiError(error instanceof Error ? error.message : 'הייבוא נכשל');
              } finally {
                setSmartImportBusy(false);
              }
            })();
          }}
        />
      )}

      {showFamilyEditor && (
        <FamilyRosterEditor
          title="עריכת בני המשפחה"
          subtitle="הוסיפו, מחקו או שנו שמות וצבעים. השינוי נשמר במסד הנתונים לכל המכשירים."
          initialMembers={roster.members}
          saveLabel="שמירה"
          onSave={saveFamilyRosterFromUi}
          onClose={() => setShowFamilyEditor(false)}
        />
      )}

      {creatingEvent && (
        <div className="fixed inset-0 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4 z-[60] print:hidden">
          <div className="w-full max-w-lg max-h-[85dvh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex justify-between items-center">
              <h2 className="text-lg font-bold text-slate-800">אירוע חדש</h2>
              <button
                type="button"
                onClick={() => setCreatingEvent(null)}
                className="text-slate-500 hover:text-slate-700"
              >
                <X size={20} />
              </button>
            </div>

            <div className="max-h-[70dvh] overflow-y-auto p-5 space-y-4">

            {apiError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 leading-relaxed">
                {apiError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-sm text-slate-700 font-medium">
                תאריך
                <div className="relative mt-1">
                  <CalendarDays size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="date"
                    value={creatingEvent.selectedDate}
                    onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, selectedDate: e.target.value }) : prev)}
                    className="w-full border border-slate-300 rounded-xl pl-3 pr-9 py-2 outline-none focus:border-blue-400"
                  />
                </div>
              </label>

              <label className="text-sm text-slate-700 font-medium">
                ילד/ה
                <select
                  value={creatingEvent.data.child}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, child: e.target.value as ChildKey } }) : prev)}
                  className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                >
                  {roster.childFormOptions.map((option) => (
                    <option key={option.key} value={option.key}>{option.label}</option>
                  ))}
                </select>
                <div className="mt-2">{renderChildBadges(creatingEvent.data.child)}</div>
              </label>
            </div>

            <label className="text-sm text-slate-700 font-medium block">
              שעה
              <div className="mt-1 flex items-center gap-2">
                <select
                  value={getDropdownTimeValue(creatingEvent.data.time)}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, time: e.target.value || prev.data.time } }) : prev)}
                  className="flex-1 border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                >
                  <option value="">בחר שעה</option>
                  {halfHourTimeOptions.map((timeOption) => (
                    <option key={`create-time-${timeOption}`} value={timeOption}>{timeOption}</option>
                  ))}
                </select>
                <input
                  value={creatingEvent.data.time}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, time: e.target.value } }) : prev)}
                  onBlur={(e) => {
                    const normalized = normalizeManualTimeInput(e.target.value);
                    setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, time: normalized } }) : prev);
                  }}
                  className="w-24 border border-slate-300 rounded-xl px-2 py-2 text-center outline-none focus:border-blue-400"
                  placeholder="14:25"
                />
              </div>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="text-sm text-slate-700 font-medium">
                סוג פעילות
                <div className="mt-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activityTypePresets.map((preset) => {
                    const active = creatingEvent.data.type === preset.value;
                    return (
                      <button
                        key={`create-${preset.value}`}
                        type="button"
                        onClick={() => setCreatingEvent((prev) => prev ? ({
                          ...prev,
                          data: {
                            ...prev.data,
                            type: preset.value,
                          },
                        }) : prev)}
                        className={`rounded-xl border px-2 py-2 text-xs font-semibold transition ${active ? 'bg-blue-50 border-blue-400 text-blue-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                      >
                        <span className="text-base" aria-hidden="true">{preset.emoji}</span>
                        <span className="block mt-0.5">{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <label className="text-sm text-slate-700 font-medium block">
              כותרת
              <input
                value={creatingEvent.data.title}
                onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, title: e.target.value } }) : prev)}
                className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                placeholder="לדוגמה: שיעור קבוע - Karl"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-sm text-slate-700 font-medium">
                שעת סיום
                <input
                  value={creatingEvent.data.endTime ?? ''}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, endTime: e.target.value } }) : prev)}
                  className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                  placeholder="אופציונלי"
                />
              </label>
              <label className="text-sm text-slate-700 font-medium">
                מיקום
                <input
                  value={creatingEvent.data.location ?? ''}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, location: e.target.value } }) : prev)}
                  className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                  placeholder="אולם / כתובת"
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={creatingEvent.recurringWeekly}
                onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, recurringWeekly: e.target.checked }) : prev)}
                className="h-4 w-4 rounded border-slate-300"
              />
              פעילות שבועית חוזרת
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={Boolean(creatingEvent.data.eveningBefore)}
                onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, eveningBefore: e.target.checked } }) : prev)}
                className="h-4 w-4 rounded border-slate-300"
              />
              תזכורת בערב שלפני (למבחנים ומשימות חשובות)
            </label>

            <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50">
              <div className="text-xs font-bold text-slate-600">הגדרות התראה</div>
              <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(creatingEvent.data.sendNotification)}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, sendNotification: e.target.checked } }) : prev)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                הפעל התראה למשימה זו
              </label>
              <div>
                <div className="text-xs text-slate-500 mb-1">מועד התראה למשימה זו</div>
                <select
                  value={creatingEvent.data.reminderLeadMinutes}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({
                    ...prev,
                    data: { ...prev.data, reminderLeadMinutes: sanitizeReminderLead(e.target.value) },
                  }) : prev)}
                  disabled={!creatingEvent.data.sendNotification}
                  className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-blue-400 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {reminderLeadOptions.map((minutes) => (
                    <option key={`create-event-lead-${minutes}`} value={minutes}>{reminderLeadLabel(minutes)}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="text-xs text-slate-500 mb-1">רמת התראה</div>
                <NotificationLevelPicker
                  name="create-event-level"
                  value={creatingEvent.data.notificationCategory}
                  disabled={!creatingEvent.data.sendNotification}
                  onChange={(level) => setCreatingEvent((prev) => prev ? ({
                    ...prev,
                    data: { ...prev.data, notificationCategory: level },
                  }) : prev)}
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(creatingEvent.data.requireConfirmation)}
                  onChange={(e) => setCreatingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, requireConfirmation: e.target.checked } }) : prev)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                בקש אישור מהילד ושלח פוש להורים
              </label>
            </div>

            </div>

            <div className="sticky bottom-0 z-20 shrink-0 bg-white border-t border-slate-200 px-5 py-3 flex gap-2 justify-end">
              {dbSyncStatus.state !== 'idle' && (
                <div className={`self-center text-xs font-semibold ${dbSyncStatus.state === 'error' ? 'text-red-600' : dbSyncStatus.state === 'saving' ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {dbSyncStatus.message}
                </div>
              )}
              <button
                type="button"
                onClick={() => setCreatingEvent(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={() => { void saveCreatedEvent(); }}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700"
              >
                הוסף
              </button>
            </div>
          </div>
        </div>
      )}

      {editingEvent && (
        <div className="fixed inset-0 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4 z-[60] print:hidden">
          <div className="w-full max-w-lg max-h-[85dvh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex justify-between items-center">
              <h2 className="text-lg font-bold text-slate-800">עריכת משימה</h2>
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="text-slate-500 hover:text-slate-700"
              >
                <X size={20} />
              </button>
            </div>

            <div className="max-h-[70dvh] overflow-y-auto p-5 space-y-4">

            {apiError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 leading-relaxed">
                {apiError}
              </div>
            )}

            {editingEvent.data.completed && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
                המשימה סומנה כבוצעה — עריכה נעולה עד לביטול אישור.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {editingEvent.recurringWeekly ? (
                <label className="text-sm text-slate-700 font-medium">
                  יום בשבוע
                  <select
                    value={new Date(`${editingEvent.selectedDate}T00:00:00`).getDay() || 0}
                    onChange={(e) => setEditingEvent((prev) => {
                      if (!prev) return prev;
                      const current = new Date(`${prev.selectedDate}T00:00:00`);
                      if (Number.isNaN(current.getTime())) return prev;
                      const delta = Number(e.target.value) - current.getDay();
                      return { ...prev, selectedDate: toIsoDate(addDays(current, delta)) };
                    })}
                    disabled={Boolean(editingEvent.data.completed)}
                    className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                  >
                    {dayNames.map((name, index) => (
                      <option key={`edit-weekday-${name}`} value={index}>{name}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="text-sm text-slate-700 font-medium">
                  תאריך
                  <div className="relative mt-1">
                    <CalendarDays size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="date"
                      value={editingEvent.selectedDate}
                      onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, selectedDate: e.target.value }) : prev)}
                      disabled={Boolean(editingEvent.data.completed)}
                      className="w-full border border-slate-300 rounded-xl pl-3 pr-9 py-2 outline-none focus:border-blue-400"
                    />
                  </div>
                </label>
              )}

              <label className="text-sm text-slate-700 font-medium">
                ילד/ה
                <select
                  value={editingEvent.data.child}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, child: e.target.value as ChildKey } }) : prev)}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                >
                  {roster.childFormOptions.map((option) => (
                    <option key={option.key} value={option.key}>{option.label}</option>
                  ))}
                </select>
                <div className="mt-2">{renderChildBadges(editingEvent.data.child)}</div>
              </label>
            </div>

            <label className="text-sm text-slate-700 font-medium block">
              שעה
              <div className="mt-1 flex items-center gap-2">
                <select
                  value={getDropdownTimeValue(editingEvent.data.time)}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, time: e.target.value || prev.data.time } }) : prev)}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="flex-1 border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                >
                  <option value="">בחר שעה</option>
                  {halfHourTimeOptions.map((timeOption) => (
                    <option key={`edit-time-${timeOption}`} value={timeOption}>{timeOption}</option>
                  ))}
                </select>
                <input
                  value={editingEvent.data.time}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, time: e.target.value } }) : prev)}
                  onBlur={(e) => {
                    const normalized = normalizeManualTimeInput(e.target.value);
                    setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, time: normalized } }) : prev);
                  }}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="w-24 border border-slate-300 rounded-xl px-2 py-2 text-center outline-none focus:border-blue-400"
                  placeholder="14:25"
                />
              </div>
            </label>

            <label className="text-sm text-slate-700 font-medium block">
              כותרת
              <input
                value={editingEvent.data.title}
                onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, title: e.target.value } }) : prev)}
                disabled={Boolean(editingEvent.data.completed)}
                className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-sm text-slate-700 font-medium">
                שעת סיום
                <input
                  value={editingEvent.data.endTime ?? ''}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, endTime: e.target.value } }) : prev)}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                  placeholder="אופציונלי"
                />
              </label>
              <label className="text-sm text-slate-700 font-medium">
                מיקום
                <input
                  value={editingEvent.data.location ?? ''}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, location: e.target.value } }) : prev)}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                  placeholder="אולם / כתובת"
                />
              </label>
            </div>

            <label className="text-sm text-slate-700 font-medium block">
              סוג פעילות
              <input
                list="activity-types"
                value={editingEvent.data.type}
                onChange={(e) => setEditingEvent((prev) => prev ? ({
                  ...prev,
                  data: {
                    ...prev.data,
                    type: e.target.value as EventType,
                  },
                }) : prev)}
                disabled={Boolean(editingEvent.data.completed)}
                className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                placeholder="בחר או הקלד סוג פעילות"
              />
              <datalist id="activity-types">
                {eventTypeOptions.map((type) => (
                  <option key={type} value={type}>{eventTypeLabels[type]}</option>
                ))}
              </datalist>
            </label>

            <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={editingEvent.recurringWeekly}
                onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, recurringWeekly: e.target.checked }) : prev)}
                disabled={Boolean(editingEvent.data.completed)}
                className="h-4 w-4 rounded border-slate-300"
              />
              פעילות חוזרת
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={Boolean(editingEvent.data.eveningBefore)}
                onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, eveningBefore: e.target.checked } }) : prev)}
                disabled={Boolean(editingEvent.data.completed)}
                className="h-4 w-4 rounded border-slate-300"
              />
              תזכורת בערב שלפני (למבחנים ומשימות חשובות)
            </label>

            {editingEvent.recurringWeekly && (
              <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50">
                <label className="text-sm text-slate-700 font-medium block">
                  תדירות
                  <select
                    value={Number(editingEvent.data.recurrenceIntervalWeeks) >= 2 ? Number(editingEvent.data.recurrenceIntervalWeeks) : 1}
                    onChange={(e) => {
                      const interval = Number(e.target.value);
                      setEditingEvent((prev) => prev ? ({
                        ...prev,
                        data: {
                          ...prev.data,
                          recurrenceIntervalWeeks: interval >= 2 ? interval : undefined,
                          recurrenceAnchorDate: interval >= 2 ? (prev.data.recurrenceAnchorDate || prev.selectedDate) : undefined,
                        },
                      }) : prev);
                    }}
                    disabled={Boolean(editingEvent.data.completed)}
                    className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                  >
                    <option value={1}>כל שבוע</option>
                    <option value={2}>כל שבועיים</option>
                  </select>
                </label>
                {Number(editingEvent.data.recurrenceIntervalWeeks) >= 2 && (
                  <label className="text-sm text-slate-700 font-medium block">
                    החל מתאריך (השבוע הראשון שבו המשימה מופיעה)
                    <input
                      type="date"
                      value={editingEvent.data.recurrenceAnchorDate || editingEvent.selectedDate}
                      onChange={(e) => setEditingEvent((prev) => prev ? ({
                        ...prev,
                        data: { ...prev.data, recurrenceAnchorDate: e.target.value || undefined },
                      }) : prev)}
                      disabled={Boolean(editingEvent.data.completed)}
                      className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-blue-400"
                    />
                  </label>
                )}
              </div>
            )}

            <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50">
              <div className="text-xs font-bold text-slate-600">הגדרות התראה</div>
              <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(editingEvent.data.sendNotification)}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, sendNotification: e.target.checked } }) : prev)}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                הפעל התראה למשימה זו
              </label>
              <div>
                <div className="text-xs text-slate-500 mb-1">מועד התראה למשימה זו</div>
                <select
                  value={sanitizeReminderLead(editingEvent.data.reminderLeadMinutes)}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({
                    ...prev,
                    data: { ...prev.data, reminderLeadMinutes: sanitizeReminderLead(e.target.value) },
                  }) : prev)}
                  disabled={Boolean(editingEvent.data.completed) || !editingEvent.data.sendNotification}
                  className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-blue-400 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {reminderLeadOptions.map((minutes) => (
                    <option key={`edit-event-lead-${minutes}`} value={minutes}>{reminderLeadLabel(minutes)}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="text-xs text-slate-500 mb-1">רמת התראה</div>
                <NotificationLevelPicker
                  name="edit-event-level"
                  value={normalizeNotificationCategory(editingEvent.data.notificationCategory) ?? defaultNotificationLevel}
                  disabled={Boolean(editingEvent.data.completed) || !editingEvent.data.sendNotification}
                  onChange={(level) => setEditingEvent((prev) => prev ? ({
                    ...prev,
                    data: { ...prev.data, notificationCategory: level },
                  }) : prev)}
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(editingEvent.data.requireConfirmation)}
                  onChange={(e) => setEditingEvent((prev) => prev ? ({ ...prev, data: { ...prev.data, requireConfirmation: e.target.checked } }) : prev)}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                בקש אישור מהילד ושלח פוש להורים
              </label>
            </div>

            {editingEvent.data.completed && (
              <button
                type="button"
                onClick={() => { void undoCompletedEvent(); }}
                className="w-full rounded-xl bg-emerald-600 text-white font-bold py-2.5 hover:bg-emerald-700 transition"
              >
                בטל אישור
              </button>
            )}

            </div>

            <div className="sticky bottom-0 z-20 shrink-0 bg-white border-t border-slate-200 px-5 py-3 flex flex-wrap items-center gap-2 justify-between">
              {dbSyncStatus.state !== 'idle' && (
                <div className={`text-xs font-semibold min-w-0 ${dbSyncStatus.state === 'error' ? 'text-red-600' : dbSyncStatus.state === 'saving' ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {dbSyncStatus.message}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 ms-auto justify-end">
                <button
                  type="button"
                  onClick={() => { void deleteEditedEvent(); }}
                  className="px-4 py-2 rounded-xl bg-red-600 text-white font-bold hover:bg-red-700 transition"
                >
                  מחק משימה
                </button>
                <button
                  type="button"
                  onClick={() => setEditingEvent(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100"
                >
                  ביטול
                </button>
                <button
                  type="button"
                  onClick={() => { void saveEditedEvent(); }}
                  disabled={Boolean(editingEvent.data.completed)}
                  className="px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  שמירה
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {johnnySwapPrompt && (
        <div
          className="fixed inset-0 z-[75] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !johnnySwapBusy) {
              setJohnnySwapPrompt(null);
            }
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-4" dir="rtl">
            <h3 className="text-lg font-bold text-slate-800">החלפת תורנות ג׳וני</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              {`שמת את ${memberVisual(johnnySwapPrompt.toChild).name} במקום ${memberVisual(johnnySwapPrompt.fromChild).name}. האם לבצע החלפה מאזנת בתורנות הבאה של השבוע (ש${memberVisual(johnnySwapPrompt.fromChild).name} תוריד במקום ${memberVisual(johnnySwapPrompt.toChild).name}) כדי לשמור על חלוקה שווה?`}
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={johnnySwapBusy}
                onClick={() => { void finishJohnnySwap(true); }}
                className="w-full rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 transition disabled:opacity-60"
              >
                {johnnySwapBusy ? 'שומר...' : 'כן, בצע החלפה'}
              </button>
              <button
                type="button"
                disabled={johnnySwapBusy}
                onClick={() => { void finishJohnnySwap(false); }}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-60"
              >
                לא, שמור רק להיום
              </button>
            </div>
          </div>
        </div>
      )}

      {deletePasswordModalOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-password-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              finishDeletePasswordModal(null);
            }
          }}
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-4" dir="rtl">
            <h3 id="delete-password-title" className="text-lg font-bold text-slate-800">סיסמת מחיקה</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              הזיני את סיסמת המחיקה. ברירת המחדל בפיתוח היא <span className="font-mono font-semibold">2101</span> — אם הוגדרה בשרת משתנה <code className="text-xs bg-slate-100 px-1 rounded">DELETE_PASSWORD</code>, השתמשי בה.
            </p>
            <input
              type="password"
              autoComplete="off"
              autoFocus
              value={deletePasswordInput}
              onChange={(e) => setDeletePasswordInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  confirmDeletePasswordFromModal();
                }
                if (e.key === 'Escape') {
                  finishDeletePasswordModal(null);
                }
              }}
              className="w-full border border-slate-300 rounded-xl px-3 py-2.5 outline-none focus:border-blue-400 text-slate-900"
              placeholder="סיסמה"
            />
            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={() => finishDeletePasswordModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={confirmDeletePasswordFromModal}
                className="px-4 py-2 rounded-xl bg-slate-800 text-white hover:bg-slate-700"
              >
                אישור
              </button>
            </div>
          </div>
        </div>
      )}

      {installToast ? (
        <div className="fixed bottom-6 inset-x-0 z-[70] flex justify-center px-4 pointer-events-none print:hidden">
          <p
            role="status"
            className="max-w-sm rounded-2xl bg-slate-800 text-white text-sm px-4 py-3 shadow-xl text-center leading-relaxed"
          >
            {installToast}
          </p>
        </div>
      ) : null}
    </div>
  );
}
