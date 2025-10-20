import Imap from 'node-imap';
import { ImapMessageAttributes } from 'node-imap';
import { ElasticsearchService } from './ElasticsearchService';
import { AICategorizationService } from './AICategorizationService';
import { WebhookService } from './WebhookService';
import * as dotenv from 'dotenv';
dotenv.config();

interface FetchedAttributes extends Imap.ImapMessageAttributes {
    envelope: any;
    struct: any;
}

// 1.2 Data Structure Mapping
export interface EmailDocument {
    id: string;
    accountId: string;
    folder: string;
    subject: string;
    body: string;
    from: string;
    to: string[];
    date: Date;
    aiCategory:
        | 'Interested'
        | 'Meeting Booked'
        | 'Not Interested'
        | 'Spam'
        | 'Out of Office'
        | 'Uncategorized';
    indexedAt: Date;
}

export interface ImapAccountConfig {
    host: string;
    port: number;
    user: string;
    password: string;
    tls: boolean;
    accountId: string;
}

export class ImapSyncService {
    private imap: Imap;
    private config: ImapAccountConfig;
    private esService: ElasticsearchService;
    private aiService: AICategorizationService;
    private webhookService: WebhookService;
    private isIdling: boolean = false;
    private watchdogTimer: NodeJS.Timeout | null = null;
    private readonly WATCHDOG_INTERVAL = 29 * 60 * 1000;
    private currentBoxName: string = '';

    constructor(
        config: ImapAccountConfig,
        esService: ElasticsearchService,
        aiService: AICategorizationService,
        webhookService: WebhookService
    ) {
        this.config = config;
        this.esService = esService;
        this.aiService = aiService;
        this.webhookService = webhookService;

        this.imap = new Imap({
            user: config.user,
            password: config.password,
            host: config.host,
            port: config.port,
            tls: config.tls,
            connTimeout: 30000,
            keepalive: true,
        });

        this.setupImapEventHandlers();
    }

    private setupImapEventHandlers(): void {
        this.imap.once('ready', () => {
            console.log(`[${this.config.accountId}] Connection Ready. Starting initial sync...`);
            this.initialSyncAndListen();
        });

        this.imap.once('error', (err) => {
            console.error(`[${this.config.accountId}] IMAP Error:`, err);
            if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
            setTimeout(() => this.connect(), 5000);
        });

        this.imap.once('end', () => {
            console.log(`[${this.config.accountId}] IMAP Connection Ended.`);
            if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
        });
    }

    public connect(): void {
        this.imap.connect();
    }

    private async initialSyncAndListen(): Promise<void> {
        await this.openBox('INBOX');
        await this.fetchHistory(30);
        this.startIdling();
    }

    private openBox(boxName: string): Promise<void> {
        return new Promise((resolve, reject) => {
            this.imap.openBox(boxName, false, (err, box) => {
                if (err) return reject(err);
                this.currentBoxName = boxName;
                console.log(`[${this.config.accountId}] Opened box: ${boxName}`);
                resolve();
            });
        });
    }

    private async fetchHistory(days: number): Promise<void> {
        const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        const searchCriteria = ['SINCE', date.toDateString()];

        console.log(`[${this.config.accountId}] Fetching history SINCE ${date.toDateString()}...`);

        const uids = await new Promise<number[]>((resolve, reject) => {
            this.imap.search(searchCriteria, (err, uids) => {
                if (err) return reject(err);
                resolve(uids);
            });
        });

        if (uids.length === 0) {
            console.log(`[${this.config.accountId}] No new history found.`);
            return;
        }

        console.log(`[${this.config.accountId}] Found ${uids.length} emails. Processing...`);
        await this.fetchEmailMetadata(uids);
    }

    private extractPlainText(struct: any): any {
        if (!struct) return null;

        if (Array.isArray(struct)) {
            for (const part of struct) {
                const result = this.extractPlainText(part);
                if (result) return result;
            }
        } else if (struct && struct.type && struct.subtype) {
            if (struct.type.toLowerCase() === 'text' && struct.subtype.toLowerCase() === 'plain') {
                return struct;
            } else if (struct.parts) {
                const result = this.extractPlainText(struct.parts);
                if (result) return result;
            }
        }
        return null;
    }

    private fetchFullEmailBody(uid: number, partID: string): Promise<string> {
        return new Promise((resolve, reject) => {
            const f = this.imap.fetch([uid], { bodies: [partID, 'UID'], struct: false, envelope: false });
            let buffer = '';

            f.on('message', (msg) => {
                msg.on('body', (stream) => {
                    stream.on('data', (chunk) => (buffer += chunk.toString('utf8')));
                    stream.once('end', () => resolve(buffer));
                });
            });

            f.once('error', reject);
            f.once('end', () => {
                if (!buffer) reject(new Error(`No body for UID ${uid}`));
            });
        });
    }

