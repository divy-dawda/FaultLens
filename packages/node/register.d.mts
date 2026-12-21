import type { NodeSDK } from '@opentelemetry/sdk-node'

/** Undefined when disabled or when the endpoint or project key is missing. */
export declare const sdk: NodeSDK | undefined
/** Flush buffered spans and stop the SDK. Safe to call more than once. */
export declare function shutdown(): Promise<void>
/** Mark the active span as failed and attach a source frame when source tracking is enabled. */
export declare function recordError(error: unknown): void
