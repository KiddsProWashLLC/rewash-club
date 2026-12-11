export declare const DEFAULT_TIME_ZONE: string;
export declare const TIME_ZONES: [string, string][];
export declare const companyTimeZone: () => string;
export declare function setCompanyTimeZone(value?: string | null): void;
export declare function zoneLabel(date?: Date): string;
export declare const companyToday: (date?: Date) => string;
