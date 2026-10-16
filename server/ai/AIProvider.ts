import { AIRequest, AIResponse } from "./types";

export interface AIProvider {
    readonly name: string;
    initialize(): void;
    generateContent(reqId: string, req: AIRequest): Promise<AIResponse>;
    generateStream?(reqId: string, req: AIRequest): AsyncGenerator<string, void, unknown>;
}
