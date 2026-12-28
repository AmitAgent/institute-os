# ADR-0107: Parent logins and message permission for many guardians

- Status: proposed, waits for the owner's review (2026-12-28)
- Phase: 112. Builds on ADR-0024 (portal access) and ADR-0105 (verify many).

## Context

After an import and a bulk verification, hundreds of guardians still had no login, could see nothing, and got no messages. Each
of these was set on one student's or guardian's page at a time.

## Decision

1. **A second view on the Verify guardians page,** for VERIFIED guardians only, one row per guardian with all their children. Three
   steps, each with a count and a confirmation: make logins, send invites, record message permission. No step does another's
   work, and neither an import nor verifying does any of them. At most one page (50) at a time.
2. **Only the owner:** a new permission `guardians.onboard`, in all branches, together with `guardians.portal` and
   `guardians.manage`. The principal keeps what they had: one guardian at a time.
3. **Making a login sends nothing.** It uses the email recorded for the guardian. Where no area was chosen for a child yet, the
   owner chooses what the guardian may see (nothing is ticked beforehand); an earlier choice stays.
4. **Some are left out and named, with the reason:** no email; the same email as another guardian (the app does not guess whose it
   is); an email that already belongs to somebody in the institute, so that a wrong address in a file can never open the
   portal on a staff account. For these the guardian's own page remains.
5. **"Send invites" is the only thing that sends.** One email per guardian: the guardian's row is locked while it goes out, and the
   activity log (`guardian.portal_invited`) is the record that it did, so pressing twice sends one. A failed one stays "not
   sent". After three failures in a row, or without an email service, it stops and says so.
6. **The link in an invitation works once, for 7 days,** not the hour of ADR-0004: parents open it in the evening. It is only sent
   to an account that has NO password yet. Someone who has one is told to sign in with it. Choosing a password cancels every
   other open link of that person.
7. **Message permission records an agreement the parent already gave.** The owner ticks "Parent agreed to messages", says how (on the
   admission form, or in person) and confirms the count. Each link gets its own entry (`student_guardian.messages_agreed`) with
   who, when and how. It is never set by an import or by default; guardians who were not ticked get no messages.
8. **Permission that was taken back stays off.** If it was switched off on a student's page, or the link was revoked, only the
   student's page can give it again. A guardian's own opt-outs are not touched.

## Not in this decision

Sending an invitation again (the parent uses "Forgot your password?"), logins without an email, and student logins in bulk.
