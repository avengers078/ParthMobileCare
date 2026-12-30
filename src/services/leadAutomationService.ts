import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import Papa from 'papaparse';
import FirebaseService from './firebase';
import {
  AutomationSettings,
  AutomationWorkflow,
  Campaign,
  CrmLead,
  CrmLeadStatus,
  DEFAULT_BUSINESS_ID,
  LeadActivity,
  LeadAnalyticsSummary,
  MessageHistoryRecord,
  ScheduledMessage,
  WhatsAppTemplate,
  WorkflowEnrollment,
  extractTemplateVariablesClient,
} from '../types/leadAutomation';

const callFn = async <TReq = any, TRes = any>(name: string, payload: TReq): Promise<TRes> => {
  await FirebaseService.init();
  const fn = httpsCallable<TReq, TRes>(FirebaseService.getFunctions('us-central1'), name);
  const res = await fn(payload);
  return res.data;
};

const bizCol = (businessId: string, sub: string) =>
  collection(FirebaseService.getFirestore(), 'businesses', businessId, sub);

const bizDoc = (businessId: string, sub: string, id: string) =>
  doc(FirebaseService.getFirestore(), 'businesses', businessId, sub, id);

export class LeadAutomationService {
  static businessId = DEFAULT_BUSINESS_ID;

  static async initModule(): Promise<{
    success: boolean;
    settings: AutomationSettings;
    seededTemplates: number;
    seededWorkflows: number;
  }> {
    return callFn('initLeadAutomation', { businessId: this.businessId });
  }

  // ==================== LEADS ====================

