import type { Lang, ParseResult } from '@/db/types';

export interface SttAlternative {
  transcript: string;
  confidence: number;
}

export interface SttResult {
  transcript: string;
  confidence: number;
  alternatives: SttAlternative[];
  lang: Lang;
  detectedLanguage?: string;
}

export interface SttOptions {
  lang: Lang;
  keepListening?: boolean;
  silenceTimeoutMs?: number;
  maxDurationMs?: number;
  onInterim?: (transcript: string) => void;
  onAudioLevel?: (level: number) => void;
}

export interface SttProvider {
  readonly name: string;
  isSupported(): boolean;
  start(options: SttOptions): Promise<SttResult>;
  stop(): void;
  abort(): void;
  transcribeFile?(file: Blob, lang: Lang): Promise<SttResult>;
}

export interface TtsOptions {
  lang: Lang;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
}

export interface TtsProvider {
  readonly name: string;
  isSupported(): boolean;
  unlock?(): void;
  speak(text: string, options: TtsOptions): Promise<void>;
  stop(): void;
}

export interface ParseContext {
  customers: string[];
  items: string[];
  suppliers: string[];
}

export interface LlmParseRequest {
  transcript: string;
  lang_hint: Lang;
  today: string;
  context: ParseContext;
}

export interface LlmProvider {
  readonly name: string;
  isConfigured(): boolean;
  parse(request: LlmParseRequest): Promise<ParseResult>;
}
