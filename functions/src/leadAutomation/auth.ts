import * as admin from 'firebase-admin';
import { HttpsError } from 'firebase-functions/v2/https';
import { BusinessRole, DEFAULT_BUSINESS_ID } from './types';

export interface AuthorizedActor {
  uid: string;
  businessId: string;
  role: BusinessRole;
  name: string;
  email: string;
  isActive: boolean;
}

export function getBusinessRefs(db: admin.firestore.Firestore, businessId: string) {
  const bizRef = db.collection('businesses').doc(businessId);
  return {
    root: bizRef,
    leads: db.collection('leads'),
    members: bizRef.collection('members'),
    phoneIndex: bizRef.collection('phoneIndex'),
    workflows: bizRef.collection('automationWorkflows'),
    enrollments: bizRef.collection('workflowEnrollments'),
    scheduledMessages: bizRef.collection('scheduledMessages'),
    messageHistory: bizRef.collection('messageHistory'),
    templates: bizRef.collection('whatsappTemplates'),
    campaigns: bizRef.collection('campaigns'),
    activities: bizRef.collection('leadActivities'),
    settings: bizRef.collection('automationSettings'),
    events: bizRef.collection('automationEvents'),
    webhookEvents: bizRef.collection('processedWebhookEvents'),
  };
}

export function normalizeRole(rawRole?: string): BusinessRole {
  const r = String(rawRole || '').trim().toLowerCase();
  if (r === 'owner') return 'owner';
  if (r === 'admin') return 'admin';
  if (r === 'manager') return 'manager';
  return 'employee';
}

export function isAdminOrOwner(role: BusinessRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function isManagerOrAbove(role: BusinessRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function sanitizeBusinessId(raw?: unknown): string {
  const candidate = typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_BUSINESS_ID;
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(candidate)) {
    throw new HttpsError('invalid-argument', 'Invalid businessId format.');
  }
  return candidate;
}

/**
 * Verifies authentication, business membership, active status, and optional minimum role.
 * Never trusts client-provided role claims or business IDs without server-side Firestore verification.
 */
export async function requireBusinessMember(
  db: admin.firestore.Firestore,
  requestAuth: { uid?: string; token?: any } | undefined,
  requestedBusinessId?: unknown,
  allowedRoles?: BusinessRole[]
): Promise<AuthorizedActor> {
  if (!requestAuth || !requestAuth.uid) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }

  const uid = requestAuth.uid;
  const businessId = sanitizeBusinessId(requestedBusinessId);

  // 1. Check explicit business membership doc first (supports multi-tenant isolation)
  const memberSnap = await db.collection('businesses').doc(businessId).collection('members').doc(uid).get();
  if (memberSnap.exists) {
    const member = memberSnap.data() || {};
    if (member.isActive === false) {
      throw new HttpsError('permission-denied', 'Your business membership is inactive.');
    }
    const role = normalizeRole(member.role);
    if (allowedRoles && !allowedRoles.includes(role)) {
      throw new HttpsError('permission-denied', `Requires one of roles: ${allowedRoles.join(', ')}.`);
    }
    return {
      uid,
      businessId,
      role,
      name: String(member.name || requestAuth.token?.name || 'Team Member'),
      email: String(member.email || requestAuth.token?.email || ''),
      isActive: true,
    };
  }

  // 2. Legacy compatibility fallback ONLY for the single default Parth Mobile Care business
  if (businessId !== DEFAULT_BUSINESS_ID) {
    throw new HttpsError('permission-denied', 'You do not belong to the requested business.');
  }

  const userSnap = await db.collection('users').doc(uid).get();
  if (!userSnap.exists) {
    throw new HttpsError('permission-denied', 'User profile not found in store records.');
  }

  const user = userSnap.data() || {};
  if (user.isActive === false) {
    throw new HttpsError('permission-denied', 'User account is inactive.');
  }
  if (user.registrationStatus === 'pending' || user.registrationStatus === 'rejected') {
    throw new HttpsError('permission-denied', 'Staff account registration is not approved.');
  }

  const role = normalizeRole(user.role);
  if (allowedRoles && !allowedRoles.includes(role)) {
    throw new HttpsError('permission-denied', `Action requires role: ${allowedRoles.join(' / ')}.`);
  }

  return {
    uid,
    businessId: DEFAULT_BUSINESS_ID,
    role,
    name: String(user.name || requestAuth.token?.name || 'Staff Member'),
    email: String(user.email || requestAuth.token?.email || ''),
    isActive: true,
  };
}
