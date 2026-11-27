/// <reference types="vite/client" />

interface Window {
  stockLabDesktop?: {
    platform: string;
    version: string;
    apiUrl: string;
    recordingSessionId: string;
    recordingCallbackUrl: string;
    replaySteps?: Array<{ action: string; target: string; value?: string; timestamp?: number }>;
    replaySessionId?: string;
    replayCallbackUrl?: string;
  };
}
