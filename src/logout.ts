/** The Cloudflare Access path that ends the login session; Access shows its login page again afterwards. */
export const logoutUrl = '/cdn-cgi/access/logout';

/**
 * Whether the app runs behind Cloudflare Access, so that logging out means something. Locally the Worker lets
 * DEV_USER_EMAIL in on localhost without Access, and the logout path does not exist there.
 */
export function behindAccess(hostname: string) {
  return !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}
