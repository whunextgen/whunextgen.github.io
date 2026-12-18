export const EXTRACTION_RULES: string;
export const SYSTEM_PROMPT: string;
export function validateExtraction(value:unknown, source:string|string[], warnings?:string[]): ValidatedExtraction;
export class ExtractionError extends Error { status?: number }
export type MailAiProvider = 'deepseek' | 'tokrouter';
export const MAIL_AI_PROVIDERS: Readonly<Record<MailAiProvider,{label:string;url:string;defaultModel:string}>>;
export function isMailAiProvider(provider:unknown):provider is MailAiProvider;
type MailAttachment = {id:string;filename:string;text:string;warning:string};
type ExtractionEvidence = {field:string;quote:string};
export type ValidatedExtraction = {is_application:false} | {
 is_application:true;
 name:string|null;
 email:string|null;
 kind:'ra'|'ri'|'master'|'intern'|'phd'|null;
 category:'master_recommendation'|'ra'|'phd'|'ri'|'international'|'other';
 profile:{
  school:string;
  education:{school:string;major:string;degree:string;current:boolean}[];
  summary:string;
  extraction_warnings:string[];
 };
 recommendation:'interview'|'decline'|'uncertain';
 reason:string;
 evidence:ExtractionEvidence[];
};
export type MailAiExtraction = ValidatedExtraction & {model:string;provider:MailAiProvider};
export function extractMailAi(
 mail: {subject:string;sender:string;body:string},
 attachments: MailAttachment[],
 options: {
  provider:MailAiProvider;apiKey:string;model:string;fetcher?:typeof fetch;
  parse:(file:MailAttachment)=>Promise<{text:string;warning:string}>;
  onUsage?:(usage:{model:string;input:number;output:number})=>unknown;
  onMaterials?:(materials:{id:string;filename:string;text:string;warning?:string}[])=>void;
 }
):Promise<MailAiExtraction>;

export function isMailAiConfigurationError(error:unknown):boolean;
