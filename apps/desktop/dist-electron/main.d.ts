/**
 * Supervises apps/backend as an independent Node.js LTS child process over private inherited IPC.
 * Electron main never loads SQLite or model API keys into renderer.
 */
export declare class BackendSupervisor {
    private readonly backendEntryPath;
    private readonly dataDir;
    private child;
    private pending;
    private eventListeners;
    constructor(backendEntryPath: string, dataDir: string);
    onEvent(listener: (ev: unknown) => void): () => void;
    start(): void;
    request(payload: {
        id: string;
        type: string;
        [k: string]: unknown;
    }): Promise<unknown>;
    stop(): void;
}
export declare function bootstrapElectronMain(): Promise<void>;
//# sourceMappingURL=main.d.ts.map