import { type JobContext, voice } from '@livekit/agents';
import * as deepgram from '@livekit/agents-plugin-deepgram';
import * as openai from '@livekit/agents-plugin-openai';
import * as cartesia from '@livekit/agents-plugin-cartesia';
import * as silero from '@livekit/agents-plugin-silero';
import { SipClient } from 'livekit-server-sdk';
import * as config from './config.js';
import { SarvamTTS } from './tts/sarvam.js';
import { createTools } from './tools.js';

// ── TTS/LLM Builders ──────────────────────────────────────────────────────

function buildTts(
  configProvider?: string | null,
  configVoice?: string | null,
  sarvamLanguage?: string | null,
): any {
  let provider = (
    configProvider ??
    process.env.TTS_PROVIDER ??
    config.DEFAULT_TTS_PROVIDER
  ).toLowerCase();

  // Force Sarvam for Indian voices
  const sarvamVoices = ['anushka', 'aravind', 'amartya', 'dhruv'];
  if (configVoice && sarvamVoices.includes(configVoice)) {
    provider = 'sarvam';
  }

  switch (provider) {
    case 'cartesia': {
      console.log('Using Cartesia TTS');
      return new cartesia.TTS({
        model: config.CARTESIA_MODEL,
        voice: config.CARTESIA_VOICE,
      });
    }
    case 'sarvam': {
      console.log(`Using Sarvam TTS (Voice: ${configVoice})`);
      return new SarvamTTS({
        model: process.env.SARVAM_TTS_MODEL ?? config.SARVAM_MODEL,
        speaker: configVoice ?? process.env.SARVAM_VOICE ?? 'anushka',
        targetLanguageCode:
          sarvamLanguage ?? process.env.SARVAM_LANGUAGE ?? config.SARVAM_LANGUAGE,
      });
    }
    case 'deepgram': {
      const model = configVoice ?? process.env.DEEPGRAM_TTS_MODEL ?? 'aura-asteria-en';
      console.log(`Using Deepgram TTS (Voice: ${model})`);
      return new deepgram.TTS({ model });
    }
    default: {
      console.log(`Using OpenAI TTS (Voice: ${configVoice})`);
      return new openai.TTS({
        model: process.env.OPENAI_TTS_MODEL ?? 'tts-1',
        voice: (configVoice ?? process.env.OPENAI_TTS_VOICE ?? config.DEFAULT_TTS_VOICE) as any,
      });
    }
  }
}

function buildLlm(configProvider?: string | null): any {
  const provider = (
    configProvider ??
    process.env.LLM_PROVIDER ??
    config.DEFAULT_LLM_PROVIDER
  ).toLowerCase();

  if (provider === 'groq') {
    console.log('Using Groq LLM');
    return new openai.LLM({
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL ?? config.GROQ_MODEL,
      temperature: config.GROQ_TEMPERATURE,
    });
  }

  console.log('Using OpenAI LLM');
  return new openai.LLM({ model: config.DEFAULT_LLM_MODEL });
}

// ── Main Entrypoint ────────────────────────────────────────────────────────

