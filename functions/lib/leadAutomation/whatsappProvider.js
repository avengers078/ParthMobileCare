"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MetaWhatsAppCloudProvider = exports.MockWhatsAppProvider = void 0;
exports.createWhatsAppProvider = createWhatsAppProvider;
const crypto = __importStar(require("crypto"));
/**
 * Fully functional Mock WhatsApp Provider (default).
 * Never makes external network requests or sends real WhatsApp messages.
 */
class MockWhatsAppProvider {
    constructor(options) {
        this.type = 'mock';
        this.failureRate = Math.max(0, Math.min(1, Number(options?.failureRate || 0)));
    }
    async checkStatus() {
        return {
            status: 'mock_mode',
            detail: 'Running in Mock Mode. No real WhatsApp messages are sent.',
        };
    }
    async sendTemplateMessage(input) {
        if (input.simulateFailureMode === 'permanent') {
            return {
                success: false,
                provider: 'mock',
                status: 'failed',
                errorCode: 'MOCK_PERM_RECIPIENT_INVALID',
                errorMessage: 'Simulated permanent failure: recipient number cannot receive template messages.',
                isPermanentFailure: true,
                isSimulated: true,
            };
        }
        if (input.simulateFailureMode === 'temporary') {
            return {
                success: false,
                provider: 'mock',
                status: 'failed',
                errorCode: 'MOCK_TEMP_RATE_LIMIT',
                errorMessage: 'Simulated temporary failure: rate limit exceeded. Eligible for retry.',
                isPermanentFailure: false,
                isSimulated: true,
            };
        }
        if (this.failureRate > 0 && Math.random() < this.failureRate) {
            return {
                success: false,
                provider: 'mock',
                status: 'failed',
                errorCode: 'MOCK_RANDOM_TEMP_ERROR',
                errorMessage: 'Simulated transient provider error.',
                isPermanentFailure: false,
                isSimulated: true,
            };
        }
        const digest = crypto
            .createHash('sha256')
            .update(`${input.idempotencyKey}|${Date.now()}`)
            .digest('hex')
            .slice(0, 16);
        return {
            success: true,
            provider: 'mock',
            providerMessageId: `mock_wamid.${digest}`,
            status: 'sent',
            isSimulated: true,
        };
    }
    async sendSessionMessage(input) {
        if (input.simulateFailureMode === 'permanent') {
            return {
                success: false,
                provider: 'mock',
                status: 'failed',
                errorCode: 'MOCK_PERM_WINDOW_CLOSED',
                errorMessage: 'Simulated permanent failure: 24-hour customer service window closed.',
                isPermanentFailure: true,
                isSimulated: true,
            };
        }
        if (input.simulateFailureMode === 'temporary') {
            return {
                success: false,
                provider: 'mock',
                status: 'failed',
                errorCode: 'MOCK_TEMP_UNAVAILABLE',
                errorMessage: 'Simulated temporary failure: provider unavailable.',
                isPermanentFailure: false,
                isSimulated: true,
            };
        }
        const digest = crypto
            .createHash('sha256')
            .update(`${input.idempotencyKey}|${Date.now()}`)
            .digest('hex')
            .slice(0, 16);
        return {
            success: true,
            provider: 'mock',
            providerMessageId: `mock_wamid.session.${digest}`,
            status: 'sent',
            isSimulated: true,
        };
    }
}
exports.MockWhatsAppProvider = MockWhatsAppProvider;
/**
 * Known Meta Cloud API error codes considered permanent (do not retry blindly).
 * Reference: Meta WhatsApp Cloud API error codes documentation.
 */
const META_PERMANENT_ERROR_CODES = new Set([
    '100', // Invalid parameter
    '190', // Invalid OAuth access token
    '131008', // Required parameter missing
    '131009', // Parameter value not valid
    '131021', // Recipient cannot be sender
    '131026', // Message undeliverable
    '131047', // Re-engagement message (>24h window)
    '131051', // Unsupported message type
    '132000', // Template param count mismatch
    '132001', // Template does not exist
    '132005', // Template hydrated text too long
    '132007', // Template format character policy violated
    '132012', // Template parameter format mismatch
    '132015', // Template paused
    '132016', // Template disabled
    '133010', // Account not registered
]);
/**
 * Official Meta WhatsApp Cloud API Provider.
 * Credentials are read exclusively from backend environment/secrets.
 */
