# API limits and conventions

The Larkspur REST API follows the same conventions on every endpoint. This page covers the limits that apply to API clients, how pagination works and how webhooks are delivered, so integrations behave well under load.

## Rate limits

Each API key may send 600 requests per minute, with short bursts of up to 100 requests allowed on top of that. Limits are counted per key, so two integrations that use separate keys do not affect each other. Endpoints that export large reports have their own, lower limit of 10 requests per minute. Enterprise customers can ask their account manager for a higher limit, which is applied to specific keys rather than to the whole organisation.

## Limit headers and errors

Every response includes headers that tell the client how much of its budget is left: X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset, the last one in seconds since the epoch. A client that goes over its limit receives status 429 with a Retry-After header saying how many seconds to wait. Requests rejected this way are not counted against the budget. Clients that ignore Retry-After and keep retrying are blocked for one hour.

## Pagination

List endpoints use cursor-based pagination. A response contains up to 50 items by default, and the page size can be raised to 200 with the limit parameter. The next_cursor field in the response is passed back as the cursor parameter to get the following page, and it is null on the last page. Cursors stay valid for 24 hours. Offset-based paging is not supported, because results would shift while new records are being created.

## Idempotency

POST requests can carry an Idempotency-Key header so that a retried request is not executed twice. Larkspur remembers each key for 24 hours together with the response it produced, and a repeated request with the same key returns that stored response unchanged. Reusing a key with a different request body is rejected with status 422, because it usually means two unrelated requests were given the same key by mistake.

## Webhooks

Webhooks are sent as POST requests with a JSON body and a signature header that is an HMAC of the body made with the endpoint's signing secret. An endpoint must answer with a 2xx status within ten seconds, or the delivery counts as failed. Failed deliveries are retried with exponential backoff for up to three days, at most 15 attempts in total. An endpoint that keeps failing for three days is disabled, and the account owners receive an email explaining how to enable it again.

## Versioning

The API version is part of the URL path, for example /v2/projects. Additive changes such as new fields or new endpoints are made within a version without notice, so clients must ignore fields they do not recognise. Breaking changes only happen in a new version, and an old version keeps working for at least twelve months after its successor is released. Deprecated versions return a Sunset header with the date they will stop working.
