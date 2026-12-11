export class ExtractionError extends Error { status?: number }
export function extractTokRouter(
 mail: {subject:string;sender:string;body:string},
 attachments: {filename:string;text:string;warning:string}[],
 options: {
  apiKey:string;model:string;
  parse:(file:{filename:string;text:string;warning:string})=>Promise<{text:string;warning:string}>;
  onUsage?:(usage:{model:string;input:number;output:number})=>unknown;
 }
):Promise<{is_application:boolean;email?:string|null}>;
