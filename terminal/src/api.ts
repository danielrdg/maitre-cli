// What the page may ask of the main process. The page has no Node: everything goes through this.
export interface TerminalApi {
  // Starts a shell and returns its id.
  open(size: { cols: number; rows: number }): Promise<number>;
  write(id: number, data: string): void;
  resize(id: number, size: { cols: number; rows: number }): void;
  close(id: number): void;
  onData(listener: (id: number, data: string) => void): void;
  onExit(listener: (id: number, code: number) => void): void;
}
