import 'dotenv/config';
import express, { Request, Response } from 'express';
import { ImapSyncService, ImapAccountConfig } from './ImapSyncService';
import { ElasticsearchService } from './ElasticsearchService';
import { AICategorizationService } from './AICategorizationService';
import { WebhookService } from './WebhookService';
import { GoogleGenAI } from '@google/genai';
import { QdrantService } from './QdrantService';
import { RAGService } from './RAGService';


const app = express();
app.use(express.json()); // Needed to parse JSON POST bodies

const PORT = process.env.PORT || 3000;

// --------------------
// Utility: IMAP Config
// --------------------
function getImapConfig(accountId: string): ImapAccountConfig {
    return {
        host: process.env.IMAP_HOST || 'imap.example.com',
        port: parseInt(process.env.IMAP_PORT || '993', 10),
        user: process.env[`IMAP_USER_${accountId}`] || 'user@example.com',
        password: process.env[`IMAP_PASSWORD_${accountId}`] || 'password',
        tls: true,
        accountId: accountId
    };
}

// --------------------
// Initialize Core AI + RAG
// --------------------
const apiKey = process.env.GEMINI_API_KEY || '';
if (!apiKey) {
    console.error("❌ GEMINI_API_KEY not found in .env");
    process.exit(1);
}

const aiInstance = new GoogleGenAI({apiKey});
const qdrantService = new QdrantService(apiKey);
const ragService = new RAGService(apiKey, qdrantService);

// --------------------
// Main Startup Function
// --------------------
async function startSyncServices() {
    console.log("🚀 Starting ReachInbox AI Onebox Backend...");

    // Shared backend services
    const esService = new ElasticsearchService();
    const aiService = new AICategorizationService();
    const webhookService = new WebhookService();

    // Prepare IMAP accounts (must support at least two)
    const accountConfigs = [
        getImapConfig('USER_A'),
        getImapConfig('USER_B'),
    ];

    for (const config of accountConfigs) {
        if (config.user !== 'user@example.com') {
            console.log(`🔄 Connecting IMAP account: ${config.accountId} (${config.user})`);
            const syncService = new ImapSyncService(config, esService, aiService, webhookService);
            syncService.connect();
        } else {
            console.warn(`⚠️ Skipping account ${config.accountId}: credentials not set in .env`);
        }
    }

    // --------------------
    // Phase 6.2: Suggested Reply API
    // --------------------
    app.post('/api/emails/:id/suggest-reply', async (req: Request, res: Response) => {
        const emailId = req.params.id;
        const incomingEmail = req.body.email;

        if (!incomingEmail || !incomingEmail.body) {
            return res.status(400).json({ message: "Invalid email data provided." });
        }

        try {
            console.log(`🤖 Generating AI reply for email ID: ${emailId}`);
            const suggestedReply = await ragService.suggestReply(incomingEmail);
            res.json({ suggestedReply });
        } catch (error) {
            console.error(`❌ RAG endpoint failed for ${emailId}:`, error);
            res.status(500).json({ message: 'Failed to generate suggested reply.' });
        }
    });

    // --------------------
    // Health Check Endpoint
    // --------------------
    app.get('/health', (req, res) => {
        res.status(200).json({
            status: 'OK',
            message: 'IMAP sync services and AI endpoints are running...'
        });
    });

    // Start server
    app.listen(PORT, () => {
        console.log(`✅ HTTP Server running on http://localhost:${PORT}`);
    });
}

startSyncServices();
