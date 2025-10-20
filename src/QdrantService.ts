import { QdrantClient} from '@qdrant/qdrant-js';
import { GoogleGenerativeAI } from '@google/generative-ai';
import * as dotenv from 'dotenv';
dotenv.config();

const COLLECTION_NAME = 'product_context';

// Define minimal type for search results
type ScoredPoint = {
    id: string | number;
    version?: number;
    score?: number;
    payload?: Record<string, unknown> | null; // Use Record<string, unknown> for payload
    vector?: unknown; // <-- The easiest way to fix the vector error is to use 'unknown'
    shard_key?: string | number | null;
    order_value?: number | null;
};

export class QdrantService {
    private client: QdrantClient;
    private ai: GoogleGenerativeAI;
    private readonly embeddingModel = 'embedding-001';
    private readonly VECTOR_SIZE = 768;

    constructor(apiKey: string) {
        if (!apiKey) throw new Error("❌ Missing Google GenAI API Key!");
        this.client = new QdrantClient({ host: 'localhost', port: 6333 });
        this.ai = new GoogleGenerativeAI(apiKey);
    }

    public async initialize(): Promise<void> {
        console.log(`[QDRANT] 🔌 Connecting to Qdrant...`);

        try {
            const collections = await this.client.getCollections();
            const exists = collections.collections.some((c: any) => c.name === COLLECTION_NAME);

            if (!exists) {
                await this.client.createCollection(COLLECTION_NAME, {
                    vectors: { size: this.VECTOR_SIZE, distance: 'Cosine' },
                });
                console.log(`[QDRANT] ✅ Collection '${COLLECTION_NAME}' created.`);
            } else {
                console.log(`[QDRANT] ℹ️ Collection '${COLLECTION_NAME}' already exists.`);
            }

            const productData = [
                "Our flagship product 'Onebox Pro' offers real-time IMAP sync, AI categorization, and RAG-powered reply generation. Pricing starts at $49/month per user.",
                "The default meeting link for demos is https://calendly.com/reachinbox-demo. Offer this to interested users.",
                "ReachInbox integrates with Gmail, Outlook, and any IMAP provider with a unified AI assistant."
            ];

            const vectors = await this.generateEmbeddings(productData);

            const points = productData.map((text, i) => ({
                id: i + 1,
                vector: vectors[i],
                payload: { text }
            }));

            await this.client.upsert(COLLECTION_NAME, { wait: true, points });
            console.log(`[QDRANT] 💾 Stored ${points.length} product context points.`);
        } catch (error) {
            console.error(`[QDRANT] ❗ Initialization failed:`, error);
        }
    }

    public async generateEmbeddings(texts: string[]): Promise<number[][]> {
        const model = this.ai.getGenerativeModel({ model: this.embeddingModel });
        const embeddings: number[][] = [];

        for (const text of texts) {
            const result = await model.embedContent(text);
            if (result.embedding?.values) {
                embeddings.push(result.embedding.values);
            } else {
                console.warn(`[QDRANT] ⚠️ No embedding returned for text: ${text}`);
            }
        }
        return embeddings;
    }

    public async retrieveContext(queryText: string, topK: number = 3): Promise<string[]> {
        const queryVectorArray = await this.generateEmbeddings([queryText]);
        if (queryVectorArray.length === 0) return [];

        // Note: use snake_case 'with_payload'
        const searchResult: ScoredPoint[] = await this.client.search(COLLECTION_NAME, {
            vector: queryVectorArray[0],
            limit: topK,
            with_payload: true,
        });

        return searchResult
        .map(hit => hit.payload?.text)
        .filter((text): text is string => Boolean(text));
    }
}
