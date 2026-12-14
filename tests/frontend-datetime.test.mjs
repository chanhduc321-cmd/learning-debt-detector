import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExecutionIso,
  formatTimestampInZone,
  parseCalendarDate,
  parseTimeHHmm,
  resolveDisplayTimeZone,
  resolveSubmissionTimeZone,
} from '../src/frontend/lib/datetime.js';
import { validateEvidenceSubmission } from '../src/rules/learning-rules.js';

test('UX-03A1 datetime: converts midnight boundaries across timezones to valid ISO 8601', () => {
  const nowMs = Date.parse('2026-12-13T12:00:00Z');

  // 00:00 in Asia/Ho_Chi_Minh (+07:00) -> 2026-12-12T17:00:00Z
  const startOfDay = buildExecutionIso({
    date: '2026-12-13',
    time: '00:00',
    timeZone: 'Asia/Ho_Chi_Minh',
    nowMs,
  });
  assert.equal(startOfDay.ok, true);
  assert.equal(startOfDay.iso, '2026-12-13T00:00:00+07:00');

  // 23:59 in America/New_York (-05:00 in December) -> 2026-12-13T04:59:00Z
  const endOfPrevDay = buildExecutionIso({
    date: '2026-12-12',
    time: '23:59',
    timeZone: 'America/New_York',
    nowMs,
  });
  assert.equal(endOfPrevDay.ok, true);
  assert.equal(endOfPrevDay.iso, '2026-12-12T23:59:00-05:00');

  const backendCheck = validateEvidenceSubmission(
    {
      title: 'Midnight boundary test',
      url: 'https://ci.example.com/run/99',
      controlId: 'stripe-circuit-breaker',
      result: 'PASS',
      reviewer: 'SRE Lead',
      executedAt: endOfPrevDay.iso,
    },
    'stripe-circuit-breaker',
  );
  assert.equal(backendCheck.accepted, true);
});

test('UX-03A1 datetime: rejects invalid HH:mm, invalid calendar date, missing timezone, and future time', () => {
  const nowMs = Date.parse('2026-12-13T10:00:00Z');

  assert.equal(parseTimeHHmm('25:00'), null);
  assert.equal(parseTimeHHmm('12:60'), null);
  assert.equal(parseTimeHHmm('9:05'), null);
  assert.equal(parseCalendarDate('2026-02-30'), null);

  const badTime = buildExecutionIso({
    date: '2026-12-13',
    time: '24:00',
    timeZone: 'Asia/Ho_Chi_Minh',
    nowMs,
  });
  assert.equal(badTime.ok, false);
  assert.equal(badTime.field, 'executedTime');
  assert.equal(badTime.code, 'timeInvalid');

  const badDate = buildExecutionIso({
    date: '2026-02-30',
    time: '10:00',
    timeZone: 'UTC',
    nowMs,
  });
  assert.equal(badDate.ok, false);
  assert.equal(badDate.field, 'executedDate');
  assert.equal(badDate.code, 'dateInvalid');

  const missingTz = buildExecutionIso({
    date: '2026-12-13',
    time: '09:30',
    timeZone: '',
    nowMs,
  });
  assert.equal(missingTz.ok, false);
  assert.equal(missingTz.field, 'executedAt');
  assert.equal(missingTz.code, 'timezoneMissing');

  const futureTime = buildExecutionIso({
    date: '2026-12-13',
    time: '18:00',
    timeZone: 'Asia/Ho_Chi_Minh',
    nowMs,
  });
  assert.equal(futureTime.ok, false);
  assert.equal(futureTime.field, 'executedTime');
  assert.equal(futureTime.code, 'futureTime');
});

test('UX-03A1 datetime: rejects nonexistent spring-forward DST gap time and formats timestamps cleanly', () => {
  const gap = buildExecutionIso({
    date: '2026-03-08',
    time: '02:30',
    timeZone: 'America/New_York',
    nowMs: Date.parse('2026-12-13T10:00:00Z'),
  });
  assert.equal(gap.ok, false);
  assert.equal(gap.code, 'nonexistentDstTime');

  const formatted = formatTimestampInZone('2026-12-13T07:00:00.000Z', 'Asia/Ho_Chi_Minh');
  assert.match(formatted, /^2026-12-13 14:00 \(\+07:00\)$/);

  // Blank time defaults to 00:00 in the target timezone while preserving future-time checks
  const blankTime = buildExecutionIso({
    date: '2026-12-13',
    time: '',
    timeZone: 'Asia/Ho_Chi_Minh',
    nowMs: Date.parse('2026-12-13T10:00:00Z'),
  });
  assert.equal(blankTime.ok, true);
  assert.equal(blankTime.iso, '2026-12-13T00:00:00+07:00');
});

