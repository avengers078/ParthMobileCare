/**
 * Centralized Human-Readable Error & Message Handler for Parth Mobile Care Admin Web Portal
 * Ensures no raw Firebase technical codes, stack traces, or developer jargon are exposed to the client.
 */

export interface ErrorLogContext {
  module?: string;
  action?: string;
  operationId?: string;
}

const SENSITIVE_KEY_PATTERN = /password|token|secret|credential|aadhaar|pin|key/i;

function sanitizeForLog(value: any): any {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      code: (value as any).code,
    };
  }
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      cleaned[k] = '[REDACTED]';
    } else {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

export function logAdminError(error: any, context?: ErrorLogContext): void {
  if (import.meta.env?.DEV || typeof window !== 'undefined') {
    if (context && (context.module || context.action || context.operationId)) {
      console.warn('[AdminPortal Error Captured]', {
        module: context.module || 'Dashboard',
        action: context.action || 'unknown',
        operationId: context.operationId,
        error: sanitizeForLog(error),
      });
    } else {
      console.warn('[AdminPortal Error Captured]', error);
    }
  }
}

const TECHNICAL_JARGON_PATTERNS: RegExp[] = [
  /firebase/i,
  /firestore/i,
  /typeerror/i,
  /referenceerror/i,
  /syntaxerror/i,
  /rangeerror/i,
  /undefined is not/i,
  /cannot read propert/i,
  /cannot set propert/i,
  /is not a function/i,
  /unhandled/i,
  /promise rejection/i,
  /internal server/i,
  /error code/i,
  /status code/i,
  /api request/i,
  /query failed/i,
  /function execution/i,
  /function not working/i,
  /invalid payload/i,
  /schema validation/i,
  /stack/i,
  /\bat\s+\S+/i,
  /auth\//i,
  /\{.*\}/,
  /\[.*\]/,
  /\b0x[0-9a-f]+\b/i,
];

function containsTechnicalJargon(msg: string): boolean {
  return TECHNICAL_JARGON_PATTERNS.some((pattern) => pattern.test(msg));
}

export function getFriendlyAdminErrorMessage(
  error: any,
  fallback = 'Something went wrong. Please try again.',
  context?: ErrorLogContext
): string {
  if (!error) return fallback;

  // Log raw technical diagnostics securely in developer console
  logAdminError(error, context);

  const rawCode = String(error?.code || '').toLowerCase();
  const rawMsg = String(error?.message || error || '').trim();
  const lowerMsg = rawMsg.toLowerCase();

  // 1. Permission & Authorization Failures
  if (
    rawCode.includes('permission-denied') ||
    lowerMsg.includes('permission-denied') ||
    lowerMsg.includes('missing or insufficient permissions') ||
    lowerMsg.includes('insufficient permissions') ||
    rawMsg.includes('PERMISSION_DENIED') ||
    lowerMsg.includes('unauthorized')
  ) {
    return "You don't have permission to perform this action.";
  }

  // 2. Authentication, Password & Session
  if (
    rawCode.includes('auth/wrong-password') ||
    rawCode.includes('auth/invalid-credential') ||
    lowerMsg.includes('wrong password') ||
    lowerMsg.includes('invalid credential')
  ) {
    return 'The current password entered is incorrect. Please verify and try again.';
  }

  if (
    rawCode.includes('auth/requires-recent-login') ||
    lowerMsg.includes('requires-recent-login') ||
    lowerMsg.includes('recent login')
  ) {
    return 'For security reasons, this action requires a fresh sign-in. Please log out and log back in.';
  }

  if (
    rawCode.includes('auth/weak-password') ||
    lowerMsg.includes('weak-password')
  ) {
    return 'The new password is too weak. Please choose at least 6 characters with a combination of letters and numbers.';
  }

  if (
    rawCode.includes('auth/invalid-email') ||
    lowerMsg.includes('invalid-email')
  ) {
    return 'Please enter a valid email address.';
  }

  if (
    rawCode.includes('unauthenticated') ||
    lowerMsg.includes('unauthenticated') ||
    rawCode.includes('auth/id-token-expired') ||
    rawCode.includes('auth/user-token-expired') ||
    lowerMsg.includes('session expired') ||
    lowerMsg.includes('token expired')
  ) {
    return 'Your session has expired. Please sign in again.';
  }

  // 3. Network & Connection Failures
  if (
    rawCode.includes('network-request-failed') ||
    rawCode.includes('unavailable') ||
    rawCode.includes('deadline-exceeded') ||
    lowerMsg.includes('network') ||
    lowerMsg.includes('offline') ||
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('could not reach') ||
    lowerMsg.includes('transport') ||
    lowerMsg.includes('timed out') ||
    lowerMsg.includes('timeout')
  ) {
    return 'Unable to connect. Please check your internet and try again.';
  }

  // 4. Record Already Exists / Duplication
  if (
    rawCode.includes('already-exists') ||
    rawCode.includes('email-already-in-use') ||
    lowerMsg.includes('already exists')
  ) {
    return 'A staff account or record with these details already exists in the store directory.';
  }

  // 5. Missing / Deleted Records
  if (
    rawCode.includes('user-not-found') ||
    lowerMsg.includes('user-not-found')
  ) {
    return 'Staff account not found in authentication directory.';
  }

  if (
    rawCode.includes('not-found') ||
    lowerMsg.includes('does not exist') ||
    lowerMsg.includes('no document to update') ||
    lowerMsg.includes('not found')
  ) {
    return 'This record could not be found. It may have been updated or removed.';
  }

  // 6. Precondition / State Conflict
  if (rawCode.includes('failed-precondition') || lowerMsg.includes('failed-precondition')) {
    if (lowerMsg.includes('deactivated') || lowerMsg.includes('inactive')) {
      return 'Cannot perform this action on an inactive account. Please reactivate the staff account first.';
    }
    return 'This action cannot be completed right now because the record was updated. Please refresh and try again.';
  }

  // 7. Invalid Argument / Validation
  if (rawCode.includes('invalid-argument') || lowerMsg.includes('invalid-argument')) {
    const cleanMsg = rawMsg
      .replace(/^FirebaseError:\s*/i, '')
      .replace(/^invalid-argument:\s*/i, '')
      .replace(/\[.*?\]/g, '')
      .trim();
    if (cleanMsg && !containsTechnicalJargon(cleanMsg)) {
      return cleanMsg;
    }
    return 'Please check the details you entered and try again.';
  }

  // 8. Quota / Too Many Requests
  if (
    rawCode.includes('too-many-requests') ||
    rawCode.includes('resource-exhausted') ||
    lowerMsg.includes('too-many-requests')
  ) {
    return 'Too many requests. Please wait a moment and try again.';
  }

  // 9. Internal / Server Errors
  if (
    rawCode.includes('internal') ||
    rawCode.includes('unknown') ||
    rawCode.includes('data-loss') ||
    rawCode.includes('aborted')
  ) {
    return fallback;
  }

  // 10. Pass through only if the message is short, clean, and free of technical jargon
  if (
    typeof rawMsg === 'string' &&
    rawMsg.length > 0 &&
    rawMsg.length < 160 &&
    !rawMsg.includes('Error:') &&
    !rawMsg.includes('(') &&
    !containsTechnicalJargon(rawMsg)
  ) {
    return rawMsg;
  }

  return fallback;
}

/**
 * Centralized client-friendly messages for common dashboard operations.
 */
export const ADMIN_MESSAGES = {
  LOADING: 'Loading information, please wait...',
  LOAD_FAILED: "We couldn't load the information. Please try again.",
  SAVE_FAILED: "We couldn't save your changes. Please try again.",
  DELETE_FAILED: "We couldn't delete this record. Please try again.",
  SESSION_EXPIRED: 'Your session has expired. Please sign in again.',
  PERMISSION_DENIED: "You don't have permission to perform this action.",
  NETWORK_ERROR: 'Unable to connect. Please check your internet and try again.',
  RECORD_NOT_FOUND: 'This record could not be found. It may have been updated or removed.',
  REQUIRED_FIELDS: 'Please fill in all required fields.',
} as const;
