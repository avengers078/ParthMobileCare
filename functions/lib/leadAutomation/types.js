"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CRM_TO_LEGACY_STATUS = exports.DEFAULT_OPT_OUT_KEYWORDS = exports.DEFAULT_BUSINESS_ID = void 0;
exports.DEFAULT_BUSINESS_ID = 'parth_mobile_care';
exports.DEFAULT_OPT_OUT_KEYWORDS = [
    'stop',
    'unsubscribe',
    'not interested',
    'cancel',
    'બંધ કરો',
    'મેસેજ ન કરો',
];
exports.CRM_TO_LEGACY_STATUS = {
    new: 'new',
    contacted: 'follow_up',
    interested: 'interested',
    follow_up_required: 'follow_up',
    hot_lead: 'interested',
    negotiation: 'interested',
    converted: 'purchased',
    not_interested: 'lost',
    lost: 'lost',
    unsubscribed: 'lost',
};
//# sourceMappingURL=types.js.map