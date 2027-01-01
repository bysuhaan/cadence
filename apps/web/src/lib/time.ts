export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatHMS(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
}

export function formatCompactDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function formatCountdownDaysHours(targetIso: string, nowMs = Date.now()): {
  label: string;
  ratioRemaining: number;
  isUrgent: boolean;
  isExpired: boolean;
} {
  const targetMs = new Date(targetIso).getTime();
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { label: 'Expired', ratioRemaining: 0, isUrgent: true, isExpired: true };
  }
  const totalHours = diffMs / 3_600_000;
  const days = Math.floor(totalHours / 24);
  const hours = Math.floor(totalHours % 24);
  const mins = Math.floor((diffMs % 3_600_000) / 60_000);
  const label = days > 0 ? `${days}d ${hours}h` : `${hours}h ${mins}m`;
  const sevenDaysHours = 7 * 24;
  const ratioRemaining = Math.max(0, Math.min(1, totalHours / sevenDaysHours));
  return {
    label,
    ratioRemaining,
    isUrgent: totalHours <= 36,
    isExpired: false,
  };
}

export function computeLiveElapsedSeconds(
  baseActualSeconds: number,
  activeStartedAt: string | null | undefined,
  nowMs: number,
  serverClockOffsetMs = 0
): number {
  if (!activeStartedAt) return Math.max(0, baseActualSeconds);
  const startMs = new Date(activeStartedAt).getTime();
  const adjustedNow = nowMs + serverClockOffsetMs;
  const deltaSec = Math.max(0, Math.floor((adjustedNow - startMs) / 1000));
  return Math.max(0, baseActualSeconds) + deltaSec;
}

/**
 * Postel's Law natural due-time parser:
 * Accepts "+30m", "+2h", "6pm", "18:30", "today 8pm", "tomorrow 10:30am", or ISO date strings.
 */
export function parseNaturalDueTime(
  raw: string,
  baseDate = new Date()
): { date: Date; interpretedLabel: string } | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;

  // Relative offset: +15m, +2h, +1d
  const relMatch = text.match(/^\+\s*(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)$/);
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2][0];
    const mult = unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
    const date = new Date(baseDate.getTime() + qty * mult);
    return {
      date,
      interpretedLabel: formatDueReadable(date, baseDate),
    };
  }

  // Day prefix + optional time: "today 8pm", "tomorrow 14:30", "6:30 pm"
  const dayAndTime = text.match(
    /^(?:(today|tomorrow|tmr)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/
  );
  if (dayAndTime) {
    const dayWord = dayAndTime[1];
    let hours = Number(dayAndTime[2]);
    const minutes = dayAndTime[3] ? Number(dayAndTime[3]) : 0;
    const meridiem = dayAndTime[4];

    if (minutes > 59 || hours > 23) return null;
    if (meridiem) {
      if (hours < 1 || hours > 12) return null;
      if (meridiem === 'pm' && hours !== 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
    }

    const candidate = new Date(baseDate);
    if (dayWord === 'tomorrow' || dayWord === 'tmr') {
      candidate.setDate(candidate.getDate() + 1);
    }
    candidate.setHours(hours, minutes, 0, 0);

    // If no day word was given and time already passed today, move to tomorrow
    if (!dayWord && candidate.getTime() <= baseDate.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }

    return {
      date: candidate,
      interpretedLabel: formatDueReadable(candidate, baseDate),
    };
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      date: parsed,
      interpretedLabel: formatDueReadable(parsed, baseDate),
    };
  }

  return null;
}

export function formatDueReadable(date: Date, now = new Date()): string {
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate();

  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today, ${timeStr}`;
  if (isTomorrow) return `Tomorrow, ${timeStr}`;
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
}
