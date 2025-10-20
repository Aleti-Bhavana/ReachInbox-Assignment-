import { GoogleGenAI } from '@google/genai';
import { QdrantService } from './QdrantService';
import { EmailDocument } from './ImapSyncService';

export class RAGService {
    private ai: GoogleGenAI;
    private qdrantService: QdrantService;
    private readonly model = 'gemini-2.5-flash';

    constructor(apiKey: string, qdrantService: QdrantService) {
        this.ai = new GoogleGenAI({apiKey});
        this.qdrantService = qdrantService;
    }

    /**
     * 6.2 The RAG Pipeline - Step-by-Step Flow (Generation).
     */
    public async suggestReply(incomingEmail: EmailDocument): Promise<string> {
        // Retrieval (R) Step
        const queryText = `${incomingEmail.subject}\n\n${incomingEmail.body}`;
        const contextChunks = await this.qdrantService.retrieveContext(queryText, 3);
        const context = contextChunks.join('\n---\n');
        
        // Prompt Assembly and Generation (G) Step
        const systemInstruction = 
            "You are a helpful and professional sales assistant. Your task is to draft a concise, professional, and relevant email reply. " +
            "You MUST ONLY use the information provided in the 'Context' section to formulate your answer. Do not invent facts. Be brief and direct.";
            
        const prompt = `
            Context:
            ${context}
            ---
            Original Incoming Email from ${incomingEmail.from}:
            Subject: ${incomingEmail.subject}
            Body: ${incomingEmail.body}
            ---
            Final Instruction: Based ONLY on the context provided and the original email, draft a professional and helpful reply. Start with a greeting.
        `;

        try {
            const response = await this.ai.models.generateContent({
                model: this.model,
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                config: {
                    systemInstruction: systemInstruction,
                    temperature: 0.3, 
                }
            });

             return response.text ?? "Failed to generate reply. The LLM API might be down or timed out.";
        } catch (error) {
            console.error('[RAG] Generation failed:', error);
            return "Failed to generate reply. The LLM API might be down or timed out.";
        }
    }
}

