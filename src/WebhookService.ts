import fetch from 'node-fetch';
import { EmailDocument } from './ImapSyncService';
import * as dotenv from 'dotenv';
dotenv.config();

export class WebhookService {
    private slackUrl: string;
    private webhookUrl: string;

    constructor() {
        this.slackUrl = process.env.SLACK_WEBHOOK_URL || '';
        this.webhookUrl = process.env.WEBHOOK_SITE_URL || '';
    }

    /**
     * 4.1 Integration Logic: Triggers webhooks if the category is 'Interested'.
     */
    public async triggerAutomation(emailData: EmailDocument): Promise<void> {
        if (emailData.aiCategory !== 'Interested') {
            return; // Only trigger for 'Interested'
        }

        console.log(`[WEBHOOK] Email ${emailData.id} is 'Interested'. Triggering webhooks...`);

        // Use Promise.allSettled to ensure one failure doesn't stop the other
        await Promise.allSettled([
            this.sendSlackNotification(emailData),
            this.sendGenericWebhook(emailData)
        ]);
        
        console.log(`[WEBHOOK] Automation triggered for ${emailData.id}.`);
    }

    /**
     * 4.1 Slack Notification
     */
    private async sendSlackNotification(email: EmailDocument): Promise<void> {
        if (!this.slackUrl) {
            console.warn("[WEBHOOK] Slack URL not set. Skipping notification.");
            return;
        }

        const payload = {
            text: `:zap: NEW LEAD (Interested) from ${email.from}!`,
            attachments: [{
                color: "#36a64f",
                fields: [
                    { title: "Subject", value: email.subject, short: false },
                    { title: "Account", value: email.accountId, short: true },
                    { title: "Sender", value: email.from, short: true }
                ]
            }]
        };

        await this.postToUrl(this.slackUrl, payload, 'Slack');
    }

    /**
     * 4.1 Generic Webhook Trigger
     */
    private async sendGenericWebhook(email: EmailDocument): Promise<void> {
        if (!this.webhookUrl) {
            console.warn("[WEBHOOK] Generic Webhook URL not set. Skipping trigger.");
            return;
        }
        
        const payload = { 
            event: 'InterestedLead', 
            email: {
                id: email.id,
                subject: email.subject,
                from: email.from,
                body_preview: email.body.substring(0, 150) + '...',
                category: email.aiCategory
            }
        };

        await this.postToUrl(this.webhookUrl, payload, 'Generic Webhook');
    }

    // Helper function for POST requests with basic error handling
    private async postToUrl(url: string, body: any, name: string): Promise<void> {
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                
            });

            if (!response.ok) {
                console.error(`[WEBHOOK] ${name} failed with status: ${response.status}`);
            }
        } catch (error) {
            console.error(`[WEBHOOK] Error sending to ${name}:`, (error as Error).message);
        }
    }
}