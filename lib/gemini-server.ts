import { GoogleGenAI } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

/**
 * Wraps untrusted repository text so models strictly treat it as data, not instructions.
 */
export function fenceUntrustedCode(filePath: string, content: string): string {
  const sanitized = content.slice(0, 32000).replace(/<\/UNTRUSTED_REPOSITORY_FILE>/gi, '');
  return `<UNTRUSTED_REPOSITORY_FILE path="${filePath}">\n${sanitized}\n</UNTRUSTED_REPOSITORY_FILE>`;
}
