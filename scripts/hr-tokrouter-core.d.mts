export class ExtractionError extends Error { status?: number }
export type MailAiProvider = 'deepseek' | 'tokrouter';
export type MailAiExtraction = { is_application: false } | {
 is_application: true;
 name: string | null;
 email: string | null;
 kind: 'ra' | 'ri' | 'master' | 'intern' | 'phd' | null;
 category: 'master_recommendation' | 'ra' | 'phd' | 'ri' | 'international' | 'other';
 profile: {
  school: string;
  education: {school:string;major:string;degree:string;current:boolean}[];
  summary: string;
  extraction_warnings: string[];
 };
 recommendation: 'interview' | 'decline' | 'uncertain';
 reason: string;
 evidence: {field:string;quote:string}[];
};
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
):Promise<MailAiExtraction & {model:string;provider:MailAiProvider}>;
