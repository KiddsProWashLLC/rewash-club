export type Address = { line1: string; city: string; state: string; zip: string };
export type Suggestion = { id: string; main: string; secondary: string };
export function addressFromComponents(components: unknown): Address;
export function suggestionsFrom(response: unknown): Suggestion[];
export function googleProblem(response: unknown): { message: string; setup: string };
