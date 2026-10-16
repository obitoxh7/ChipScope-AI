import { GoogleGenAI } from "@google/genai";
import { AIProvider } from "../AIProvider";
import { AIRequest, AIResponse } from "../types";

export class GeminiProvider implements AIProvider {
    readonly name = "Gemini";
    private aiClient: GoogleGenAI | null = null;
    private activeRequests = new Map<string, Promise<any>>();
    
    // We keep the models list here
    private readonly AI_MODELS = [
        "gemini-2.5-flash",
        "gemini-2.0-flash"
    ];

    initialize(): void {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            console.warn("[GeminiProvider] Initialization warning: GEMINI_API_KEY is not set.");
            this.aiClient = null;
            return;
        }
        this.aiClient = new GoogleGenAI({
            apiKey: apiKey,
            httpOptions: {
                timeout: 30000,
                headers: {
                    'User-Agent': 'aistudio-build',
                }
            }
        });
        console.log(`[AI] Initialized Provider: ${this.name}`);
    }

    private getClient(): GoogleGenAI {
        if (!this.aiClient) {
            this.initialize();
        }
        if (!process.env.GEMINI_API_KEY) {
            throw new Error("GEMINI_API_KEY environment variable is required.");
        }
        return this.aiClient!;
    }

    async generateContent(reqId: string, req: AIRequest): Promise<AIResponse> {
        const timestamp = new Date().toISOString();
        const endpoint = "generateContent";
        console.log(`[GEMINI] Request ${reqId} | ${timestamp} | endpoint: ${endpoint} | status: started`);
        
        if (this.activeRequests.has(reqId)) {
            console.log(`[GEMINI] Request ${reqId} | ${timestamp} | endpoint: ${endpoint} | status: skipped (duplicate)`);
            return this.activeRequests.get(reqId)!;
        }

        const work = async () => {
            let lastError: any = null;
            const ai = this.getClient();
            
            for (const modelName of this.AI_MODELS) {
                try {
                    const finalReq = { ...req, model: modelName };
                    const response = await ai.models.generateContent(finalReq as any);
                    
                    if (!response || !response.text) throw new Error("Empty response");
                    
                    console.log(`[GEMINI] Request ${reqId} completed successfully using ${modelName}`);
                    return {
                        text: response.text,
                        modelUsed: modelName
                    };
                } catch (e: any) {
                    console.error(`[GEMINI] Request ${reqId} failed`);
                    lastError = e;
                    
                    const msg = e.message?.toLowerCase() || "";
                    const isQuota = msg.includes("quota exceeded") || msg.includes("exhausted") || msg.includes("429");
                    const isNotFound = msg.includes("404") || msg.includes("not found") || msg.includes("invalid module");
                    const isTransient = msg.includes("503") || msg.includes("502") || msg.includes("500") || msg.includes("unavailable") || msg.includes("high demand") || msg.includes("timeout") || msg.includes("overloaded");
                    
                    if (modelName === this.AI_MODELS[this.AI_MODELS.length - 1]) {
                        throw e; // Hard fail if it's the last model
                    }
                    
                    if (isNotFound || isQuota || isTransient) {
                        console.log(`[GEMINI] Model ${modelName} failed, trying next model...`);
                        continue;
                    }
                    
                    throw e;
                }
            }
            console.error(`[GEMINI] Request ${reqId} ALL MODELS FAILED`);
            throw lastError || new Error("All AI models in fallback chain failed.");
        };

        const promise = work().finally(() => {
            this.activeRequests.delete(reqId);
        });
        
        this.activeRequests.set(reqId, promise);
        return promise;
    }

    async *generateStream(reqId: string, req: AIRequest): AsyncGenerator<string, void, unknown> {
        const timestamp = new Date().toISOString();
        console.log(`[GEMINI] Stream Request ${reqId} | ${timestamp} | status: started`);
        
        let lastError: any = null;
        const ai = this.getClient();

        for (const modelName of this.AI_MODELS) {
            try {
                const finalReq = { ...req, model: modelName };
                const responseStream = await ai.models.generateContentStream(finalReq as any);
                
                for await (const chunk of responseStream) {
                    if (chunk.text) {
                        yield chunk.text;
                    }
                }
                
                console.log(`[GEMINI] Stream Request ${reqId} completed successfully using ${modelName}`);
                return;
            } catch (e: any) {
                console.error(`[GEMINI] Stream Request ${reqId} failed`);
                lastError = e;
                
                const msg = e.message?.toLowerCase() || "";
                const isQuota = msg.includes("quota exceeded") || msg.includes("exhausted") || msg.includes("429");
                const isNotFound = msg.includes("404") || msg.includes("not found") || msg.includes("invalid module");
                const isTransient = msg.includes("503") || msg.includes("502") || msg.includes("500") || msg.includes("unavailable") || msg.includes("high demand") || msg.includes("timeout") || msg.includes("overloaded");
                
                if (modelName === this.AI_MODELS[this.AI_MODELS.length - 1]) {
                    throw e;
                }
                
                if (isNotFound || isQuota || isTransient) {
                    console.log(`[GEMINI] Stream Model ${modelName} failed, trying next model...`);
                    continue;
                }
                
                throw e;
            }
        }
        
        throw lastError || new Error("All AI models in fallback chain failed for stream.");
    }
}
