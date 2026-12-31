/** The installed terminal module at a plugin's ./cli export, never a server command. */
export type EmaCliModule = {
  default(args: string[]): Promise<void>;
  formatWorldItem?(item: Record<string, unknown>): Record<string, unknown> | undefined;
  formatWorldResult?(targetPath: string, result: Record<string, unknown>): unknown;
};
