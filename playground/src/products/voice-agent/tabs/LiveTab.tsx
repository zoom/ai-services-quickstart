import { useState } from 'react'
import { Card, ErrorNote, Field, SectionHeading, ToggleRow } from '../../../components/ui'
import { EventLog } from '../../../components/EventLog'
import { inputCls, selectCls } from '../../../lib/constants'
import { useVoiceAgent, type VoiceAgentOptions } from '../lib/useVoiceAgent'
import { LANGUAGES, SAMPLE_DECISIONS, formatAnswer, withLanguageLine } from '../lib/protocol'

const title = (v: string) => v[0].toUpperCase() + v.slice(1)

export function LiveTab() {
    const [options, setOptions] = useState<VoiceAgentOptions>({
        language: 'en',
        voice: 'jenna',
        instructions: 'You are a concise and friendly support agent. Use get_current_time when asked for the time. When the customer describes a problem, delegate to triage. Always answer in English.',
        phrases: '',
        functionCalling: true,
        responseTokenLimit: 'inf',
        toolChoice: 'auto',
        decisionsEnabled: true,
        decisions: JSON.stringify(SAMPLE_DECISIONS, null, 2),
    })
    const set = (patch: Partial<VoiceAgentOptions>) => setOptions(o => ({ ...o, ...patch }))
    const { status, lines, events, error, effectiveConfig, decisions, start, stop } = useVoiceAgent()
    const active = status === 'live' || status === 'connecting'
    const auto = options.language === 'auto'

    return (
        <div className="lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start gap-5">
            <div className="flex flex-col gap-5">
                <Card>
                    <SectionHeading title="Session Config" />
                    <fieldset disabled={active} className="grid grid-cols-1 sm:grid-cols-3 gap-4 disabled:opacity-60">
                        <div className="sm:col-span-3">
                            <Field label="Instructions" hint="Persistent instructions for the agent. Changing the language updates the reply-language sentence">
                                <input className={inputCls} value={options.instructions} onChange={e => set({ instructions: e.target.value })} />
                            </Field>
                        </div>
                        <Field label="Language" hint={auto ? 'Caller can speak and switch between any supported language' : 'Language the caller speaks. Fixed for the session'}>
                            <select className={selectCls} value={options.language} onChange={e => set({ language: e.target.value, voice: LANGUAGES[e.target.value]?.voices[0] ?? '', instructions: withLanguageLine(options.instructions, options.language, e.target.value) })}>
                                <option value="auto">Auto (multilingual)</option>
                                {Object.entries(LANGUAGES).map(([code, l]) => <option key={code} value={code}>{l.label} ({code})</option>)}
                            </select>
                        </Field>
                        <Field label="Voice" hint={auto ? 'Each reply uses the default voice of its language' : '16 kHz PCM16 output'}>
                            <select disabled={auto} className={selectCls} value={auto ? '' : options.voice} onChange={e => set({ voice: e.target.value })}>
                                {auto
                                    ? <option value="">Per-language default</option>
                                    : LANGUAGES[options.language].voices.map((v, i) => <option key={v} value={v}>{title(v)}{i === 0 ? ' (default)' : ''}</option>)}
                            </select>
                        </Field>
                        <Field label="Context phrases" hint={auto ? 'Not supported with Auto' : 'Comma-separated names and terms'}>
                            <input disabled={auto} className={inputCls} value={auto ? '' : options.phrases} placeholder="Zoom, Voice Agent" onChange={e => set({ phrases: e.target.value })} />
                        </Field>
                        <Field label="Response token limit" hint="Empty uses unlimited; numeric limits can end a response as incomplete">
                            <input type="number" min={1} step={1} className={inputCls} value={options.responseTokenLimit === 'inf' ? '' : options.responseTokenLimit} placeholder="Unlimited" onChange={e => set({ responseTokenLimit: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : 'inf' })} />
                        </Field>
                        <Field label="Tool choice" hint="Required calls at least one tool per response">
                            <select disabled={!options.functionCalling} className={selectCls} value={options.functionCalling ? options.toolChoice : 'none'} onChange={e => set({ toolChoice: e.target.value as VoiceAgentOptions['toolChoice'] })}>
                                {(['auto', 'none', 'required'] as const).map(choice => <option key={choice} value={choice}>{choice}</option>)}
                            </select>
                        </Field>
                        <ToggleRow label="Function calling" hint="Demo tool: get_current_time" checked={options.functionCalling} onChange={v => set({ functionCalling: v })} />
                        <ToggleRow label="Decisions" hint="Delegation and transcript triggers via think.decisions" checked={options.decisionsEnabled} onChange={v => set({ decisionsEnabled: v })} />
                        {options.decisionsEnabled && <div className="sm:col-span-3">
                            <Field label="Decisions config" hint="Sent as think.decisions. Set when the session starts.">
                                <textarea className={`${inputCls} font-mono text-xs`} rows={10} spellCheck={false} value={options.decisions} onChange={e => set({ decisions: e.target.value })} />
                            </Field>
                        </div>}
                    </fieldset>
                    <div className="mt-5 flex items-center gap-4">
                        <button
                            type="button"
                            onClick={active ? stop : () => start(options)}
                            className={`px-6 py-2.5 rounded-lg text-sm font-semibold text-white transition-all active:scale-95 ${active ? 'bg-red-500 hover:bg-red-600' : 'bg-zoom-blue hover:bg-zoom-blue-hover'}`}
                        >
                            {active ? '■ End conversation' : '● Start conversation'}
                        </button>
                        <span className="text-xs text-gray-500">
                            {status === 'connecting' ? 'Connecting…' : status === 'live' ? 'Listening — speak to the agent. Talk over it to interrupt.' : 'Uses your microphone and speakers.'}
                        </span>
                    </div>
                    {effectiveConfig != null && <details className="mt-4 text-xs text-gray-500">
                        <summary className="cursor-pointer font-semibold">Effective session configuration</summary>
                        <p className="mt-2">Server-confirmed settings. Tool definitions are kept by the app and are not echoed.</p>
                        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify(effectiveConfig, null, 2)}</pre>
                    </details>}
                    {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
                </Card>

                <Card>
                    <SectionHeading title="Conversation" />
                    <div className="min-h-44 max-h-[42vh] overflow-auto flex flex-col gap-2">
                        {lines.length === 0
                            ? <span className="text-sm text-gray-300 italic">Your words and the agent's replies appear here…</span>
                            : lines.map(line => (
                                <p key={line.id} className={`text-sm leading-relaxed ${line.role === 'user' ? 'text-gray-800' : 'text-zoom-blue'}`}>
                                    <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-gray-400">{line.role === 'user' ? 'You' : 'Agent'}</span>
                                    {line.text}
                                    {line.interrupted && <span className="block text-xs text-amber-600">Interrupted. Transcript may include audio that did not play.</span>}
                                </p>
                            ))}
                    </div>
                </Card>

                {options.decisionsEnabled && <Card>
                    <SectionHeading title="Decisions" />
                    <div className="max-h-[42vh] overflow-auto flex flex-col gap-3">
                        {decisions.length === 0
                            ? <span className="text-sm text-gray-300 italic">Delegation and trigger results appear here…</span>
                            : decisions.map(d => (
                                <div key={d.id} className="text-sm border-l-2 border-zoom-blue/30 pl-3">
                                    <div className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                                        {d.source}{d.outcome !== 'completed' && <span className="ml-2 text-amber-600">{d.outcome}</span>}
                                    </div>
                                    <div className="text-xs text-gray-400 truncate">about: “{lines.find(l => l.id === d.lineId)?.text ?? '…'}”</div>
                                    {d.answers.map(a => <div key={a.name} className="text-gray-800">{formatAnswer(a)}</div>)}
                                </div>
                            ))}
                    </div>
                </Card>}
            </div>

            <EventLog title="Voice Agent events (deltas hidden)" events={events} empty="Raw events stream in here…" />
        </div>
    )
}
