/**
 * datetime.js
 * -----------------------------------------------------------------------------
 * Pure date/time and timezone conversion utilities for `UX-03A1` & `P1-06`.
 * Strictly separates Jira profile timezone (for submission) from device/display
 * timezone fallbacks so machine timezones are never mislabeled as Jira profile
 * timezones or silently used for writes without explicit user confirmation.
 * -----------------------------------------------------------------------------
 */

import { EN } from '../i18n/en.js';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Parses a calendar date `YYYY-MM-DD` and rejects impossible dates like `2026-02-30`.
 */
export function parseCalendarDate(dateStr) {
  const raw = String(dateStr || '').trim();
  if (!raw) return null;
  const match = DATE_RE.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, raw };
}

/**
 * Parses a strict 24-hour `HH:mm` string (`00:00` to `23:59`).
 */
export function parseTimeHHmm(timeStr) {
  const raw = String(timeStr || '').trim();
  if (!raw) return null;
  const match = TIME_RE.exec(raw);
  if (!match) return null;
  return {
    hour: Number(match[1]),
    minute: Number(match[2]),
    raw,
  };
}

/**
 * Validates that an IANA timezone string is non-empty and supported by `Intl`.
 */
export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timeZone.trim() });
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads the runtime device timezone safely, returning `null` if unavailable.
 */
export function getRuntimeDeviceTimeZone() {
  try {
    const runtimeTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(runtimeTz)) return runtimeTz.trim();
  } catch {
    // Ignore runtime Intl failures.
  }
  return null;
}

/**
 * Resolves a timezone purely for read-only display formatting (`jira` -> `device` -> `'UTC'`).
 */
export function resolveDisplayTimeZone(jiraTimeZone, deviceTimeZone = getRuntimeDeviceTimeZone()) {
  if (isValidTimeZone(jiraTimeZone)) {
    return { timeZone: jiraTimeZone.trim(), source: 'jira' };
  }
  if (isValidTimeZone(deviceTimeZone)) {
    return { timeZone: deviceTimeZone.trim(), source: 'device' };
  }
  return { timeZone: 'UTC', source: 'utc' };
}

/**
 * Display-only helper preserved for formatting callers (Dashboard / Timeline).
 */
export function resolveEffectiveTimeZone(jiraTimeZone, deviceTimeZone = getRuntimeDeviceTimeZone()) {
  return resolveDisplayTimeZone(jiraTimeZone, deviceTimeZone).timeZone;
}

/**
 * Resolves the timezone used for submitting evidence timestamps (`P1-06`):
 * - Uses Jira profile timezone automatically when valid.
 * - While product context is still loading, blocks submission (`source: 'loading'`).
 * - If Jira profile timezone is absent after load, requires explicit user
 *   confirmation before using the device timezone (`source: 'unconfirmed_device'`).
 */
export function resolveSubmissionTimeZone({
  jiraTimeZone,
  contextLoaded = false,
  confirmedDeviceTimeZone = false,
  deviceTimeZone = getRuntimeDeviceTimeZone(),
}) {
  const validDeviceTz = isValidTimeZone(deviceTimeZone) ? deviceTimeZone.trim() : null;

  if (confirmedDeviceTimeZone === true && validDeviceTz) {
    return {
      ready: true,
      timeZone: validDeviceTz,
      source: 'confirmed_device',
      needsConfirmation: false,
      deviceTimeZone: validDeviceTz,
    };
  }

  if (isValidTimeZone(jiraTimeZone)) {
    return {
      ready: true,
      timeZone: jiraTimeZone.trim(),
      source: 'jira',
      needsConfirmation: false,
      deviceTimeZone: validDeviceTz,
    };
  }

  if (!contextLoaded) {
    return {
      ready: false,
      timeZone: null,
      source: 'loading',
      needsConfirmation: false,
      deviceTimeZone: validDeviceTz,
    };
  }

  if (validDeviceTz) {
    if (confirmedDeviceTimeZone === true) {
      return {
        ready: true,
        timeZone: validDeviceTz,
        source: 'confirmed_device',
        needsConfirmation: false,
        deviceTimeZone: validDeviceTz,
      };
    }
    return {
      ready: false,
      timeZone: null,
      source: 'unconfirmed_device',
      needsConfirmation: true,
      deviceTimeZone: validDeviceTz,
    };
  }

  return {
    ready: false,
    timeZone: null,
    source: 'missing',
    needsConfirmation: false,
    deviceTimeZone: null,
  };
}

