export interface AIResponse {
    text: string;
    modelUsed: string;
    providerUnavailable?: boolean;
    reason?: string;
    nextRetrySeconds?: number;
    providerHealth?: any;
    cachedAnalysis?: any;
}

export interface AIRequest {
    contents: any[];
    config?: {
        systemInstruction?: any;
        responseMimeType?: string;
        temperature?: number;
        [key: string]: any;
    };
    [key: string]: any;
}