test('P1-06 timezone separation: waits for slow Jira profile, requires explicit device confirmation, and honors Jira TZ over UTC device', () => {
  // 1. Slow profile load -> blocked in loading state even when device timezone exists
  const loadingState = resolveSubmissionTimeZone({
    jiraTimeZone: null,
    contextLoaded: false,
    confirmedDeviceTimeZone: false,
    deviceTimeZone: 'UTC',
  });
  assert.equal(loadingState.ready, false);
  assert.equal(loadingState.source, 'loading');

  // 2. Context loaded, Jira TZ absent, device TZ UTC -> unconfirmed_device (never silently used as Jira TZ)
  const unconfirmedDevice = resolveSubmissionTimeZone({
    jiraTimeZone: null,
    contextLoaded: true,
    confirmedDeviceTimeZone: false,
    deviceTimeZone: 'UTC',
  });
  assert.equal(unconfirmedDevice.ready, false);
  assert.equal(unconfirmedDevice.source, 'unconfirmed_device');
  assert.equal(unconfirmedDevice.needsConfirmation, true);
  assert.equal(unconfirmedDevice.timeZone, null);

  // 3. Explicit user confirmation -> confirmed_device
  const confirmedDevice = resolveSubmissionTimeZone({
    jiraTimeZone: null,
    contextLoaded: true,
    confirmedDeviceTimeZone: true,
    deviceTimeZone: 'UTC',
  });
  assert.equal(confirmedDevice.ready, true);
  assert.equal(confirmedDevice.source, 'confirmed_device');
  assert.equal(confirmedDevice.timeZone, 'UTC');

  // 4. Machine UTC vs Jira Asia/Ho_Chi_Minh -> prefers Jira profile timezone
  const jiraOverDevice = resolveSubmissionTimeZone({
    jiraTimeZone: 'Asia/Ho_Chi_Minh',
    contextLoaded: true,
    confirmedDeviceTimeZone: false,
    deviceTimeZone: 'UTC',
  });
  assert.equal(jiraOverDevice.ready, true);
  assert.equal(jiraOverDevice.source, 'jira');
  assert.equal(jiraOverDevice.timeZone, 'Asia/Ho_Chi_Minh');

  // Display helper separates source cleanly
  assert.deepEqual(resolveDisplayTimeZone(null, 'UTC'), { timeZone: 'UTC', source: 'device' });
  assert.deepEqual(resolveDisplayTimeZone('Asia/Ho_Chi_Minh', 'UTC'), {
    timeZone: 'Asia/Ho_Chi_Minh',
    source: 'jira',
  });

  // Midnight under Jira +07:00 on UTC machine converts cleanly to +07:00
  const midnightJira = buildExecutionIso({
    date: '2026-12-13',
    time: '00:15',
    timeZone: jiraOverDevice.timeZone,
    nowMs: Date.parse('2026-12-13T12:00:00Z'),
  });
  assert.equal(midnightJira.ok, true);
  assert.equal(midnightJira.iso, '2026-12-13T00:15:00+07:00');

  // 5. Once device timezone is explicitly confirmed in open form, late-arriving Jira TZ
  //    must NOT silently change the confirmed timezone or shift the timestamp by 7 hours.
  const pinnedDeviceAfterLateJira = resolveSubmissionTimeZone({
    jiraTimeZone: 'Asia/Ho_Chi_Minh',
    contextLoaded: true,
    confirmedDeviceTimeZone: true,
    deviceTimeZone: 'UTC',
  });
  assert.equal(pinnedDeviceAfterLateJira.ready, true);
  assert.equal(pinnedDeviceAfterLateJira.source, 'confirmed_device');
  assert.equal(pinnedDeviceAfterLateJira.timeZone, 'UTC');
});
