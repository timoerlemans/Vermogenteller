// Shared by the test server and the Playwright configuration.
export const port = 8788;
// 127.0.0.1 rather than localhost, which can resolve to ::1 while the server listens on IPv4 only.
export const host = '127.0.0.1';
export const baseURL = `http://${host}:${port}`;
export const email = 'e2e@example.nl';
