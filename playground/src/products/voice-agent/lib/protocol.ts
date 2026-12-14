export type ToolChoice = 'auto' | 'none' | 'required'
export type VoiceAgentOptions = {
    language: string // a LANGUAGES code, or 'auto'
    voice: string
    instructions: string
    phrases: string
    functionCalling: boolean
    responseTokenLimit: number | 'inf'
    toolChoice: ToolChoice
    decisionsEnabled: boolean
    decisions: string // JSON for think.decisions
}

// Voices per language, default first. Verified live except 'marta' (renamed from 'sofia' for launch). 'auto' takes no voice:
// each reply is spoken by the default voice of the language it is written in.
export const LANGUAGES: Record<string, { label: string; voices: string[] }> = {
    en: { label: 'English', voices: ['jenna', 'alex', 'ariel', 'ava', 'brooke', 'hazel', 'mark', 'reid', 'scott', 'tony'] },
    ar: { label: 'Arabic', voices: ['layla', 'omar'] },
    zh: { label: 'Chinese (Mandarin)', voices: ['mei', 'antie', 'chen'] },
    fr: { label: 'French', voices: ['camille', 'luc'] },
    de: { label: 'German', voices: ['helena', 'felix'] },
    it: { label: 'Italian', voices: ['marta', 'marco'] },
    ja: { label: 'Japanese', voices: ['aiko', 'yui', 'ren', 'hiroshi'] },
    ko: { label: 'Korean', voices: ['hana', 'joon'] },
    pt: { label: 'Portuguese', voices: ['ines', 'tiago'] },
    es: { label: 'Spanish', voices: ['lucia', 'diego'] },
}

// The reply language belongs in think.instructions; keep one such sentence in sync with the language picker.
export const languageLine = (language: string) => language === 'auto' ? 'Reply in the language the caller is speaking.' : `Always answer in ${LANGUAGES[language].label}.`
export function withLanguageLine(instructions: string, from: string, to: string) {
    const base = instructions.replace(languageLine(from), '').trim() // ponytail: exact match; if the user rewrote the sentence, we append rather than guess
    return `${base} ${languageLine(to)}`.trim()
}

export const SAMPLE_RATE = 16000
export const TOOLS = [{
    type: 'function',
    name: 'get_current_time',
    description: 'Get the current date and time for an IANA time zone, such as America/Los_Angeles.',
    parameters: { type: 'object', properties: { time_zone: { type: 'string', description: 'IANA time zone name' } }, required: ['time_zone'] },
}]

export const SAMPLE_DECISIONS = {
    delegation: {
        name: 'triage',
        description: "Classify the customer's request by the team best suited to help.",
        questions: [
            { type: 'choice', name: 'team', instructions: 'Which team should handle the request?', choices: [{ value: 'billing' }, { value: 'technical' }, { value: 'account' }, { value: 'other' }] },
            { type: 'choice', name: 'needs_human', instructions: 'Choose yes if the customer asks for a person or the request needs one. Otherwise no.', choices: [{ value: 'yes' }, { value: 'no' }] },
        ],
    },
    triggers: [
        {
            id: 'sentiment',
            event_type: 'conversation.item.input_audio_transcription.completed',
            questions: [
                { type: 'predicate', name: 'frustrated', instructions: 'Is the customer frustrated?' },
                { type: 'score', name: 'urgency', instructions: "How urgent is the customer's problem?", levels: [{ label: 'Can wait' }, { label: 'Soon' }, { label: 'Right now' }] },
            ],
        },
        {
            id: 'resolved',
            event_type: 'response.output_audio_transcript.done',
            questions: [{ type: 'choice', name: 'resolved', instructions: "Did the agent resolve the customer's issue?", choices: [{ value: 'yes' }, { value: 'no' }] }],
        },
    ],
}

export function parseDecisions(json: string): Record<string, unknown> {
    let value: unknown
    try { value = JSON.parse(json) } catch (err) { throw new Error(`Decisions config is not valid JSON: ${err instanceof Error ? err.message : err}`) }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Decisions config must be a JSON object.')
    return value as Record<string, unknown>
}

export type DecisionAnswer = { type: string; name: string; choice?: string; probability?: number; score?: number }
export function formatAnswer(a: DecisionAnswer) {
    const pct = (p?: number) => `${Math.round((p ?? 0) * 100)}%`
    if (a.type === 'choice') return `${a.name}: ${a.choice}${a.probability === undefined ? '' : ` (${pct(a.probability)})`}`
    if (a.type === 'predicate') return `${a.name}: ${pct(a.probability)}`
    if (a.type === 'score') return `${a.name}: ${a.score?.toFixed(2)}`
    return `${a.name}: refused`
}

