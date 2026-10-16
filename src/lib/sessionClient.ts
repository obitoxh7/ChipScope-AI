export type SessionState = "DISCONNECTED" | "CONNECTING" | "CONNECTED" | "RUNNING";

export interface SessionInfo {
    id: string;
    toolType: string;
    status: SessionState;
    routedShell?: string;
    toolAvailable?: boolean;
    missingTool?: string;
}

type Listener = (session: SessionInfo | null, logChunk?: string) => void;

class LiveSessionClient {
    private currentSession: SessionInfo | null = null;
    private eventSource: EventSource | null = null;
    private listeners = new Set<Listener>();
    private accumulatedLogs = "";

    get session() { return this.currentSession; }
    get logs() { return this.accumulatedLogs; }

    subscribe(listener: Listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private notify(logChunk?: string) {
        this.listeners.forEach(l => l(this.currentSession, logChunk));
    }

    async connect(toolType: string) {
        if (this.currentSession && this.currentSession.status !== "DISCONNECTED") {
            return;
        }

        this.currentSession = { id: "", toolType, status: "CONNECTING" };
        this.notify();

        try {
            const res = await fetch("/api/sessions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ toolType })
            });
            const data = await res.json();
            if (data.error) {
                this.currentSession = { id: "", toolType, status: "DISCONNECTED", toolAvailable: data.toolAvailable, missingTool: data.missingTool };
                this.notify();
                return;
            }

            this.currentSession = { id: data.id, toolType, status: "CONNECTED", routedShell: data.routedShell, toolAvailable: true };
            this.accumulatedLogs = "";
            this.notify();

            this.eventSource = new EventSource(`/api/sessions/${data.id}/stream`);
            this.eventSource.onmessage = (e) => {
                const msg = JSON.parse(e.data);
                if (msg.type === "status") {
                    if (this.currentSession) {
                        this.currentSession.status = msg.status;
                        this.notify();
                    }
                } else if (msg.type === "log") {
                    this.accumulatedLogs += msg.data;
                    this.notify(msg.data);
                }
            };
        } catch (e) {
            this.currentSession = { id: "", toolType, status: "DISCONNECTED", toolAvailable: false };
            this.notify();
        }
    }

    async execute(script: string) {
        if (!this.currentSession || this.currentSession.status === "DISCONNECTED") {
            return { error: "No active session" };
        }
        
        try {
            const res = await fetch(`/api/sessions/${this.currentSession.id}/execute`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ script })
            });
            const data = await res.json();
            return data;
        } catch (e) {
            return { error: String(e) };
        }
    }

    async disconnect() {
        if (this.currentSession && this.currentSession.id) {
            await fetch(`/api/sessions/${this.currentSession.id}`, { method: "DELETE" });
        }
        if (this.eventSource) {
            this.eventSource.close();
            this.eventSource = null;
        }
        this.currentSession = null;
        this.accumulatedLogs = "";
        this.notify();
    }
}

export const liveSessionClient = new LiveSessionClient();
