import type { NodeSDK } from '@opentelemetry/sdk-node'

/** Undefined when disabled or when the endpoint or project key is missing. */
export declare const sdk: NodeSDK | undefined
/** Flush buffered spans and stop the SDK. Safe to call more than once. */
export declare function shutdown(): Promise<void>
