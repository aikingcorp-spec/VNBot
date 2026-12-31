// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
/** What the service says about one event a browser produced. */
interface DeviceRecognitionEvent {
  /** The service's name for the physical device; absent when it recognized none. */
  deviceId?: string;
  /** From 0 to 1: how sure the service is that no other device shares this name. */
  confidence?: number;
  occurredAt: Date;
  /** The page that produced the event. */
  pageUrl?: string;
  /** The service saw this browser payload before. */
  replayed: boolean;
}

/** The service refused a read, for example a wrong key or a used-up quota. */
export class DeviceRecognitionError extends Error {
  constructor(readonly status: number) {
    super(`Device recognition service returned HTTP ${status}`);
    this.name = "DeviceRecognitionError";
  }
}

/**
 * Recognizes a physical device from a one-time event the customer's browser produced. The browser
 * only ever hands over the event's id; everything about the device is read server to server.
 */
export interface DeviceRecognizer {
  /**
   * An ES module for the browser. Its default export prepares collection and resolves to a
   * function that produces a new event and resolves to its id.
   */
  readonly browserModule: string;
  /** Rejects when the event cannot be read. */
  read(eventId: string, signal: AbortSignal): Promise<DeviceRecognitionEvent>;
}
