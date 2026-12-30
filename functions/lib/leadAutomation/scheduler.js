"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WORKFLOW_STEP_TASK_QUEUE = exports.LEAD_MESSAGE_TASK_QUEUE = exports.CLOUD_TASKS_MAX_SCHEDULE_WINDOW_MS = void 0;
exports.enqueueCloudTask = enqueueCloudTask;
const functions_1 = require("firebase-admin/functions");
/**
 * Cloud Tasks supports scheduling up to 30 days ahead.
 * Leave a 24h safety buffer so delays beyond 29 days are persisted in Firestore
 * with `cloudTaskWindowDeferred: true` and picked up by Cloud Scheduler reconciliation.
 */
exports.CLOUD_TASKS_MAX_SCHEDULE_WINDOW_MS = 29 * 24 * 60 * 60 * 1000;
exports.LEAD_MESSAGE_TASK_QUEUE = 'dispatchScheduledMessageTask';
exports.WORKFLOW_STEP_TASK_QUEUE = 'processWorkflowStepTask';
/**
 * Enqueues a Cloud Tasks task via Firebase Admin SDK (`getFunctions().taskQueue(...)`).
 * If the target timestamp exceeds Cloud Tasks' 30-day window, marks it deferred so the
 * periodic Cloud Scheduler reconciler schedules it automatically once it enters the window.
 * If running in local emulator / unit tests where Cloud Tasks isn't active, returns a safe
 * fallback flag so the persisted Firestore document remains picked up by the reconciler.
 */
async function enqueueCloudTask(params) {
    const nowMs = params.nowMs ?? Date.now();
    const deltaMs = params.scheduleTimeMs - nowMs;
    if (deltaMs > exports.CLOUD_TASKS_MAX_SCHEDULE_WINDOW_MS) {
        return {
            enqueued: false,
            deferredBeyondWindow: true,
            fallbackReason: 'exceeds_cloud_tasks_window',
        };
    }
    // Skip real Cloud Tasks network calls during Jest unit tests / emulator unless explicitly enabled
    if (process.env.FUNCTIONS_EMULATOR === 'true' ||
        process.env.JEST_WORKER_ID !== undefined ||
        process.env.DISABLE_CLOUD_TASKS === 'true') {
        return {
            enqueued: false,
            deferredBeyondWindow: false,
            fallbackReason: 'emulator_or_test_mode',
        };
    }
    try {
        const queue = (0, functions_1.getFunctions)().taskQueue(params.queueName);
        const scheduleTime = deltaMs > 2_000 ? new Date(params.scheduleTimeMs) : undefined;
        await queue.enqueue(params.payload, {
            ...(scheduleTime ? { scheduleTime } : {}),
            ...(params.taskId ? { id: params.taskId } : {}),
            dispatchDeadlineSeconds: 180,
        });
        return {
            enqueued: true,
            deferredBeyondWindow: false,
            cloudTaskName: `${params.queueName}/${params.taskId || 'auto'}`,
        };
    }
    catch (err) {
        // Graceful degradation: document stays persisted in Firestore as 'pending'
        // and the scheduled reconciler will dispatch it safely when due.
        console.warn(`[Scheduler] Cloud Tasks enqueue skipped/failed for ${params.queueName}:`, err?.message || err);
        return {
            enqueued: false,
            deferredBeyondWindow: false,
            fallbackReason: String(err?.message || 'enqueue_failed'),
        };
    }
}
//# sourceMappingURL=scheduler.js.map