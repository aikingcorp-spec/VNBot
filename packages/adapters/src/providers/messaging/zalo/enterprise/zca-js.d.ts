// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// zca-js 2.4.0 re-exports a directory that NodeNext cannot resolve.
declare module "zca-js" {
  export interface Credentials {
    imei: string;
    cookie: unknown[];
    userAgent: string;
  }
  type LoginEvent =
    | { type: 0; data: { image: string }; actions: { abort(): void } }
    | { type: 1 | 2 | 3; actions: { abort(): void } }
    | { type: 4; data: Credentials };
  export interface Message {
    threadId: string;
    isSelf: boolean;
    type: 0 | 1;
    data: unknown;
  }
  interface Upload {
    msg: string;
    attachments: {
      data: Buffer;
      filename: `${string}.${string}`;
      metadata: { totalSize: number; width?: number; height?: number };
    };
  }
  export interface API {
    getOwnId(): string;
    getAllFriends(): Promise<{ userId: string }[]>;
    getGroupInfo(groupId: string): Promise<{ gridInfoMap: Record<string, { name: string }> }>;
    listener: {
      on(name: "message", callback: (event: Message) => void): void;
      on(name: "old_messages", callback: (events: Message[]) => void): void;
      on(name: "cipher_key" | "closed" | "error", callback: () => void): void;
      /** Zalo's newest messages of every chat of one kind, answered with "old_messages". */
      requestOldMessages(type: 0 | 1): void;
      start(): void;
      stop(): void;
    };
    sendMessage(
      content: string | Upload,
      threadId: string,
      type: 0 | 1,
    ): Promise<{
      message: { msgId: number } | null;
      attachment: { msgId: number }[];
    }>;
  }
  export class Zalo {
    constructor(options: {
      selfListen: boolean;
      checkUpdate: boolean;
      logging: boolean;
      polyfill?: typeof fetch;
    });
    login(credentials: Credentials): Promise<API>;
    loginQR(options: Record<string, never>, callback: (event: LoginEvent) => void): Promise<API>;
  }
}
