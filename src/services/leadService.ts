import { CustomerLead, LeadHistoryItem, LeadStatus, User } from '../types';
import { StorageService } from './storageService';
import { getTodayDateString } from '../utils/format';

export function isPendingFollowUpLead(
  lead: CustomerLead,
  todayStr: string = getTodayDateString()
): boolean {
  return (
    (lead.status === 'follow_up' || lead.status === 'new' || lead.status === 'interested') &&
    Boolean(lead.followUpDate) &&
    String(lead.followUpDate) <= todayStr
  );
}

export class LeadService {
  /**
   * Fetch leads scoped by role and user ID: Admin sees all, Staff sees self (created or assigned)
   */
  static async getLeadsForUser(user: User, statusFilter?: LeadStatus): Promise<CustomerLead[]> {
    const leads = await StorageService.getLeads();
    const filtered = user.role === 'admin'
      ? leads
      : leads.filter(l => l.createdBy === user.id || l.assignedTo === user.id);
    if (statusFilter) {
      return filtered.filter(l => l.status === statusFilter);
    }
    return filtered;
  }

  /**
   * Fetch all leads or filter by status
   */
  static async getLeads(statusFilter?: LeadStatus): Promise<CustomerLead[]> {
    const leads = await StorageService.getLeads();
    if (statusFilter) {
      return leads.filter(l => l.status === statusFilter);
    }
    return leads;
  }

  /**
   * Create a new Customer Lead
   */
  static async createLead(
    leadData: Omit<CustomerLead, 'id' | 'createdAt' | 'updatedAt' | 'history' | 'status' | 'createdBy' | 'createdByName'> & {
      createdBy?: string;
      createdByName?: string;
    },
    currentUser: User,
    initialStatus: LeadStatus = 'new',
    _triggerWhatsApp: boolean = false
  ): Promise<CustomerLead> {
    // Duplicate submission guard (<10s window with identical customer phone and name)
    const existingLeads = await StorageService.getLeads();
    const tenSecondsAgo = Date.now() - 10000;
    const duplicate = existingLeads.find(
      l =>
        l.phone === leadData.phone &&
        l.name.trim().toLowerCase() === leadData.name.trim().toLowerCase() &&
        new Date(l.createdAt).getTime() > tenSecondsAgo
    );
    if (duplicate) {
      console.warn('[LeadService] Duplicate lead creation attempt ignored within 10s window.');
      return duplicate;
    }

    const timestamp = new Date().toISOString();
    const newLead: CustomerLead = {
      ...leadData,
      id: `lead_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      status: initialStatus,
      createdBy: currentUser.id,
      createdByName: currentUser.name,
      assignedTo: currentUser.id,
      assignedToName: currentUser.name,
      createdAt: timestamp,
      updatedAt: timestamp,
      history: [
        {
          timestamp,
          updatedBy: currentUser.name,
          status: initialStatus,
          notes: leadData.remarks || 'Lead captured at Parth Mobile Care',
        },
      ],
    };

    const savedLead = await StorageService.saveLead(newLead, {
      adminActivityNotification: {
        module: 'leads',
        eventType: 'lead_created',
        actorId: currentUser.id,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        recordId: newLead.id,
        title: 'New Customer Lead',
        description: `${currentUser.name} added a new lead (${newLead.interestedBrand} ${newLead.interestedModel}).`,
      },
    });

    // Add In-App Notification (deterministic ID prevents duplicate creation alerts)
    await StorageService.addNotification({
      id: `notif_lead_new_${newLead.id}`,
      title: 'New Customer Lead',
      body: `${newLead.name} (${newLead.interestedBrand} ${newLead.interestedModel}) registered by ${currentUser.name}`,
      type: 'lead',
      relatedId: newLead.id,
    });

    // This records the scheduled follow-up in the in-app notification list.
    // A due-time background push requires a deployed trusted sender; the current
    // Firebase Spark project does not provide that server execution.
    if (newLead.followUpDate) {
      const timeDisplay = newLead.followUpTime ? ` at ${newLead.followUpTime}` : '';
      const schedKey = `${newLead.followUpDate}_${newLead.followUpTime || 'any'}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      await StorageService.addNotification({
        id: `notif_followup_sched_${newLead.id}_${schedKey}`,
        title: 'Follow-Up Scheduled',
        body: `Follow-up call with ${newLead.name} (${newLead.phone}) scheduled for ${newLead.followUpDate}${timeDisplay}.`,
        type: 'follow_up',
        relatedId: newLead.id,
      });
    }

    return savedLead || newLead;
  }

  /**
   * Update existing lead status, notes, or follow-up schedule
   */
  static async updateLeadStatus(
    leadId: string,
    newStatus: LeadStatus,
    notes: string,
    currentUser: User,
    followUpDate?: string,
    followUpTime?: string
  ): Promise<CustomerLead | null> {
    const leads = await StorageService.getLeads();
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return null;

    const timestamp = new Date().toISOString();
    const historyItem: LeadHistoryItem = {
      timestamp,
      updatedBy: currentUser.name,
      status: newStatus,
      notes: notes || `Status changed to ${newStatus}`,
    };

    const updatedLead: CustomerLead = {
      ...lead,
      status: newStatus,
      followUpDate: followUpDate || lead.followUpDate,
      followUpTime: followUpTime || lead.followUpTime,
      updatedAt: timestamp,
      history: [historyItem, ...(lead.history || [])],
    };

    await StorageService.saveLead(updatedLead);

    return updatedLead;
  }

  /**
   * Update full details of a customer lead (name, phone, brand, model, budget, etc.)
   */
  static async updateLeadDetails(
    leadId: string,
    updatedData: Partial<CustomerLead>,
    currentUser: User
  ): Promise<CustomerLead | null> {
    const leads = await StorageService.getLeads();
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return null;

    const timestamp = new Date().toISOString();
    const historyItem: LeadHistoryItem = {
      timestamp,
      updatedBy: currentUser.name,
      status: (updatedData.status || lead.status) as LeadStatus,
      notes: 'Customer details updated by ' + currentUser.name,
    };

    const updatedLead: CustomerLead = {
      ...lead,
      ...updatedData,
      updatedAt: timestamp,
      history: [historyItem, ...(lead.history || [])],
    };

    await StorageService.saveLead(updatedLead);

    // Schedule Follow-Up Notification if date/time changed
    if (
      updatedData.followUpDate &&
      (updatedData.followUpDate !== lead.followUpDate || updatedData.followUpTime !== lead.followUpTime)
    ) {
      const timeDisplay = updatedLead.followUpTime ? ` at ${updatedLead.followUpTime}` : '';
      const reschedKey = `${updatedLead.followUpDate}_${updatedLead.followUpTime || 'any'}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      await StorageService.addNotification({
        id: `notif_followup_resched_${updatedLead.id}_${reschedKey}`,
        title: 'Follow-Up Rescheduled',
        body: `Follow-up call with ${updatedLead.name} (${updatedLead.phone}) updated to ${updatedLead.followUpDate}${timeDisplay}.`,
        type: 'follow_up',
        relatedId: updatedLead.id,
      });
    }

    return updatedLead;
  }

  /**
   * Delete customer lead
   */
  static async deleteLead(leadId: string): Promise<void> {
    await StorageService.deleteLead(leadId);
  }

  /**
   * Fetch leads that have follow-ups scheduled for today or earlier
   */
  static async getDueFollowUps(): Promise<CustomerLead[]> {
    const today = getTodayDateString();
    const leads = await StorageService.getLeads();
    return leads.filter(l => isPendingFollowUpLead(l, today));
  }
}

