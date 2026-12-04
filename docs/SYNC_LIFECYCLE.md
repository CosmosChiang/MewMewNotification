# Notification Synchronization Lifecycle

All synchronization triggers use `NotificationManager.requestSync(trigger)`. Alarm, startup, popup refresh, and force refresh calls that overlap share one promise and receive the same structured result. Force refresh is coalesced with an existing run and never starts a second Redmine request.

## SyncResult

A synchronization result contains `status`, `success`, `stale`, `startedAt`, `completedAt`, `lastSuccessAt`, `errorCode`, `retry`, and `trigger`. Supported statuses are `success`, `failure`, `stale`, and `retryScheduled`. Each run carries the connection configuration it started with and checks its profile before saving results.

## Alarms and retry

The periodic alarm is created when missing or when its interval changes. Loading the service worker only repairs the alarm. Long `Retry-After` waits use the separate `redmine-notification-retry` alarm and local retry metadata. All sync triggers for that connection observe the stored retry deadline. The retry count is capped at three and the delay at 300 seconds.

## Timeouts

Every Redmine fetch owns an `AbortController`. Its 30-second timer aborts the underlying request and is cleared in `finally` for success, failure, and timeout paths.

## Issue writes

A confirmed Redmine write clears the submitted reply draft even when the follow-up read fails. The popup offers a separate refresh in that case. A write with an uncertain result leaves a profile-scoped marker without any draft content. The popup directs the user to check the issue on Redmine and confirm whether it is safe to submit again. The marker survives popup and worker restarts.
