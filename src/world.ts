import type { DatabaseSync } from 'node:sqlite'

// A host-owned connection to one place in one partner's life.
export interface WorldPort {
  partner: string
  db: DatabaseSync
  direct(id: string, text: string): Promise<string>
  observe(id: string, text: string): Promise<string>
  // A significant change, not a letter. Reuse its ID across reconnects.
  notice(id: string, text: string): Promise<string>
}

export interface World {
  describe(): string | undefined
  start(port: WorldPort): void
  stop(): void
  // Even on a partial failure, posted counts only the confirmed prefix.
  post?(messages: string[], replyTo?: string): Promise<{
    posted: number; status: 'confirmed' | 'rejected' | 'unknown'; reason?: string
  }>
  act?(action: string, args?: unknown): Promise<unknown>
}