class MetaWhatsAppCloudProvider {
    constructor(config) {
        this.type = 'meta';
        this.accessToken = (config?.accessToken || process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
        this.phoneNumberId = (config?.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
        this.wabaId = (config?.wabaId || process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
        this.graphVersion = (config?.graphVersion || process.env.WHATSAPP_GRAPH_VERSION || 'v21.0').trim();
    }
    isConfigured() {
        return Boolean(this.accessToken && this.phoneNumberId);
    }
    async checkStatus() {
        if (!this.isConfigured()) {
            return {
                status: 'not_configured',
                detail: 'Meta WhatsApp Cloud API credentials (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID) are not configured in Firebase Functions secrets.',
            };
        }
        try {
            const url = `https://graph.facebook.com/${this.graphVersion}/${encodeURIComponent(this.phoneNumberId)}?fields=id,verified_name,code_verification_status,quality_rating`;
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${this.accessToken}`,
                },
            });
            const json = await response.json().catch(() => ({}));
            if (!response.ok) {
                const code = String(json?.error?.code || response.status);
                const msg = String(json?.error?.message || 'Meta API returned an error.');
                if (code === '133010' || /restricted|disabled|suspended/i.test(msg)) {
                    return { status: 'restricted', detail: msg };
                }
                return { status: 'error', detail: msg };
            }
            if (json?.code_verification_status && json.code_verification_status !== 'VERIFIED') {
                return {
                    status: 'pending_verification',
                    detail: `Phone verification status: ${json.code_verification_status}`,
                };
            }
            return {
                status: 'connected',
                detail: `Connected${json?.verified_name ? ` as ${json.verified_name}` : ''}.`,
            };
        }
        catch (err) {
            return {
                status: 'error',
                detail: String(err?.message || 'Failed to reach Meta Graph API.'),
            };
        }
    }
    async postMessage(payload) {
        if (!this.isConfigured()) {
            return {
                success: false,
                provider: 'meta',
                status: 'failed',
                errorCode: 'META_NOT_CONFIGURED',
                errorMessage: 'Meta WhatsApp Cloud API credentials are not configured on the backend.',
                isPermanentFailure: true,
                isSimulated: false,
            };
        }
        const url = `https://graph.facebook.com/${this.graphVersion}/${encodeURIComponent(this.phoneNumberId)}/messages`;
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${this.accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(payload),
            });
            const json = await response.json().catch(() => ({}));
            if (!response.ok) {
                const code = String(json?.error?.code || response.status);
                const msg = String(json?.error?.message || `Meta API error (${response.status})`);
                const isPermanent = META_PERMANENT_ERROR_CODES.has(code) ||
                    (response.status >= 400 && response.status < 500 && response.status !== 429);
                return {
                    success: false,
                    provider: 'meta',
                    status: 'failed',
                    errorCode: code,
                    errorMessage: msg,
                    isPermanentFailure: isPermanent,
                    isSimulated: false,
                };
            }
            const wamid = json?.messages?.[0]?.id;
            if (!wamid) {
                return {
                    success: false,
                    provider: 'meta',
                    status: 'failed',
                    errorCode: 'META_EMPTY_MESSAGE_ID',
                    errorMessage: 'Meta API accepted request without returning a message ID.',
                    isPermanentFailure: false,
                    isSimulated: false,
                };
            }
            return {
                success: true,
                provider: 'meta',
                providerMessageId: String(wamid),
                status: 'sent',
                isSimulated: false,
            };
        }
        catch (err) {
            return {
                success: false,
                provider: 'meta',
                status: 'failed',
                errorCode: 'META_NETWORK_ERROR',
                errorMessage: String(err?.message || 'Network failure contacting Meta Graph API.'),
                isPermanentFailure: false,
                isSimulated: false,
            };
        }
    }
    async sendTemplateMessage(input) {
        const cleanPhone = input.toPhoneE164.replace(/\D/g, '');
        const components = [];
        if (input.bodyParameters.length > 0) {
            components.push({
                type: 'body',
                parameters: input.bodyParameters.map(val => ({ type: 'text', text: String(val || '') })),
            });
        }
        if (input.headerText) {
            components.push({
                type: 'header',
                parameters: [{ type: 'text', text: String(input.headerText) }],
            });
        }
        return this.postMessage({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: cleanPhone,
            type: 'template',
            template: {
                name: input.metaTemplateName,
                language: { code: input.language || 'en' },
                ...(components.length > 0 ? { components } : {}),
            },
        });
    }
    async sendSessionMessage(input) {
        const cleanPhone = input.toPhoneE164.replace(/\D/g, '');
        return this.postMessage({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: cleanPhone,
            type: 'text',
            text: {
                preview_url: false,
                body: input.text,
            },
        });
    }
    async syncTemplates() {
        if (!this.accessToken || !this.wabaId) {
            throw new Error('WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID must be configured to sync templates from Meta.');
        }
        const url = `https://graph.facebook.com/${this.graphVersion}/${encodeURIComponent(this.wabaId)}/message_templates?limit=100&fields=id,name,language,category,status,components`;
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${this.accessToken}`,
            },
        });
        const json = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(String(json?.error?.message || `Failed to sync templates (${response.status}).`));
        }
        const statusMap = {
            APPROVED: 'approved',
            PENDING: 'pending_review',
            REJECTED: 'rejected',
            PAUSED: 'paused',
            DISABLED: 'disabled',
        };
        const items = Array.isArray(json?.data) ? json.data : [];
        return items.map((tpl) => {
            const components = Array.isArray(tpl?.components) ? tpl.components : [];
            const bodyComp = components.find((c) => c.type === 'BODY');
            const headerComp = components.find((c) => c.type === 'HEADER' && c.format === 'TEXT');
            const footerComp = components.find((c) => c.type === 'FOOTER');
            const cat = String(tpl?.category || 'UTILITY').toUpperCase();
            return {
                metaTemplateId: String(tpl.id || ''),
                metaTemplateName: String(tpl.name || ''),
                language: String(tpl.language || 'en'),
                category: (cat === 'MARKETING' || cat === 'AUTHENTICATION' ? cat : 'UTILITY'),
                approvalStatus: statusMap[String(tpl.status || '').toUpperCase()] || 'pending_review',
                body: String(bodyComp?.text || ''),
                header: headerComp?.text ? String(headerComp.text) : undefined,
                footer: footerComp?.text ? String(footerComp.text) : undefined,
            };
        });
    }
}
exports.MetaWhatsAppCloudProvider = MetaWhatsAppCloudProvider;
function createWhatsAppProvider(providerType, options) {
    if (providerType === 'meta') {
        return new MetaWhatsAppCloudProvider(options?.metaConfig);
    }
    return new MockWhatsAppProvider({ failureRate: options?.mockFailureRate });
}
//# sourceMappingURL=whatsappProvider.js.map