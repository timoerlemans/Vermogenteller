/** The Cloudflare Access path that ends the login session; Access shows its login page again afterwards. */
export const logoutUrl = '/cdn-cgi/access/logout';

/**
 * Whether the logout link makes sense: only for a personal ledger, with a logged-in user. The Worker only answers
 * with an email address after a valid Access token, or locally on localhost through DEV_USER_EMAIL without Access,
 * where the logout path does not exist; so an email address on any other host means Access is in front.
 */
export function canLogout({ own, email, hostname }: { own: boolean; email: string; hostname: string }) {
  return own && email !== '' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}
