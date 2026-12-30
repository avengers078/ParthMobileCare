import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { LeadDashboardScreen } from '../screens/leadAutomation/LeadDashboardScreen';
import { AllLeadsScreen } from '../screens/leadAutomation/AllLeadsScreen';
import { AddLeadScreen } from '../screens/leadAutomation/AddLeadScreen';
import { LeadDetailsScreen } from '../screens/leadAutomation/LeadDetailsScreen';
import { AutomationWorkflowsScreen } from '../screens/leadAutomation/AutomationWorkflowsScreen';
import { WorkflowBuilderScreen } from '../screens/leadAutomation/WorkflowBuilderScreen';
import { WhatsAppTemplatesScreen } from '../screens/leadAutomation/WhatsAppTemplatesScreen';
import { CampaignsScreen } from '../screens/leadAutomation/CampaignsScreen';
import { ScheduledMessagesScreen } from '../screens/leadAutomation/ScheduledMessagesScreen';
import { MessageHistoryScreen } from '../screens/leadAutomation/MessageHistoryScreen';
import { LeadAnalyticsScreen } from '../screens/leadAutomation/LeadAnalyticsScreen';
import { AutomationSettingsScreen } from '../screens/leadAutomation/AutomationSettingsScreen';

const Stack = createNativeStackNavigator();

export const LeadAutomationNavigator: React.FC = () => {
  return (
    <Stack.Navigator
      initialRouteName="LeadDashboard"
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="LeadDashboard" component={LeadDashboardScreen} />
      <Stack.Screen name="AllLeads" component={AllLeadsScreen} />
      <Stack.Screen name="AddLead" component={AddLeadScreen} />
      <Stack.Screen name="LeadDetails" component={LeadDetailsScreen} />
      <Stack.Screen name="AutomationWorkflows" component={AutomationWorkflowsScreen} />
      <Stack.Screen name="WorkflowBuilder" component={WorkflowBuilderScreen} />
      <Stack.Screen name="WhatsAppTemplates" component={WhatsAppTemplatesScreen} />
      <Stack.Screen name="Campaigns" component={CampaignsScreen} />
      <Stack.Screen name="ScheduledMessages" component={ScheduledMessagesScreen} />
      <Stack.Screen name="MessageHistory" component={MessageHistoryScreen} />
      <Stack.Screen name="LeadAnalytics" component={LeadAnalyticsScreen} />
      <Stack.Screen name="AutomationSettings" component={AutomationSettingsScreen} />
    </Stack.Navigator>
  );
};
