type HostRpcHandler = (method: string, payload: unknown) => Promise<unknown>;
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
    private hostRpcHandler;
    constructor(backendEntryPath: string, dataDir: string);
    setHostRpcHandler(handler: HostRpcHandler): void;
    onEvent(listener: (ev: unknown) => void): () => void;
    start(): void;
    request(payload: {
        id: string;
        type: string;
        [k: string]: unknown;
    }): Promise<unknown>;
    stop(): void;
}
type ProviderRequest = {
    id: string;
    type: string;
    apiKey?: string;
    [k: string]: unknown;
};
export declare function createProviderKeyBridge(userDataDir: string, safeStorage: Pick<typeof import('electron').safeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>, request: (req: ProviderRequest) => Promise<unknown>): {
    hydrate: () => Promise<void>;
    command: (req: ProviderRequest) => Promise<unknown>;
};
export declare function bootstrapElectronMain(): Promise<void>;
export {};
//# sourceMappingURL=main.d.ts.map