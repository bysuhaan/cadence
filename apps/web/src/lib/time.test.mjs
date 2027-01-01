import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

function parseNaturalDueTime(raw, baseDate) {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const relMatch = text.match(/^\+\s*(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)$/);
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2][0];
    const mult = unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
    return new Date(baseDate.getTime() + qty * mult);
  }
  const dayAndTime = text.match(/^(?:(today|tomorrow|tmr)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (dayAndTime) {
    const dayWord = dayAndTime[1];
    let hours = Number(dayAndTime[2]);
    const minutes = dayAndTime[3] ? Number(dayAndTime[3]) : 0;
    const meridiem = dayAndTime[4];
    if (meridiem === 'pm' && hours !== 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
    const candidate = new Date(baseDate);
    if (dayWord === 'tomorrow' || dayWord === 'tmr') candidate.setDate(candidate.getDate() + 1);
    candidate.setHours(hours, minutes, 0, 0);
    if (!dayWord && candidate.getTime() <= baseDate.getTime()) candidate.setDate(candidate.getDate() + 1);
    return candidate;
  }
  return null;
}

describe('time utilities', () => {
  it('parses relative and natural date expressions cleanly', () => {
    const base = new Date('2026-12-18T12:00:00.000Z');
    const plus2h = parseNaturalDueTime('+2h', base);
    assert.equal(plus2h.getTime(), base.getTime() + 7_200_000);

    const tmr = parseNaturalDueTime('tomorrow 6:30pm', base);
    assert.equal(tmr.getDate(), 19);
    assert.equal(tmr.getHours(), 18);
    assert.equal(tmr.getMinutes(), 30);
  });
});
