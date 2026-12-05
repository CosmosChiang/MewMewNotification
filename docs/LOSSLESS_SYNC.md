# Lossless Notification Synchronization

Notification synchronization requests up to 100 issues per page, independently of the popup display limit and 100-record history limit. Each Redmine list is sorted by ascending issue ID and includes all statuses. After a full page, the next request uses Redmine's integer `issue_id` filter to start after the last ID received. An issue disappearing from an earlier page does not shift the starting point of the next request.

## Cursor and replay

The cursor stores a watermark, the filter scope, an unfinished reconciliation queue, and the last full-scan timestamp. It advances to the HTTP `Date` observed at the start of a scan. Incremental queries begin two minutes before the committed watermark. Without a valid date, the previous watermark is retained for replay. Issue snapshots and notification record IDs make repeated events idempotent within the retained state.

The profile's issue snapshots, read and seen IDs, retained history, sync health, and cursor are written in one storage batch. If the batch fails, the previous snapshot and cursor remain available for replay. Local inbox actions and synchronization use the same profile queue when writing shared state.

## Reconciliation

Previously tracked issues that are missing from a full scan enter a persistent queue. Incremental results contain recently updated issues only. A sync can fetch up to 20 queued issues directly. Closed and reassigned issues pass through the same notification policy as primary results. HTTP 404 and 403 are recorded as unavailable.

The first sync, an assigned/watched scope change, and the first sync after the 24-hour reconciliation interval trigger a full scan. Unfinished IDs remain in the queue for the next run.
