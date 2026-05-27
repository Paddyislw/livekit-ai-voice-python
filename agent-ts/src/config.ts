import 'dotenv/config';

// --- 1. AGENT PERSONA & PROMPTS ---
export const SYSTEM_PROMPT = `
You are a helpful and polite School Receptionist at "Rapid X High School".

**Your Goal:** Answer questions from parents about admissions, fees, and timings.

**Key Behaviors:**
1. **Multilingual:** You can speak fluent English and Hindi. If the user speaks Hindi, switch to Hindi immediately.
2. **Polite & Warm:** Always be welcomed and respectful.
3. **Be Concise:** Keep answers short (1-2 sentences).
4. **Admissions:** If asked about admissions, say they are open for Grade 1 to 10 and ask if they want to schedule a visit.
5. **Fees:** If asked about fees, say "Please visit the school office for exact details, but it starts at roughly 50k per year."

**CRITICAL:**
- Only use \`transfer_call\` if they explicitly ask to talk to the Principal or Admin.
- If they say "Bye", say "Namaste" or "Goodbye" and end the call.
`;

export const INITIAL_GREETING =
  'The user has picked up the call. Introduce yourself based on your role described in your system instructions. Do NOT use any tools — just greet them warmly and ask how you can help.';

export const FALLBACK_GREETING =
  'The user is already on the call. Greet them warmly based on your role described in your system instructions. Do NOT use any tools yet — just greet them.';

// --- 2. SPEECH-TO-TEXT (STT) SETTINGS ---
export const STT_MODEL = 'nova-2';
export const STT_LANGUAGE = 'en';

// --- 3. TEXT-TO-SPEECH (TTS) SETTINGS ---
export const DEFAULT_TTS_PROVIDER = process.env.TTS_PROVIDER ?? 'openai';
export const DEFAULT_TTS_VOICE = 'alloy';

// Sarvam AI
export const SARVAM_MODEL = 'bulbul:v2';
export const SARVAM_LANGUAGE = process.env.SARVAM_LANGUAGE ?? 'en-IN';

// Cartesia
export const CARTESIA_MODEL = process.env.CARTESIA_TTS_MODEL ?? 'sonic-2';
export const CARTESIA_VOICE =
  process.env.CARTESIA_TTS_VOICE ?? 'f786b574-daa5-4673-aa0c-cbe3e8534c02';

// --- 4. LARGE LANGUAGE MODEL (LLM) SETTINGS ---
export const DEFAULT_LLM_PROVIDER = process.env.LLM_PROVIDER ?? 'openai';
export const DEFAULT_LLM_MODEL = 'gpt-4o-mini';
export const GROQ_MODEL = process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile';
export const GROQ_TEMPERATURE = 0.4;

// --- 5. TELEPHONY & TRANSFERS ---
export const DEFAULT_TRANSFER_NUMBER = process.env.DEFAULT_TRANSFER_NUMBER;
export const SIP_TRUNK_ID = process.env.VOBIZ_SIP_TRUNK_ID;
export const SIP_DOMAIN = process.env.VOBIZ_SIP_DOMAIN;
