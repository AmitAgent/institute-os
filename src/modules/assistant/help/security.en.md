# Security alerts and sign-in security

## What it does

Two protections for the institute's accounts. Two-factor sign-in: after the password, a 6-digit code from an authenticator app on the phone is also needed, so a stolen password alone is not enough. Anyone can turn it on for their own account under "Sign-in security"; the owner can require it for owner and principal accounts with the switch "Two-factor sign-in for owner and principal". Security alerts: the owner sees unusual activity — a download of 200 rows or more (or 50 report cards), 10 or more failed sign-ins on one account in an hour, a sign-in at night (22:00 to 06:00) from a device that account has not used in 90 days, and two-factor being turned off. Nothing is blocked automatically; the owner checks each alert and marks it as seen. Sign-in records keep no password and no full address, and are deleted after 90 days.

## Steps

1. Open "Sign-in security" (top of every page), enter your password, scan the code with an authenticator app, save the backup codes, and type the first code.
2. To require it for owners and principals, the owner switches it on under Features. Until they set it up, they see only the sign-in security page.
3. Open Security alerts, read each one, act if needed (change a password, remove someone's access), and press "Mark as seen".
4. Lost phone and backup codes: the provider removes two-factor with `npm run access -- reset-two-factor` after checking who is asking.

## Who can do it

Everyone may set up two-factor for their own account. security.alerts: the owner only.

## Related settings

- Changing AUTH_SECRET on the server makes every authenticator invalid; everyone with two-factor must set it up again.

## Open

- [[security-alerts]]
