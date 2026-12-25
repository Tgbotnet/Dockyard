export declare const SERVICE_NAME_RE: RegExp;
export declare function normalizeName(input: string): string;
export declare function internalHostname(serviceName: string): string;
export declare function defaultDomain(serviceName: string, envName: string, baseDomain?: string): string;
export declare function resolveVariables(input: {
  variables: Record<string, Record<string, string>>;
  shared: Record<string, string>;
  serviceName: string;
  specials?: Record<string, Record<string, string>>;
  lenient?: boolean;
}): Record<string, string>;
export declare function parseEnvFile(text: string): Record<string, string>;
export declare function serializeEnvFile(obj: Record<string, string>): string;
export declare function isValidHost(host: string): boolean;