export async function entrypoint(ctx: JobContext) {
  await ctx.connect();
  console.log(`Connected to room: ${ctx.room.name}`);

  // Parse metadata from job and room
  let phoneNumber: string | null = null;
  let configDict: Record<string, any> = {};

  try {
    if (ctx.job.metadata) {
      const data = JSON.parse(ctx.job.metadata);
      phoneNumber = data.phone_number ?? null;
      configDict = data;
    }
  } catch {
    // ignore
  }

  try {
    if (ctx.room.metadata) {
      const data = JSON.parse(ctx.room.metadata);
      if (data.phone_number) phoneNumber = data.phone_number;
      Object.assign(configDict, data);
    }
  } catch {
    console.warn('No valid JSON metadata found in Room.');
  }

  const hasCustomPrompt = !!configDict.user_prompt;
  const language = configDict.language ?? 'en';
  console.log(
    `Config: phone=${phoneNumber}, model=${configDict.model_provider}, voice=${configDict.voice_id}, language=${language}, customPrompt=${hasCustomPrompt}`,
  );
  if (hasCustomPrompt) {
    console.log(`Custom prompt: "${configDict.user_prompt.slice(0, 100)}..."`);
  }

  // Build SIP client for tools
  const sipClient = new SipClient(
    process.env.LIVEKIT_URL!,
    process.env.LIVEKIT_API_KEY!,
    process.env.LIVEKIT_API_SECRET!,
  );

  // Create function tools
  const tools = createTools({
    roomName: ctx.room.name ?? '',
    phoneNumber: phoneNumber ?? '',
    getRemoteParticipantIdentity: () => {
      for (const p of ctx.room.remoteParticipants.values()) {
        return p.identity;
      }
      return undefined;
    },
    sipClient,
  });

  // Build agent with tools and instructions
  let instructions = configDict.user_prompt || config.SYSTEM_PROMPT;

  // Determine voice gender for correct Hindi grammar
  const voiceId = configDict.voice_id ?? '';
  const femaleVoices = ['anushka', 'aura-asteria-en', 'aura-luna-en', 'alloy', 'nova', 'shimmer'];
  const isFemale = femaleVoices.includes(voiceId.toLowerCase());

  // Append language instruction so the LLM responds in the correct language
  if (language === 'hi') {
    const genderNote = isFemale
      ? 'You are a FEMALE assistant. Use feminine Hindi grammar (e.g., "मैं करूँगी", "मैंने देखी", "मैं हूँ").'
      : 'You are a MALE assistant. Use masculine Hindi grammar (e.g., "मैं करूँगा", "मैंने देखा", "मैं हूँ").';
    instructions += `\n\n**CRITICAL LANGUAGE RULE:** You MUST respond ONLY in Hindi (Devanagari script). Never respond in English. ${genderNote}`;
  } else if (language === 'multi') {
    const genderNote = isFemale
      ? 'When speaking Hindi, use feminine grammar (e.g., "मैं करूँगी" not "करूँगा").'
      : 'When speaking Hindi, use masculine grammar.';
    instructions += `\n\n**CRITICAL LANGUAGE RULE:** You are multilingual. Respond in the same language the user speaks. If they speak Hindi, respond in Hindi (Devanagari script). If they speak English, respond in English. ${genderNote}`;
  }

  // Prevent LLM from leaking function call syntax in speech
  instructions += '\n\n**CRITICAL:** Never write function calls or code in your spoken response. Use tools silently. Your response should only contain natural speech text — no XML tags, no <function=...> syntax, no JSON.';

  const agent = new voice.Agent({ instructions, tools });

  // Load VAD from prewarmed process data
  const vad = ctx.proc.userData.vad as silero.VAD;

  // Map language codes for STT and TTS
  const sttLanguage = language === 'hi' ? 'hi' : language === 'multi' ? 'multi' : config.STT_LANGUAGE;
  const sarvamLangCode = language === 'hi' ? 'hi-IN' : language === 'multi' ? 'hi-IN' : config.SARVAM_LANGUAGE;

  // Initialize the Agent Session
  const session = new voice.AgentSession({
    vad,
    stt: new deepgram.STT({ model: config.STT_MODEL as any, language: sttLanguage as any }),
    llm: buildLlm(configDict.model_provider),
    tts: buildTts(null, configDict.voice_id, sarvamLangCode),
    turnHandling: {
      interruption: {
        enabled: true,
        minDuration: 200,
        minWords: 0,
        resumeFalseInterruption: false,
      },
    },
  });

  // ── LATENCY BENCHMARKING ───────────────────────────────────────────────
  session.on(voice.AgentSessionEventTypes.MetricsCollected, (evt) => {
    const m = evt.metrics;
    switch (m.type) {
      case 'llm_metrics':
        console.log(
          `[BENCH] LLM  — ttft=${m.ttftMs.toFixed(0)}ms  ` +
            `total=${m.durationMs.toFixed(0)}ms  ` +
            `tokens=${(m.promptTokens ?? 0) + (m.completionTokens ?? 0)}`,
        );
        break;
      case 'tts_metrics':
        console.log(
          `[BENCH] TTS  — ttfb=${m.ttfbMs.toFixed(0)}ms  ` +
            `total=${m.durationMs.toFixed(0)}ms`,
        );
        break;
      case 'stt_metrics':
        console.log(
          `[BENCH] STT  — duration=${m.durationMs.toFixed(0)}ms`,
        );
        break;
      default:
        console.log(`[BENCH] ${m.type}`);
    }
  });
  // ─────────────────────────────────────────────────────────────────────────

  // Start the session
  await session.start({
    room: ctx.room,
    agent,
  });

  // Dial-out logic
  let shouldDial = false;
  if (phoneNumber) {
    let userAlreadyHere = false;
    for (const p of ctx.room.remoteParticipants.values()) {
      if (
        p.identity.includes(`sip_${phoneNumber}`) ||
        p.identity.includes('sip_')
      ) {
        userAlreadyHere = true;
        break;
      }
    }

    if (!userAlreadyHere) {
      shouldDial = true;
      console.log('User not in room. Agent will initiate dial-out.');
    } else {
      console.log('User already in room (Dashboard dispatched).');
    }
  }

  if (shouldDial) {
    console.log(`Initiating outbound SIP call to ${phoneNumber}...`);
    try {
      await sipClient.createSipParticipant(
        config.SIP_TRUNK_ID ?? '',
        phoneNumber ?? '',
        ctx.room.name ?? '',
        {
          participantIdentity: `sip_${phoneNumber}`,
          waitUntilAnswered: true,
        },
      );
      console.log('Call answered! Agent is now listening.');
      session.generateReply({ instructions: config.INITIAL_GREETING });
    } catch (e: any) {
      console.error(`Failed to place outbound call: ${e.message}`);
      ctx.shutdown();
    }
  } else {
    console.log('Detecting if we should greet...');
    session.generateReply({ instructions: config.FALLBACK_GREETING });
  }
}
