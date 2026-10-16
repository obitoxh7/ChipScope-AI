export type ProviderStatus = "READY" | "INVALID_CONFIGURATION" | "RATE_LIMITED" | "NETWORK_DOWN";

export interface ProviderHealth {
    status: ProviderStatus;
    lastError?: string;
    lastSuccess?: number;
    lastErrorTime?: number;
    nextRetrySeconds?: number;
    errors: number;
    apiKeyLoaded: boolean;
    baseUrl?: string;
}

export class ProviderHealthManager {
    private static instance: ProviderHealthManager;
    private healthMap = new Map<string, ProviderHealth>();

    private constructor() {}

    public static getInstance(): ProviderHealthManager {
        if (!ProviderHealthManager.instance) {
            ProviderHealthManager.instance = new ProviderHealthManager();
        }
        return ProviderHealthManager.instance;
    }

    public registerProvider(name: string, apiKeyLoaded: boolean, baseUrl?: string) {
        let status: ProviderStatus = "READY";
        if (!apiKeyLoaded) {
            status = "INVALID_CONFIGURATION";
        }
        this.healthMap.set(name, {
            status,
            errors: 0,
            apiKeyLoaded,
            baseUrl
        });
    }

    public getHealth(name: string): ProviderHealth | undefined {
        return this.healthMap.get(name);
    }

    public getAllHealth(): Record<string, ProviderHealth> {
        const result: Record<string, ProviderHealth> = {};
        for (const [k, v] of this.healthMap.entries()) {
            result[k] = { ...v };
        }
        return result;
    }

    public markSuccess(name: string) {
        const health = this.healthMap.get(name);
        if (health) {
            health.status = "READY";
            health.errors = 0;
            health.lastSuccess = Date.now();
            health.lastError = undefined;
            health.lastErrorTime = undefined;
            health.nextRetrySeconds = undefined;
        }
    }

    public markError(name: string, error: any) {
        const health = this.healthMap.get(name);
        if (!health) return;

        health.errors += 1;
        const msg = error?.message || String(error);
        health.lastError = 'AI provider request failed';
        health.lastErrorTime = Date.now();

        const isRateLimit = msg.includes("429") || msg.toLowerCase().includes("quota");
        const isAuth = msg.includes("401") || msg.includes("403");
        const isNetwork = msg.includes("fetch failed") || msg.includes("ENOTFOUND") || msg.includes("ECONNREFUSED") || msg.includes("timeout") || msg.includes("ECONNRESET");

        if (isAuth) {
            health.status = "INVALID_CONFIGURATION";
            health.nextRetrySeconds = undefined;
        } else if (isRateLimit) {
            health.status = "RATE_LIMITED";
            health.nextRetrySeconds = 60; // 60 seconds
        } else if (isNetwork) {
            health.status = "NETWORK_DOWN";
            health.nextRetrySeconds = Math.min(30 * Math.pow(2, health.errors - 1), 300); // Exponential backoff max 5 mins
        } else {
            health.status = "NETWORK_DOWN";
            health.nextRetrySeconds = 30;
        }
    }

    public isProviderHealthy(name: string): boolean {
        const health = this.healthMap.get(name);
        if (!health) return false;

        if (health.status === "READY") return true;
        if (health.status === "INVALID_CONFIGURATION") return false;

        if (health.nextRetrySeconds && health.lastErrorTime) {
            const timeSinceError = Date.now() - health.lastErrorTime;
            if (timeSinceError > health.nextRetrySeconds * 1000) {
                return true; // We can retry now
            }
        }
        return false;
    }
}