function getZoneParts(ms, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const map = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

function formatOffset(offsetMinutes) {
  if (offsetMinutes === 0) return '+00:00';
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

/**
 * Converts a local `YYYY-MM-DD` + `HH:mm` in a given IANA `timeZone` into an
 * ISO 8601 string with explicit numeric offset (`YYYY-MM-DDTHH:mm:00±HH:mm`).
 */
export function buildExecutionIso({ date, time, timeZone, nowMs = Date.now() }) {
  const V = EN.evidenceModal.validation;

  const trimmedDate = String(date || '').trim();
  if (!trimmedDate) {
    return { ok: false, field: 'executedDate', code: 'dateRequired', message: V.dateRequired };
  }
  const parsedDate = parseCalendarDate(trimmedDate);
  if (!parsedDate) {
    return { ok: false, field: 'executedDate', code: 'dateInvalid', message: V.dateInvalid };
  }

  const trimmedTime = String(time || '').trim();
  if (!trimmedTime) {
    return { ok: false, field: 'executedTime', code: 'timeRequired', message: V.timeRequired };
  }
  const parsedTime = parseTimeHHmm(trimmedTime);
  if (!parsedTime) {
    return { ok: false, field: 'executedTime', code: 'timeInvalid', message: V.timeInvalid };
  }

  if (!isValidTimeZone(timeZone)) {
    return { ok: false, field: 'executedAt', code: 'timezoneMissing', message: V.timezoneMissing };
  }
  const cleanZone = timeZone.trim();

  const wallAsUtc = Date.UTC(
    parsedDate.year,
    parsedDate.month - 1,
    parsedDate.day,
    parsedTime.hour,
    parsedTime.minute,
    0,
  );
  const firstParts = getZoneParts(wallAsUtc, cleanZone);
  const firstZoneUtc = Date.UTC(
    firstParts.year,
    firstParts.month - 1,
    firstParts.day,
    firstParts.hour,
    firstParts.minute,
    firstParts.second,
  );
  const firstOffsetMs = firstZoneUtc - wallAsUtc;
  let targetUtc = wallAsUtc - firstOffsetMs;

  const secondParts = getZoneParts(targetUtc, cleanZone);
  const secondZoneUtc = Date.UTC(
    secondParts.year,
    secondParts.month - 1,
    secondParts.day,
    secondParts.hour,
    secondParts.minute,
    secondParts.second,
  );
  const actualOffsetMs = secondZoneUtc - targetUtc;
  targetUtc = wallAsUtc - actualOffsetMs;

  const verifyParts = getZoneParts(targetUtc, cleanZone);
  if (
    verifyParts.year !== parsedDate.year ||
    verifyParts.month !== parsedDate.month ||
    verifyParts.day !== parsedDate.day ||
    verifyParts.hour !== parsedTime.hour ||
    verifyParts.minute !== parsedTime.minute
  ) {
    return {
      ok: false,
      field: 'executedTime',
      code: 'nonexistentDstTime',
      message: V.nonexistentDstTime,
    };
  }

  if (targetUtc > nowMs) {
    return { ok: false, field: 'executedTime', code: 'futureTime', message: V.futureTime };
  }

  const offsetMinutes = Math.round(actualOffsetMs / 60000);
  const displayOffset = formatOffset(offsetMinutes);
  const iso = `${parsedDate.raw}T${parsedTime.raw}:00${displayOffset}`;

  return {
    ok: true,
    iso,
    utcMs: targetUtc,
    displayOffset,
    timeZone: cleanZone,
  };
}

/**
 * Formats an ISO timestamp cleanly in the given timezone (falls back to UTC/ISO).
 */
export function formatTimestampInZone(isoString, timeZone) {
  if (!isoString) return '—';
  const raw = String(isoString);
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw;
  const zone = isValidTimeZone(timeZone) ? timeZone.trim() : 'UTC';
  try {
    const parts = getZoneParts(ms, zone);
    const yyyy = String(parts.year).padStart(4, '0');
    const mm = String(parts.month).padStart(2, '0');
    const dd = String(parts.day).padStart(2, '0');
    const hh = String(parts.hour).padStart(2, '0');
    const min = String(parts.minute).padStart(2, '0');
    const offsetMinutes = Math.round(
      (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0) -
        Math.floor(ms / 60000) * 60000) /
        60000,
    );
    return `${yyyy}-${mm}-${dd} ${hh}:${min} (${formatOffset(offsetMinutes)})`;
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in the given timezone.
 */
export function getTodayDateInZone(timeZone, nowMs = Date.now()) {
  const zone = isValidTimeZone(timeZone) ? timeZone.trim() : 'UTC';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(nowMs));
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

/**
 * Returns current `HH:mm` in the given timezone for dashboard refresh metadata.
 */
export function formatClockTimeInZone(timeZone, nowMs = Date.now()) {
  const zone = isValidTimeZone(timeZone) ? timeZone.trim() : 'UTC';
  try {
    const parts = getZoneParts(nowMs, zone);
    const hh = String(parts.hour).padStart(2, '0');
    const mm = String(parts.minute).padStart(2, '0');
    return `${hh}:${mm} ${zone}`;
  } catch {
    return new Date(nowMs).toISOString().slice(11, 16) + ' UTC';
  }
}
