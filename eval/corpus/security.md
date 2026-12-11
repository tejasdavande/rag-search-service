# Security overview

This document describes how Larkspur protects customer accounts and data. It is written for administrators who configure their organisation and for security reviewers who assess the product during procurement.

## Single sign-on

Organisations on the Enterprise plan can require single sign-on through SAML 2.0 or OpenID Connect. Once SSO is enforced, passwords are disabled for every member of the organisation except one break-glass owner account, which keeps working if the identity provider is down. New users who sign in through the identity provider for the first time are created automatically with the member role, a process known as just-in-time provisioning. Removing a user in the identity provider ends their Larkspur sessions within fifteen minutes.

## Two-factor authentication

Every user can turn on two-factor authentication with an authenticator app or a hardware security key. Administrators can make two-factor authentication mandatory for the whole organisation, and users who have not set it up are asked to do so at their next sign-in. Text message codes are not supported because they can be intercepted through SIM swapping. Each user also gets ten single-use recovery codes, and generating a new set invalidates the old ones.

## API keys

API keys belong to the organisation, not to a person, so they keep working when the employee who created them leaves. Each key is limited to the scopes chosen when it was created, such as read-only access to reports. Keys should be rotated at least every ninety days, and the dashboard shows a warning next to any key older than that. A key is displayed once, at creation; Larkspur stores only a hash of it, so a lost key cannot be recovered and has to be replaced.

## Audit logs

Every sign-in, permission change, API key event and data export is written to the audit log with the actor, the IP address and the time. Administrators can search the audit log in the dashboard or stream it to their own log platform. Audit log entries are retained for 400 days and cannot be edited or deleted by anyone, including Larkspur staff.

## Encryption

Customer data is encrypted at rest with AES-256, using keys managed by the cloud provider's key management service and rotated yearly. All traffic to Larkspur uses TLS 1.2 or newer, and older protocol versions are refused at the load balancer. Backups are encrypted with a separate key and stored in a different region from the primary database, so a regional outage cannot take out both copies.

## Reporting a vulnerability

Security researchers can report vulnerabilities to the security team through the disclosure form on the website. The team acknowledges every report within two business days and keeps the reporter informed until the issue is resolved. Larkspur does not take legal action against researchers who act in good faith, avoid accessing other customers' data and give the team reasonable time to fix the issue before publishing it.
