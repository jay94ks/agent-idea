export interface DesktopBridge {
    sendCommand: (req: {
        id: string;
        type: string;
        [k: string]: unknown;
    }) => Promise<unknown>;
}
//# sourceMappingURL=preload.d.ts.map