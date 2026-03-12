declare module 'smb2' {
  interface SMB2Options {
    share: string;
    domain?: string;
    username: string;
    password: string;
    port?: number;
    autoCloseTimeout?: number;
  }

  class SMB2 {
    constructor(options: SMB2Options);
    readdir(path: string, callback: (error: Error | null, files?: string[]) => void): void;
    readFile(path: string, callback: (error: Error | null, data?: Buffer) => void): void;
    readFile(path: string, options: { encoding: string }, callback: (error: Error | null, data?: string) => void): void;
    exists(path: string, callback: (error: Error | null, exists?: boolean) => void): void;
    close(): void;
  }

  export = SMB2;
}
