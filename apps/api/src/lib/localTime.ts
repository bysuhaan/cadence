export function getLocalClock(now: Date, timeZone: string) {
  function format(zone: string) {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  }
  let parts: Intl.DateTimeFormatPart[];
  try { parts = format(timeZone); }
  catch { parts = format('UTC'); }
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)!.value;
  const date = [read('year'), read('month'), read('day')].join('-');
  const minutes = Number(read('hour')) * 60 + Number(read('minute'));
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  return { date, day, minutes };
}

export function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function isQuietTime(minutes: number, start: string | null, end: string | null): boolean {
  if (!start || !end || start === end) return false;
  const from = timeToMinutes(start);
  const until = timeToMinutes(end);
  return from < until ? minutes >= from && minutes < until : minutes >= from || minutes < until;
}
