declare module 'react-native-smb' {
  export interface SmbResult {
    success: boolean;
    error?: string;
    list?: {
      name: string;
      isDirectory: boolean;
      isFile: boolean;
      lastModified: number;
      size: number;
    }[];
    progress?: number;
    base64?: string;
  }

  export default class SMBClient {
    constructor(
      ip: string,
      port: number,
      sharedFolder: string,
      workGroup: string,
      username: string,
      password: string,
      callback: (data: SmbResult) => void
    );
    connect(callback: (data: SmbResult) => void): void;
    connectionStatus(callback: (data: SmbResult) => void): void;
    list(path: string, callback: (data: SmbResult) => void): void;
    download(
      fromPath: string,
      toLocalPath: string,
      fileName: string,
      callback: (data: SmbResult) => void
    ): void;
    disconnect(callback?: (data: SmbResult) => void): void;
  }
}