const CLASSIFICATION_GUIDANCE = 'Use the classification to suggest what the customer can do next. Never claim you forwarded, transferred, or escalated the request, opened a case, contacted a team, or arranged for anyone to follow up.'

// Give the agent the classification as context for its next reply.
export function delegationNote(name: string, answers: DecisionAnswer[] | null) {
    if (!answers) return `The ${name} decision could not be made. Tell the customer and offer another way to help.`
    return `The ${name} classification returned ${answers.map(formatAnswer).join('; ')}. The only action taken was classification. ${CLASSIFICATION_GUIDANCE}`
}

export function sessionUpdate(options: VoiceAgentOptions) {
    const auto = options.language === 'auto' // auto refuses both a voice and vocabulary phrases
    const phrases = auto ? [] : options.phrases.split(',').map(p => p.trim()).filter(Boolean)
    const decisions = options.decisionsEnabled ? parseDecisions(options.decisions) : undefined
    const delegation = decisions?.delegation as { name?: string } | undefined
    // Zoom also blocks Decisions delegation when tool_choice is 'none'.
    const toolChoice = options.functionCalling ? options.toolChoice : delegation ? 'auto' : 'none'
    const instructions = delegation?.name === SAMPLE_DECISIONS.delegation.name
        ? `${options.instructions} When the customer describes a problem, delegate to triage to classify the request. Triage only classifies the request. ${CLASSIFICATION_GUIDANCE}`.trim()
        : options.instructions
    return {
        type: 'session.update',
        session: {
            type: 'realtime',
            listen: {
                format: { type: 'pcm16', rate: SAMPLE_RATE },
                transcription: { language: options.language, ...(phrases.length && { vocabulary: { phrases } }) },
            },
            think: {
                provider: { type: 'zoom', model: 'gemma-4' },
                instructions,
                response_token_limit: options.responseTokenLimit,
                tools: options.functionCalling ? TOOLS : [],
                tool_choice: toolChoice,
                ...(decisions && { decisions }),
            },
            speak: { format: { type: 'pcm16' }, ...(!auto && { voice: options.voice }) },
        },
    }
}

export type AudioChunk = { startsAt: number; duration: number; offset: number }
// Count only samples already played, including gaps between scheduled chunks.
export function playedAudioMs(chunks: AudioChunk[], currentTime: number) {
    let seconds = 0
    for (const chunk of chunks) {
        if (currentTime <= chunk.startsAt) break
        seconds = chunk.offset + Math.min(chunk.duration, currentTime - chunk.startsAt)
    }
    return Math.max(0, Math.floor(seconds * 1000))
}

export function interruptionEvents(responseId: string | null, item: { id: string; contentIndex: number; playedMs: number } | null) {
    return [
        ...(responseId ? [{ type: 'response.cancel', response_id: responseId }] : []),
        ...(item ? [{ type: 'conversation.item.truncate', item_id: item.id, content_index: item.contentIndex, audio_end_ms: item.playedMs }] : []),
    ]
}

export function responseFailure(response: { status?: string; status_details?: unknown }) {
    if (response.status === 'failed' || response.status === 'incomplete') {
        const detail = response.status_details ? `: ${JSON.stringify(response.status_details)}` : ''
        return `Response ${response.status}${detail}`
    }
    return null
}

export function shouldFollowUp(status: string | undefined, hasToolResult: boolean, interrupted: boolean) {
    return status === 'completed' && hasToolResult && !interrupted
}

// Never assign late events to the latest response. In particular, response.done
// without an ID cannot safely terminate a newer response or trigger its tools.
export function responseIdentity(event: { response_id?: unknown; response?: { id?: unknown }; item_id?: unknown }, itemResponses: ReadonlyMap<string, string>) {
    if (typeof event.response_id === 'string') return event.response_id
    if (typeof event.response?.id === 'string') return event.response.id
    if (typeof event.item_id === 'string') return itemResponses.get(event.item_id) ?? null
    return null
}

export function cancellationTarget(activeResponse: string | null, interrupted: ReadonlySet<string>) {
    return activeResponse && !interrupted.has(activeResponse) ? activeResponse : null
}
