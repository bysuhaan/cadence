// Suites truncate tables. Never fall back to the application's URL.
export function testDatabase(): string {
  const input = process.env.TEST_DATABASE_URL;
  if (!input) throw new Error('Set TEST_DATABASE_URL to a disposable local cadence_test database.');
  const url = new URL(input);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/cadence_test' || url.search || url.hash ||
      (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === url.pathname)) {
    throw new Error('Refusing database reset. Use a separate loopback cadence_test database without URL parameters.');
  }
  return input;
}
