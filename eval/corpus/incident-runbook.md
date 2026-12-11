# Incident response runbook

This runbook tells on-call engineers what to do when something breaks in production. Follow it during an incident even when the fix seems obvious, because the communication steps matter as much as the fix.

## Severity levels

Incidents are classified into three severity levels. SEV1 means a customer-facing outage or data loss for many customers, such as the dashboard being down or events being dropped. SEV2 means a major feature is degraded or a large customer is blocked. SEV3 covers minor bugs and internal tooling problems that can wait for working hours. When unsure, choose the higher severity; downgrading later is cheap, while a slow response to a real outage is not.

## On-call rotation

The primary and secondary on-call engineers rotate every week, with the handover on Monday at 10:00 UTC. The primary must acknowledge a page within five minutes, and if they do not, the page goes to the secondary automatically. On-call engineers receive a fixed weekly allowance plus extra pay for every night they are paged after midnight. Swaps between engineers are allowed as long as they are recorded in the scheduling tool before the shift starts.

## Declaring an incident

Anyone who notices a problem can declare an incident with the incident command in the chat tool. Declaring one creates a dedicated channel, pages the primary on-call and starts a timeline that records every message and decision. The first responder becomes the incident commander until they hand the role over. The commander coordinates the work and does not debug, so for a SEV1 the commander and the person fixing the problem should be different people.

## Communicating with customers

For SEV1 and SEV2 incidents, the status page is updated within fifteen minutes of the incident being declared and then at least every thirty minutes until it is resolved, even if there is nothing new to say. Updates describe the impact in plain language and never guess at a cause. The support team is told before the status page goes live, so agents are not surprised by customer questions. Enterprise customers with a named account manager also get a direct email.

## Escalation

If the on-call engineers cannot find the cause within thirty minutes of a SEV1, the commander pages the engineering manager on duty, who can bring in anyone in the company. Changes to the database or to infrastructure during an incident need a second engineer to review the command before it is run. Vendors such as the cloud provider are contacted through the premium support line, whose contract number is pinned in the incident channel.

## After the incident

Every SEV1 and SEV2 gets a written postmortem within five business days. The postmortem is blameless: it describes what happened, why the systems allowed it and what will change, without naming individuals as the cause. Follow-up actions are filed as tickets with owners and due dates, and the engineering leadership reviews open postmortem actions every month until they are closed.
