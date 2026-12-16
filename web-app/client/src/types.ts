export interface ChatMessage {
  id: string;
  authorName: string;
  department: string;
  text: string;
  isQuestion: boolean;
  isAnswered: boolean;
  createdAt: string;
}

export interface PublicConfig {
  whepUrl: string;
  hlsFallbackUrl: string;
  flvFallbackUrl: string;
  streamApp: string;
  streamName: string;
  rtmpPublishExample: string;
  /** Extra (opcional) devolvido pelo backend: proxy WHIP usado pela câmera do celular. */
  whipProxyUrl?: string;
}

export interface RecordingItem {
  name: string;
  relativePath: string;
  sizeBytes: number;
  modifiedAt: string;
}

export type Transport = 'webrtc' | 'hls' | 'waiting';

export interface Profile {
  name: string;
  department: string;
}
