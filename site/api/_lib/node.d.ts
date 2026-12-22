declare const process: {
  env: Record<string, string | undefined>;
  cwd(): string;
};

declare const Buffer: {
  from(input: string, encoding?: string): Uint8Array & {
    toString(encoding?: string): string;
  };
  concat(list: Uint8Array[]): {
    toString(encoding?: string): string;
  };
};

declare module "node:crypto" {
  export function randomUUID(): string;
  export function randomBytes(size: number): { toString(encoding?: string): string };
  export function createHash(algorithm: string): {
    update(data: string): { digest(encoding?: string): unknown };
  };
  export function createHmac(algorithm: string, key: string): {
    update(data: string): { digest(encoding?: string): string };
  };
  export function timingSafeEqual(a: unknown, b: unknown): boolean;
}

declare module "node:fs" {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: string): string;
  export function writeFileSync(path: string, data: string, encoding?: string): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}

declare module "node:path" {
  export function join(...paths: string[]): string;
  export function dirname(path: string): string;
}
