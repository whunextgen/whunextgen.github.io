export const EXTRACTION_RULES: string;
export const SYSTEM_PROMPT: string;
export function validateExtraction(value:unknown, source:string|string[], warnings?:string[]): {is_application:boolean;email?:string|null};
export class ExtractionError extends Error { status?: number }
export type MailAiProvider = 'deepseek' | 'tokrouter';
export const MAIL_AI_PROVIDERS: Readonly<Record<MailAiProvider,{label:string;url:string;defaultModel:string}>>;
export function isMailAiProvider(provider:unknown):provider is MailAiProvider;
export function extractMailAi(
 mail: {subject:string;sender:string;body:string},
 attachments: {filename:string;text:string;warning:string}[],
 options: {
  provider:MailAiProvider;apiKey:string;model:string;fetcher?:typeof fetch;
  parse:(file:{filename:string;text:string;warning:string})=>Promise<{text:string;warning:string}>;
  onUsage?:(usage:{model:string;input:number;output:number})=>unknown;
 }
):Promise<{is_application:boolean;email?:string|null}>;

export function isMailAiConfigurationError(error:unknown):boolean;
