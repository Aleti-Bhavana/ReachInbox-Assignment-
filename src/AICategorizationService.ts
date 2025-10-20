import { GoogleGenAI, Type } from '@google/genai';
import { EmailDocument } from './ImapSyncService';
import * as dotenv from 'dotenv';
dotenv.config();

type AICategory = 'Interested' | 'Meeting Booked' | 'Not Interested' | 'Spam' | 'Out of Office';

export class AICategorizationService {
    private ai: GoogleGenAI;
    private readonly model = 'gemini-2.5-flash';

    // 3.1 Conceptual System Instruction and Schema
    private readonly systemInstruction = "You are an expert email classifier. Your task is to analyze the provided email text and categorize it into one of the following labels. Do not include any explanation or extra text outside the JSON object.";

    private readonly responseSchema = {
        type: Type.OBJECT,
        properties: {
            category: {
                type: Type.STRING,
                enum: ["Interested", "Meeting Booked", "Not Interested", "Spam", "Out of Office"] as AICategory[]
            }
        },
        required: ["category"]
    };

    constructor() {
        if (!process.env.GEMINI_API_KEY) {
            console.error("GEMINI_API_KEY is not set.");
            throw new Error("API Key not found.");
        }
        this.ai = new GoogleGenAI({apiKey: process.env.GEMINI_API_KEY});
    }

    /**
     * Categorizes an email using the Gemini API with structured output.
     * @param email The email document containing subject and body.
     * @returns The determined AI category.
     */
    public async categorizeEmail(email: EmailDocument): Promise<AICategory | 'Uncategorized'> {
        const prompt = `Subject: ${email.subject}\n\nBody: ${email.body.substring(0, 4000)}`; // Truncate long bodies

        try {
            const response = await this.ai.models.generateContent({
                model: this.model,
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                config: {
                    systemInstruction: this.systemInstruction,
                    responseMimeType: "application/json",
                    responseSchema: this.responseSchema,
                    temperature: 0.1, // Keep categorization deterministic
                }
            });

            // The response.text should be a JSON string like '{"category": "Interested"}'
            const jsonText = (response.text || '').trim();
            if (!jsonText) {
                console.warn(`[AI] Empty response for email ${email.id}`);
                return 'Uncategorized';
            }
            const result = JSON.parse(jsonText);
            
            if (this.responseSchema.properties.category.enum.includes(result.category)) {
                 return result.category as AICategory;
            } else {
                console.warn(`[AI] Invalid category received: ${result.category}`);
                return 'Uncategorized';
            }

        } catch (error) {
            console.error(`[AI] Error categorizing email ${email.id}:`, (error as Error).message);
            // 3.1 Error Handling: Return 'Uncategorized' on failure
            return 'Uncategorized';
        }
    }
}