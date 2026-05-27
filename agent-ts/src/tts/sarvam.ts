import { tts, AudioByteStream } from '@livekit/agents';
import { AudioFrame } from '@livekit/rtc-node';
import WebSocket from 'ws';

export interface SarvamTTSOptions {
  model?: string;
  speaker?: string;
  targetLanguageCode?: string;
  apiKey?: string;
  sampleRate?: number;
  pace?: number;
  /** Use 'wav' for raw PCM decoding (default). 'mp3' requires external decoder. */
  outputAudioCodec?: string;
}

type InternalOpts = Required<
  Pick<
    SarvamTTSOptions,
    'model' | 'speaker' | 'targetLanguageCode' | 'sampleRate' | 'pace' | 'outputAudioCodec'
  >
> & { apiKey: string };

const SARVAM_WS_URL = 'wss://api.sarvam.ai/text-to-speech/ws';
const SARVAM_REST_URL = 'https://api.sarvam.ai/text-to-speech';

/** Strip markdown, emoji, and special chars that Sarvam rejects */
function sanitizeText(text: string): string {
  return text
    // Remove leaked function call syntax: <function=name>{...}</function>
    .replace(/<function=[^>]*>\{[^}]*\}<\/function>/g, '')
    // Remove any remaining XML-like tags
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    // Remove markdown bold/italic
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    // Remove markdown links [text](url)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove markdown headers
    .replace(/^#{1,6}\s*/gm, '')
    // Remove code blocks
    .replace(/`{1,3}[^`]*`{1,3}/g, '')
    // Remove emoji (unicode ranges)
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu, '')
    // Remove bullet points and list markers
    .replace(/^[\s]*[-•*]\s*/gm, '')
    // Collapse multiple spaces/newlines
    .replace(/\s+/g, ' ')
    .trim();
}

export class SarvamTTS extends tts.TTS {
  readonly label = 'sarvam.tts';
  private opts: InternalOpts;
  private warmWs: WebSocket | null = null;
  private warmWsReady: boolean = false;

  constructor(options: SarvamTTSOptions = {}) {
    const sampleRate = options.sampleRate ?? 22050;
    // streaming: true lets the voice pipeline use stream() for real-time streaming
    super(sampleRate, 1, { streaming: true });
    const apiKey = options.apiKey ?? process.env.SARVAM_API_KEY;
    if (!apiKey) {
      throw new Error('SARVAM_API_KEY is required');
    }
    this.opts = {
      model: options.model ?? 'bulbul:v2',
      speaker: options.speaker ?? 'anushka',
      targetLanguageCode: options.targetLanguageCode ?? 'en-IN',
      sampleRate,
      pace: options.pace ?? 1.0,
      outputAudioCodec: options.outputAudioCodec ?? 'wav',
      apiKey,
    };

    // Pre-warm a WebSocket connection so first TTS is fast
    this.prewarmConnection();
  }

  /** Open a WebSocket in advance so first stream() call is instant */
  prewarmConnection(): void {
    const wsUrl = `${SARVAM_WS_URL}?model=${this.opts.model}&send_completion_event=true`;
    const ws = new WebSocket(wsUrl, {
      headers: { 'api-subscription-key': this.opts.apiKey },
    });

    ws.on('open', () => {
      this.warmWs = ws;
      this.warmWsReady = true;
      console.log('[SarvamTTS] Pre-warmed WS connection ready');
    });

    ws.on('error', () => {
      this.warmWs = null;
      this.warmWsReady = false;
    });

    ws.on('close', () => {
      this.warmWs = null;
      this.warmWsReady = false;
    });

    // Close if unused after 30s to avoid idle timeout
    setTimeout(() => {
      if (this.warmWs && this.warmWsReady) {
        // Still unused — keep it but send a keepalive
        try { this.warmWs.send(JSON.stringify({ type: 'ping' })); } catch { /* ignore */ }
      }
    }, 25000);
  }

  /** Take the pre-warmed WS if available, otherwise return null */
  takeWarmWs(): WebSocket | null {
    if (this.warmWs && this.warmWsReady && this.warmWs.readyState === WebSocket.OPEN) {
      const ws = this.warmWs;
      this.warmWs = null;
      this.warmWsReady = false;
      return ws;
    }
    return null;
  }

  get model(): string {
    return this.opts.model;
  }

  get provider(): string {
    return 'Sarvam';
  }

  synthesize(text: string): tts.ChunkedStream {
    return new SarvamChunkedStream(text, this, this.opts);
  }

  stream(): tts.SynthesizeStream {
    return new SarvamWebSocketStream(this, this.opts);
  }
}

// ── Chunked (REST) — used as fallback if streaming: false ──────────────────

class SarvamChunkedStream extends tts.ChunkedStream {
  readonly label = 'sarvam.tts.chunked';
  private opts: InternalOpts;
  private _text: string;

  constructor(text: string, ttsSrc: SarvamTTS, opts: InternalOpts) {
    super(text, ttsSrc);
    this._text = text;
    this.opts = opts;
  }

  async run(): Promise<void> {
    const requestId = crypto.randomUUID().slice(0, 12);
    const segmentId = crypto.randomUUID().slice(0, 12);

    const cleanText = sanitizeText(this._text);
    console.log(`[SarvamTTS] REST synthesizing: "${cleanText.slice(0, 80)}..."`);

    if (!cleanText) {
      this.queue.put({ requestId, segmentId, frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0), final: true });
      return;
    }

    try {
      const response = await fetch(SARVAM_REST_URL, {
        method: 'POST',
        headers: {
          'api-subscription-key': this.opts.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: [cleanText],
          target_language_code: this.opts.targetLanguageCode,
          speaker: this.opts.speaker,
          pace: this.opts.pace,
          model: this.opts.model,
          speech_sample_rate: this.opts.sampleRate,
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        console.error(`[SarvamTTS] REST error (${response.status}): ${errText}`);
        this.queue.put({
          requestId,
          segmentId,
          frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
          final: true,
        });
        return;
      }

      const data = await response.json();

      if (data.audios && data.audios[0]) {
        const audioBytes = Buffer.from(data.audios[0], 'base64');
        const pcmData = audioBytes.length > 44 ? audioBytes.subarray(44) : audioBytes;
        const audioByteStream = new AudioByteStream(this.opts.sampleRate, 1);

        for (const frame of audioByteStream.write(pcmData)) {
          this.queue.put({ requestId, segmentId, frame, final: false });
        }
        for (const frame of audioByteStream.flush()) {
          this.queue.put({ requestId, segmentId, frame, final: false });
        }
      }

      this.queue.put({
        requestId,
        segmentId,
        frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
        final: true,
      });
    } catch (err: any) {
      console.error(`[SarvamTTS] REST error: ${err.message}`);
      this.queue.put({
        requestId,
        segmentId,
        frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
        final: true,
      });
    }
  }
}

// ── WebSocket Streaming — real-time synthesis ──────────────────────────────
//
// Protocol (matches Python livekit-plugins-sarvam):
//   1. Connect to wss://api.sarvam.ai/text-to-speech/ws?model=...
//   2. Send config:  {"type": "config", "data": { speaker, pace, ... }}
//   3. Send text:    {"type": "text", "data": {"text": "sentence"}}
//   4. Send flush:   {"type": "flush"}
//   5. Receive:      {"type": "audio", "data": {"audio": "<base64>"}}
//   6. Receive:      {"type": "event", "data": {"event_type": "final"}}
//

class SarvamWebSocketStream extends tts.SynthesizeStream {
  readonly label = 'sarvam.tts.stream';
  private opts: InternalOpts;
  private ttsSrc: SarvamTTS;

  constructor(ttsSrc: SarvamTTS, opts: InternalOpts) {
    super(ttsSrc);
    this.opts = opts;
    this.ttsSrc = ttsSrc;
  }

  async run(): Promise<void> {
    const requestId = crypto.randomUUID().slice(0, 12);
    const segmentId = crypto.randomUUID().slice(0, 12);
    const wsUrl = `${SARVAM_WS_URL}?model=${this.opts.model}&send_completion_event=true`;

    // Try pre-warmed connection first, then open new one
    const warmWs = this.ttsSrc.takeWarmWs();
    const ws = warmWs ?? await this.connectWs(wsUrl);
    if (warmWs) {
      console.log('[SarvamTTS] Using pre-warmed WS connection');
    }

    if (!ws) {
      // Connection failed — fall back to collecting text + REST
      await this.fallbackCollectAndRest(requestId, segmentId);
      return;
    }

    // Send config right away so server is ready
    this.sendConfig(ws);

    // Set up audio receiver
    const audioByteStream = new AudioByteStream(this.opts.sampleRate, 1);
    let audioReceived = false;
    let finalReceived = false;
    let allText = '';

    const audioPromise = new Promise<void>((resolve) => {
      ws.on('message', (rawData: WebSocket.Data) => {
        try {
          const msg = JSON.parse(rawData.toString());

          if (msg.type === 'audio') {
            const audioB64 = msg.data?.audio;
            if (!audioB64) return;
            const audioBytes = Buffer.from(audioB64, 'base64');
            if (audioBytes.length === 0) return;

            audioReceived = true;

            // Handle WAV header
            let pcmData: Buffer;
            if (this.opts.outputAudioCodec === 'wav' &&
                audioBytes.length > 44 &&
                audioBytes.toString('ascii', 0, 4) === 'RIFF') {
              pcmData = audioBytes.subarray(44);
            } else {
              pcmData = audioBytes;
            }

            for (const frame of audioByteStream.write(pcmData)) {
              this.queue.put({ requestId, segmentId, frame, final: false });
            }
          } else if (msg.type === 'event' && msg.data?.event_type === 'final') {
            finalReceived = true;
            console.log(`[SarvamTTS] WS complete (audio: ${audioReceived})`);

            for (const frame of audioByteStream.flush()) {
              this.queue.put({ requestId, segmentId, frame, final: false });
            }
            this.queue.put({
              requestId,
              segmentId,
              frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
              final: true,
            });
            resolve();
          } else if (msg.type === 'error') {
            console.error(`[SarvamTTS] WS error: ${msg.data?.message ?? JSON.stringify(msg)}`);
            resolve(); // will trigger fallback below
          }
        } catch (e: any) {
          console.warn(`[SarvamTTS] WS parse error: ${e.message}`);
        }
      });

      ws.on('close', () => {
        if (!finalReceived) resolve();
      });

      ws.on('error', (err) => {
        console.error(`[SarvamTTS] WS error: ${err.message}`);
        resolve();
      });
    });

    // Stream text from LLM → WebSocket in real time, sending after each sentence
    let buffer = '';
    let sentencesSent = 0;

    for await (const value of this.input) {
      if (typeof value !== 'string') continue;
      allText += value;
      buffer += value;

      // Check if buffer contains a complete sentence
      const sentenceEnd = buffer.search(/[.!?।]\s*$/);
      if (sentenceEnd !== -1) {
        const sentence = sanitizeText(buffer);
        if (sentence && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'text', data: { text: sentence } }));
          sentencesSent++;
        }
        buffer = '';
      }
    }

    // Send any remaining text
    const remaining = sanitizeText(buffer);
    if (remaining && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'text', data: { text: remaining } }));
      sentencesSent++;
    }

    if (!allText.trim()) {
      ws.close();
      this.queue.put({
        requestId,
        segmentId,
        frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
        final: true,
      });
      return;
    }

    // Send flush to trigger synthesis of any remaining text
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'flush' }));
      console.log(`[SarvamTTS] WS sent ${sentencesSent} chunk(s) + flush: "${allText.slice(0, 60)}..."`);
    }

    // Wait for audio to complete (with timeout)
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 8000));
    await Promise.race([audioPromise, timeout]);

    // Cleanup
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }

    // If no audio received, fall back to REST
    if (!audioReceived && allText.trim()) {
      console.warn('[SarvamTTS] No audio from WS, falling back to REST');
      await this.restSynthesize(allText, requestId, segmentId);
    }

    // Pre-warm next connection so subsequent responses are fast
    this.ttsSrc.prewarmConnection();
  }

  /** Connect to WebSocket with timeout */
  private connectWs(url: string): Promise<WebSocket | null> {
    return new Promise((resolve) => {
      const ws = new WebSocket(url, {
        headers: { 'api-subscription-key': this.opts.apiKey },
      });

      const timeout = setTimeout(() => {
        console.warn('[SarvamTTS] WS connect timeout');
        ws.close();
        resolve(null);
      }, 5000);

      ws.on('open', () => {
        clearTimeout(timeout);
        resolve(ws);
      });

      ws.on('error', (err) => {
        clearTimeout(timeout);
        console.error(`[SarvamTTS] WS connect failed: ${err.message}`);
        resolve(null);
      });
    });
  }

  /** Send config message to WS */
  private sendConfig(ws: WebSocket): void {
    const configMsg: Record<string, any> = {
      type: 'config',
      data: {
        target_language_code: this.opts.targetLanguageCode,
        speaker: this.opts.speaker,
        pace: this.opts.pace,
        model: this.opts.model,
        speech_sample_rate: this.opts.sampleRate,
        output_audio_codec: this.opts.outputAudioCodec,
      },
    };

    if (this.opts.model === 'bulbul:v2') {
      configMsg.data.pitch = 0.0;
      configMsg.data.loudness = 1.0;
      configMsg.data.enable_preprocessing = false;
    }

    ws.send(JSON.stringify(configMsg));
  }

  /** Fallback: collect all text from input then use REST */
  private async fallbackCollectAndRest(requestId: string, segmentId: string): Promise<void> {
    let fullText = '';
    for await (const value of this.input) {
      if (typeof value === 'string') fullText += value;
    }
    if (!fullText.trim()) {
      this.queue.put({
        requestId,
        segmentId,
        frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
        final: true,
      });
      return;
    }
    await this.restSynthesize(fullText, requestId, segmentId);
  }

  /** REST synthesis fallback */
  private async restSynthesize(text: string, requestId: string, segmentId: string): Promise<void> {
    const cleanText = sanitizeText(text);
    console.log('[SarvamTTS] REST fallback...');

    if (!cleanText) {
      this.queue.put({ requestId, segmentId, frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0), final: true });
      return;
    }

    try {
      const response = await fetch(SARVAM_REST_URL, {
        method: 'POST',
        headers: {
          'api-subscription-key': this.opts.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: [cleanText],
          target_language_code: this.opts.targetLanguageCode,
          speaker: this.opts.speaker,
          pace: this.opts.pace,
          model: this.opts.model,
          speech_sample_rate: this.opts.sampleRate,
        }),
      });

      if (!response.ok) {
        throw new Error(`REST error (${response.status}): ${await response.text()}`);
      }

      const data = await response.json();

      if (data.audios && data.audios[0]) {
        const audioBytes = Buffer.from(data.audios[0], 'base64');
        const pcmData = audioBytes.length > 44 ? audioBytes.subarray(44) : audioBytes;
        const audioByteStream = new AudioByteStream(this.opts.sampleRate, 1);

        for (const frame of audioByteStream.write(pcmData)) {
          this.queue.put({ requestId, segmentId, frame, final: false });
        }
        for (const frame of audioByteStream.flush()) {
          this.queue.put({ requestId, segmentId, frame, final: false });
        }
      }
    } catch (err: any) {
      console.error(`[SarvamTTS] REST fallback failed: ${err.message}`);
    }

    this.queue.put({
      requestId,
      segmentId,
      frame: new AudioFrame(new Int16Array(0), this.opts.sampleRate, 1, 0),
      final: true,
    });
  }
}

