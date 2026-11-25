import React, { useRef, useState } from 'react';
import { Lock, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react';
import {
  AirQualityForecast,
  AirQualityReport,
  AssistantMessage,
  VisibilityConditions,
} from '../types/domain';
import {
  askPollutionAssistant,
  GroundedContextSummary,
} from '../services/aiService';
import { formatReadingTimestamp } from '../utils/aqiCalculator';

interface AIAssistantViewProps {
  inspectedCoords: { lat: number; lng: number };
  currentReport: AirQualityReport | null;
  forecast: AirQualityForecast | null;
  visibility: VisibilityConditions | null;
  userCity: string;
}

const STARTER_PROMPTS = [
  'What do today’s local AQI and PM2.5 readings mean for outdoor travel?',
  'Is pollution predicted to worsen or improve over the next 24–72 hours?',
  'Why is winter smog typically heavier during early mornings in North India?',
  'Explain the difference between India CPCB AQI and Universal AQI.',
  'How should I plan errands given current visibility and forecast conditions?',
];

export const AIAssistantView: React.FC<AIAssistantViewProps> = ({
  inspectedCoords,
  currentReport,
  forecast,
  visibility,
  userCity,
}) => {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
  const [serverContextSummary, setServerContextSummary] = useState<GroundedContextSummary | null>(
    null
  );
  const endRef = useRef<HTMLDivElement | null>(null);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || loading) return;

    setError(null);
    setLastFailedQuestion(null);

    const userMsg: AssistantMessage = {
      id: `u_${Date.now().toString(36)}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    setTimeout(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);

    try {
      const result = await askPollutionAssistant({
        message: trimmed,
        history: messages.map((m) => ({ role: m.role, text: m.text })),
        lat: inspectedCoords.lat,
        lng: inspectedCoords.lng,
        locationHint: currentReport?.locationName || userCity,
      });

      if (result.groundedContextSummary) {
        setServerContextSummary(result.groundedContextSummary);
      }

      const assistantMsg: AssistantMessage = {
        id: `a_${Date.now().toString(36)}`,
        role: 'assistant',
        text: result.reply,
        timestamp: result.generatedAt,
        model: result.model,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'AI Pollution Assistant is temporarily unavailable. Please retry.'
      );
      setLastFailedQuestion(trimmed);
    } finally {
      setLoading(false);
      setTimeout(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleRetryLast = () => {
    if (!lastFailedQuestion || loading) return;
    // Remove the orphaned trailing user prompt before retrying cleanly
    setMessages((prev) => {
      const copy = [...prev];
      if (copy.length > 0 && copy[copy.length - 1].role === 'user') {
        copy.pop();
      }
      return copy;
    });
    void sendQuestion(lastFailedQuestion);
  };

  return (
    <div className="space-y-6">
      {/* Header & Grounded Non-PII Context Strip */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-[#642D3D] shrink-0" />
            <div>
              <h2 className="text-lg font-semibold text-[#302F2C]">AI Pollution Assistant</h2>
              <p className="text-xs text-[#85877F]">
                Grounded server-side in live VayuSetu telemetry (~1.1 km coarsened area), forecasts &amp; visibility
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-[#66836B] font-medium">
              <Lock className="w-3.5 h-3.5" />
              <span>Server-grounded zero-PII telemetry</span>
            </span>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setError(null);
                  setLastFailedQuestion(null);
                }}
                className="px-3 py-1.5 rounded-lg border border-[#DED7CA] text-xs font-medium text-[#85877F] hover:text-[#B63838] hover:border-[#B63838]/40 transition-colors inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Chat</span>
              </button>
            )}
          </div>
        </div>

        {/* Exact Attached Context Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-[#DED7CA] text-xs">
          <div>
            <span className="text-[#85877F] block">Context Area</span>
            <span className="font-medium text-[#302F2C]">
              {serverContextSummary?.areaLabel || currentReport?.locationName || userCity}
            </span>
          </div>
          <div>
            <span className="text-[#85877F] block">Current AQI &amp; Scale</span>
            <span className="font-mono font-medium text-[#302F2C] tabular-nums">
              {serverContextSummary?.aqi !== undefined && serverContextSummary?.aqi !== null
                ? `${serverContextSummary.aqi} (${serverContextSummary.aqiDisplayName || 'AQI'})`
                : currentReport?.aqi !== null && currentReport?.aqi !== undefined
                  ? `${currentReport.aqi} (${currentReport.aqiDisplayName})`
                  : 'Unavailable'}
            </span>
          </div>
          <div>
            <span className="text-[#85877F] block">Forecast Outlook</span>
            <span className="font-medium text-[#302F2C] capitalize">
              {serverContextSummary?.forecastTrend
                ? `${serverContextSummary.forecastTrend} · Peak ${serverContextSummary.forecastPeakAqi ?? '--'}`
                : forecast
                  ? `${forecast.trendDirection} · Peak ${forecast.peakAqi ?? '--'}`
                  : 'Unavailable'}
            </span>
          </div>
          <div>
            <span className="text-[#85877F] block">Weather Visibility</span>
            <span className="font-mono font-medium text-[#302F2C] tabular-nums">
              {serverContextSummary?.visibilityMeters !== undefined &&
              serverContextSummary?.visibilityMeters !== null
                ? `${serverContextSummary.visibilityMeters} m (${serverContextSummary.visibilityLevelLabel || ''})`
                : visibility
                  ? `${visibility.visibilityMeters} m (${visibility.levelLabel})`
                  : 'Unavailable'}
            </span>
          </div>
        </div>
      </section>

      {/* Conversation Container */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl flex flex-col min-h-[460px] max-h-[680px]">
        <div className="flex-1 overflow-y-auto p-5 md:p-6 space-y-5">
          {messages.length === 0 ? (
            <div className="py-6 space-y-6">
              <div className="max-w-xl">
                <h3 className="text-base font-semibold text-[#302F2C]">
                  Ask about air quality, pollutants, forecasts, or winter smog precautions
                </h3>
                <p className="text-sm text-[#85877F] mt-1 leading-relaxed">
                  Responses use your active monitoring area context ({currentReport?.locationName || userCity}) and explicitly note when any telemetry feed is unavailable.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#85877F]">Suggested questions</p>
                <div className="flex flex-wrap gap-2">
                  {STARTER_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendQuestion(q)}
                      disabled={loading}
                      className="text-left px-3.5 py-2.5 rounded-xl bg-[#F1E8D8] border border-[#DED7CA] text-xs font-medium text-[#302F2C] hover:border-[#642D3D] transition-colors disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] md:max-w-[75%] rounded-2xl px-4 py-3.5 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#642D3D] text-[#FAF7F0]'
                      : 'bg-[#F1E8D8]/75 border border-[#DED7CA] text-[#302F2C]'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{msg.text}</div>
                  <div
                    className={`mt-2 text-[11px] flex items-center gap-2 ${
                      msg.role === 'user' ? 'text-[#FAF7F0]/75' : 'text-[#85877F]'
                    }`}
                  >
                    <span>{formatReadingTimestamp(msg.timestamp)}</span>
                    {msg.role === 'assistant' && msg.model && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Grounded environmental explanation</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}

          {loading && (
            <div className="flex justify-start">
              <div className="max-w-[75%] rounded-2xl px-4 py-3.5 bg-[#F1E8D8]/75 border border-[#DED7CA] text-xs text-[#85877F] flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#642D3D]" />
                <span>Analyzing environmental context and generating guidance...</span>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-[#B63838]/10 border border-[#B63838]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#B63838]">
                  Assistant Unavailable
                </p>
                <p className="text-xs text-[#302F2C] mt-0.5">{error}</p>
              </div>
              {lastFailedQuestion && (
                <button
                  type="button"
                  onClick={handleRetryLast}
                  className="px-3.5 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-[#DED7CA] bg-[#FAF7F0] rounded-b-2xl space-y-2"
        >
          <div className="flex items-center gap-2.5">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={1000}
              disabled={loading}
              placeholder="Ask about AQI levels, PM2.5 spikes, forecast trends, masks, or visibility..."
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#F1E8D8]/65 border border-[#DED7CA] text-sm text-[#302F2C] placeholder:text-[#85877F] focus:outline-none focus:border-[#642D3D] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="px-4 py-2.5 rounded-xl bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Ask</span>
            </button>
          </div>
          <p className="text-[11px] text-[#85877F]">
            For educational &amp; environmental planning guidance only — not medical advice or diagnosis.
          </p>
        </form>
      </section>
    </div>
  );
};