  static async fetchLeads(maxCount = 200): Promise<CrmLead[]> {
    await FirebaseService.init();
    const q = query(
      collection(FirebaseService.getFirestore(), 'leads'),
      orderBy('createdAt', 'desc'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as CrmLead), id: d.id }));
  }

  static async fetchLeadById(leadId: string): Promise<CrmLead | null> {
    await FirebaseService.init();
    const snap = await getDoc(doc(FirebaseService.getFirestore(), 'leads', leadId));
    if (!snap.exists()) return null;
    return { ...(snap.data() as CrmLead), id: snap.id };
  }

  static async createLead(input: Partial<CrmLead>): Promise<{ success: boolean; lead: CrmLead }> {
    return callFn('createLead', { businessId: this.businessId, lead: input });
  }

  static async updateLead(leadId: string, patch: Partial<CrmLead>): Promise<{ success: boolean; lead: CrmLead }> {
    return callFn('updateLead', { businessId: this.businessId, leadId, patch });
  }

  static async deleteLead(leadId: string): Promise<{ success: boolean; leadId: string }> {
    return callFn('deleteLead', { businessId: this.businessId, leadId });
  }

  static async bulkUpdateStatus(leadIds: string[], crmStatus: CrmLeadStatus): Promise<{ updated: number; failed: number }> {
    let updated = 0;
    let failed = 0;
    for (const id of leadIds) {
      try {
        await this.updateLead(id, { crmStatus });
        updated++;
      } catch {
        failed++;
      }
    }
    return { updated, failed };
  }

  static async importLeadsFromCsv(csvText: string): Promise<{
    success: boolean;
    imported: number;
    duplicates: number;
    errors: Array<{ row: number; reason: string }>;
  }> {
    const parsed = Papa.parse<Record<string, any>>(csvText, {
      header: true,
      skipEmptyLines: true,
      transformHeader: h => h.trim(),
    });
    if (parsed.errors?.length && (!parsed.data || parsed.data.length === 0)) {
      throw new Error(parsed.errors[0].message || 'Failed to parse CSV content.');
    }
    return callFn('importLeads', { businessId: this.businessId, rows: parsed.data });
  }

  static exportLeadsToCsv(leads: CrmLead[]): string {
    const rows = leads.map(l => ({
      name: l.name,
      phone: l.normalizedPhone || l.phone,
      whatsappNumber: l.whatsappNumber || l.normalizedPhone || l.phone,
      interestedBrand: l.interestedBrand,
      interestedModel: l.interestedModel,
      budget: l.budget,
      source: l.source || 'manual_entry',
      status: l.crmStatus || l.status,
      priority: l.priority || 'medium',
      tags: (l.tags || []).join(', '),
      whatsappOptIn: l.whatsappOptIn ? 'yes' : 'no',
      consentSource: l.consentSource || '',
      followUpDate: l.followUpDate || '',
      assignedToName: l.assignedToName || '',
      notes: l.notes || l.remarks || '',
      createdAt: l.createdAt,
    }));
    return Papa.unparse(rows);
  }

  // ==================== ACTIVITIES & ENROLLMENTS ====================

  static async fetchLeadActivities(leadId: string, maxCount = 50): Promise<LeadActivity[]> {
    await FirebaseService.init();
    const q = query(
      bizCol(this.businessId, 'leadActivities'),
      where('leadId', '==', leadId),
      orderBy('createdAt', 'desc'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as LeadActivity), id: d.id }));
  }

  static async fetchRecentActivities(maxCount = 25): Promise<LeadActivity[]> {
    await FirebaseService.init();
    const q = query(
      bizCol(this.businessId, 'leadActivities'),
      orderBy('createdAt', 'desc'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as LeadActivity), id: d.id }));
  }

  static async addLeadNote(params: {
    leadId: string;
    note: string;
    actorId: string;
    actorName: string;
  }): Promise<void> {
    await FirebaseService.init();
    const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await setDoc(bizDoc(this.businessId, 'leadActivities', id), {
      id,
      businessId: this.businessId,
      leadId: params.leadId,
      type: 'note_added',
      title: 'Note Added',
      description: params.note.trim(),
      actorId: params.actorId,
      actorName: params.actorName,
      createdAt: new Date().toISOString(),
    });
  }

  static async fetchEnrollmentsForLead(leadId: string): Promise<WorkflowEnrollment[]> {
    await FirebaseService.init();
    const q = query(
      bizCol(this.businessId, 'workflowEnrollments'),
      where('leadId', '==', leadId),
      orderBy('updatedAt', 'desc'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as WorkflowEnrollment), id: d.id }));
  }

  // ==================== WORKFLOWS ====================

  static async fetchWorkflows(): Promise<AutomationWorkflow[]> {
    await FirebaseService.init();
    const q = query(bizCol(this.businessId, 'automationWorkflows'), orderBy('updatedAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as AutomationWorkflow), id: d.id }));
  }

  static async createWorkflow(workflow: Partial<AutomationWorkflow>): Promise<{ success: boolean; workflow: AutomationWorkflow }> {
    return callFn('createWorkflow', { businessId: this.businessId, workflow });
  }

  static async updateWorkflow(workflowId: string, patch: Partial<AutomationWorkflow>): Promise<{ success: boolean; workflow: AutomationWorkflow }> {
    return callFn('updateWorkflow', { businessId: this.businessId, workflowId, patch });
  }

  static async activateWorkflow(workflowId: string): Promise<{ success: boolean }> {
    return callFn('activateWorkflow', { businessId: this.businessId, workflowId });
  }

  static async pauseWorkflow(workflowId: string): Promise<{ success: boolean; cancelledMessages: number }> {
    return callFn('pauseWorkflow', { businessId: this.businessId, workflowId });
  }

  static async enrollLead(leadId: string, workflowId: string): Promise<{ success: boolean; enrollment: WorkflowEnrollment }> {
    return callFn('enrollLeadInWorkflowCallable', { businessId: this.businessId, leadId, workflowId });
  }

  static async setLeadPaused(leadId: string, paused: boolean): Promise<{ success: boolean }> {
    return callFn('setLeadAutomationPaused', { businessId: this.businessId, leadId, paused });
  }

  // ==================== TEMPLATES ====================

  static async fetchTemplates(): Promise<WhatsAppTemplate[]> {
    await FirebaseService.init();
    const q = query(bizCol(this.businessId, 'whatsappTemplates'), orderBy('updatedAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as WhatsAppTemplate), id: d.id }));
  }

  static async saveDraftTemplate(tpl: Partial<WhatsAppTemplate>, actorUid: string): Promise<WhatsAppTemplate> {
    await FirebaseService.init();
    const now = new Date().toISOString();
    const id = tpl.id || `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const body = String(tpl.body || '').trim();
    const payload: WhatsAppTemplate = {
      id,
      businessId: this.businessId,
      name: String(tpl.name || 'Untitled Draft').trim(),
      category: tpl.category || 'UTILITY',
      language: tpl.language || 'en',
      header: tpl.header?.trim() || '',
      body,
      footer: tpl.footer?.trim() || '',
      variables: extractTemplateVariablesClient(body),
      variableFieldMap: tpl.variableFieldMap || {
        customerName: 'name',
        mobileModel: 'interestedModel',
        brandName: 'interestedBrand',
        budget: 'budget',
        shopName: 'shopName',
        employeeName: 'assignedToName',
      },
      buttons: tpl.buttons || [],
      approvalStatus: 'draft',
      isMockDraft: true,
      createdAt: tpl.createdAt || now,
      updatedAt: now,
      createdBy: tpl.createdBy || actorUid,
    };
    await setDoc(bizDoc(this.businessId, 'whatsappTemplates', id), payload, { merge: true });
    return payload;
  }

  static async deleteDraftTemplate(templateId: string): Promise<void> {
    await FirebaseService.init();
    await deleteDoc(bizDoc(this.businessId, 'whatsappTemplates', templateId));
  }

  static async syncMetaTemplates(): Promise<{ success: boolean; syncedCount: number }> {
    return callFn('syncWhatsAppTemplates', { businessId: this.businessId });
  }

  // ==================== MESSAGES & SIMULATION ====================

  static async fetchScheduledMessages(params?: { leadId?: string; status?: string; maxCount?: number }): Promise<ScheduledMessage[]> {
    await FirebaseService.init();
    const constraints: any[] = [];
    if (params?.leadId) constraints.push(where('leadId', '==', params.leadId));
    if (params?.status) constraints.push(where('status', '==', params.status));
    constraints.push(orderBy('scheduledAtMs', 'desc'));
    constraints.push(limit(params?.maxCount || 100));
    const q = query(bizCol(this.businessId, 'scheduledMessages'), ...constraints);
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as ScheduledMessage), id: d.id }));
  }

  static async fetchMessageHistory(params?: { leadId?: string; maxCount?: number }): Promise<MessageHistoryRecord[]> {
    await FirebaseService.init();
    const constraints: any[] = [];
    if (params?.leadId) constraints.push(where('leadId', '==', params.leadId));
    constraints.push(orderBy('createdAt', 'desc'));
    constraints.push(limit(params?.maxCount || 100));
    const q = query(bizCol(this.businessId, 'messageHistory'), ...constraints);
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as MessageHistoryRecord), id: d.id }));
  }

  static async scheduleOrSendMessage(params: {
    leadId: string;
    templateId: string;
    scheduledAtIso?: string;
    dispatchImmediately?: boolean;
    simulateFailureMode?: 'none' | 'temporary' | 'permanent';
  }): Promise<any> {
    return callFn('scheduleWhatsAppMessage', { businessId: this.businessId, ...params });
  }

  static async cancelPendingMessages(params: {
    leadId?: string;
    campaignId?: string;
    messageId?: string;
    reason?: string;
  }): Promise<{ success: boolean; cancelled: number }> {
    return callFn('cancelPendingMessages', { businessId: this.businessId, ...params });
  }

  static async simulateReply(leadId: string, text: string): Promise<{
    success: boolean;
    optOutDetected: boolean;
    cancelledMessages: number;
    pausedEnrollments: number;
  }> {
    return callFn('simulateWhatsAppReply', { businessId: this.businessId, leadId, text });
  }

  static async retryMessage(messageId: string): Promise<any> {
    return callFn('retryEligibleMessage', { businessId: this.businessId, messageId });
  }

  // ==================== CAMPAIGNS ====================

  static async fetchCampaigns(): Promise<Campaign[]> {
    await FirebaseService.init();
    const q = query(bizCol(this.businessId, 'campaigns'), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as Campaign), id: d.id }));
  }

  static async createCampaign(campaign: Partial<Campaign>, scheduleNow = false): Promise<{
    success: boolean;
    campaign: Campaign;
    queuedCount: number;
  }> {
    return callFn('createCampaign', { businessId: this.businessId, campaign, scheduleNow });
  }

  static async scheduleCampaign(campaignId: string): Promise<{ success: boolean; queuedCount: number }> {
    return callFn('scheduleCampaign', { businessId: this.businessId, campaignId });
  }

  static async pauseOrCancelCampaign(campaignId: string, cancelAll = false): Promise<{ success: boolean; cancelled: number }> {
    return callFn('pauseCampaign', { businessId: this.businessId, campaignId, cancelAll });
  }

  // ==================== ANALYTICS & SETTINGS ====================

  static async getAnalytics(days = 30): Promise<LeadAnalyticsSummary> {
    const res = await callFn<{ businessId: string; days: number }, { success: boolean; analytics: LeadAnalyticsSummary }>(
      'getLeadAnalytics',
      { businessId: this.businessId, days }
    );
    return res.analytics;
  }

  static async fetchSettings(): Promise<AutomationSettings | null> {
    await FirebaseService.init();
    const snap = await getDoc(bizDoc(this.businessId, 'automationSettings', 'default'));
    if (!snap.exists()) return null;
    return snap.data() as AutomationSettings;
  }

  static async updateSettings(patch: Partial<AutomationSettings>): Promise<{
    success: boolean;
    settings: AutomationSettings;
    statusDetail: string;
  }> {
    return callFn('updateAutomationSettings', { businessId: this.businessId, patch });
  }
}