    // ✅ Main orchestration function
    private async processAndIndexEmail(doc: EmailDocument): Promise<void> {
        try {
            // Phase 2: Index email
            await this.esService.indexEmail(doc);

            // Phase 3: AI categorization
            const category = await this.aiService.categorizeEmail(doc);

            if (category && category !== doc.aiCategory) {
                doc.aiCategory = category;
                await this.esService.updateEmailCategory(doc.id, category);
            }

            // Phase 4: Webhook automation
            await this.webhookService.triggerAutomation(doc);
        } catch (e) {
            console.error(`[FLOW] E2E Processing failed for ${doc.id}:`, (e as Error).message);
        }
    }

    // ✅ Fetches metadata, full body, then runs full AI + ES flow
    private fetchEmailMetadata(uids: number[]): Promise<void> {
        return new Promise((resolve, reject) => {
            const f = this.imap.fetch(uids, {
                bodies: ['HEADER.FIELDS (FROM TO SUBJECT DATE)'],
                struct: true,
                envelope: true,
            });

            f.on('message', (msg) => {
                let doc: Partial<EmailDocument> = {};
                let uid: number;
                let plainTextPart: any = null;

                msg.once('attributes', (attrs: ImapMessageAttributes) => {
                    uid = attrs.uid;
                    const envelope = (attrs as any).envelope;

                    doc = {
                        id: attrs.uid.toString(),
                        accountId: this.config.accountId,
                        folder: this.currentBoxName,
                        subject: envelope.subject || '(No Subject)',
                        from: envelope.from
                            ? envelope.from[0].mailbox + '@' + envelope.from[0].host
                            : 'unknown@unknown',
                        to: envelope.to
                            ? envelope.to.map((t: any) => t.mailbox + '@' + t.host)
                            : [],
                        date: envelope.date,
                        aiCategory: 'Uncategorized',
                        indexedAt: new Date(),
                        body: '',
                    };

                    plainTextPart = this.extractPlainText(attrs.struct);
                });

                msg.once('end', async () => {
                    if (uid) {
                        try {
                            if (plainTextPart) {
                                const partID = plainTextPart.partID;
                                const fullBody = await this.fetchFullEmailBody(uid, partID);
                                doc.body = fullBody.trim();
                            } else {
                                doc.body = '(No plain text body found)';
                            }

                            await this.processAndIndexEmail(doc as EmailDocument);
                        } catch (e) {
                            console.error(`[${this.config.accountId}] Failed processing UID ${uid}:`, e);
                        }
                    }
                });
            });

            f.once('error', reject);
            f.once('end', resolve);
        });
    }

    private startIdling(): void {
        this.isIdling = true;

        (this.imap as any).idle((err: any) => {
            if (err) {
                console.error(`[${this.config.accountId}] IDLE command failed:`, err);
                this.isIdling = false;
                this.startWatchdog();
            }
        });

        this.imap.on('mail', (numNew: number) => {
            console.log(`[${this.config.accountId}] New mail detected (${numNew}).`);
            (this.imap as any).endIdle(() => {
                this.isIdling = false;
                this.processNewMail();
            });
        });

        this.imap.on('idle', () => {
            console.log(`[${this.config.accountId}] Now IDLING...`);
            this.startWatchdog();
        });
    }

    private async processNewMail(): Promise<void> {
        this.stopWatchdog();

        const uids = await new Promise<number[]>((resolve, reject) => {
            this.imap.search(['UNSEEN', 'NEW'], (err, uids) => {
                if (err) return reject(err);
                resolve(uids);
            });
        });

        if (uids.length > 0) {
            console.log(`[${this.config.accountId}] Found ${uids.length} new UNSEEN emails.`);
            await this.fetchEmailMetadata(uids);
        }

        this.startIdling();
    }

    private startWatchdog(): void {
        if (this.watchdogTimer) clearTimeout(this.watchdogTimer);

        this.watchdogTimer = setTimeout(() => {
            console.log(`[${this.config.accountId}] Watchdog triggered. Checking connection...`);
            if (this.isIdling) {
                (this.imap as any).endIdle(() => {
                    this.isIdling = false;
                    this.startIdling();
                });
            } else {
                this.connect();
            }
        }, this.WATCHDOG_INTERVAL);
    }

    private stopWatchdog(): void {
        if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
    }
}
