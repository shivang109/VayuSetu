import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Lock,
  Mic,
  MicOff,
  Navigation,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  Community,
  AirQualityForecast,
  AirQualityReport,
  AppRoute,
  AssistantMessage,
  VisibilityConditions,
} from '../types/domain';
import {
  askPollutionAssistant,
  AssistantActionProposal,
  GroundedContextSummary,
} from '../services/aiService';
import {
  createPrivateCommunity,
  createGroupAlert,
  renameCommunity,
} from '../services/communityService';
import { formatReadingTimestamp } from '../utils/aqiCalculator';
import { runGroupCreationAction } from '../utils/groupActionResult';
import { resolveGroupTarget } from '../../shared/groupResolution';

interface AIAssistantViewProps {
  userId: string;
  userName: string;
  communities: Community[];
  communitiesReady: boolean;
  communitiesError: string | null;
  inspectedCoords: { lat: number; lng: number };
  currentReport: AirQualityReport | null;
  forecast: AirQualityForecast | null;
  visibility: VisibilityConditions | null;
  userCity: string;
  onNavigate?: (route: AppRoute) => void;
}

interface PendingAssistantAction {
  type: 'route' | 'community';
  targetRoute: AppRoute;
  title: string;
  description: string;
}

const STARTER_PROMPTS = [
  'Create a group called Family',
  'Show my groups',
  'Notify my Family group that AQI is expected to worsen this afternoon',
  'What do today’s local AQI and PM2.5 readings mean for outdoor travel?',
  'Is pollution predicted to worsen or improve over the next 24–72 hours?',
];

function detectIntent(text: string): 'route' | 'community' | null {
  const lower = text.toLowerCase();
  if (/\b(route|commute|drive|driving|navigate|navigation|travel|cycling|walking to|directions?|safest way)\b/i.test(lower)) {
    return 'route';
  }
  if (/\b(alert family|warn group|notify community|send alert|broadcast|share with family|inform members)\b/i.test(lower)) {
    return 'community';
  }
  return null;
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/#+\s/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/·/g, ',')
    .replace(/[—–]/g, '-')
    .trim();
}

function resolveProposalWithCurrentGroups(
  proposal: AssistantActionProposal,
  communities: Community[],
  userMessage?: string
): AssistantActionProposal {
  if (proposal.action !== 'prepare_notification' && proposal.action !== 'rename_group') {
    return proposal;
  }
  const resolution = resolveGroupTarget(communities, {
    groupId: proposal.groupId,
    groupName: proposal.groupName,
  }, userMessage);
  if (resolution.status === 'resolved') {
    return {
      ...proposal,
      groupId: resolution.group.community_id,
      groupName: resolution.group.community_name,
      groupResolution: 'resolved',
      groupCandidates: [],
    };
  }
  return {
    ...proposal,
    groupId: undefined,
    groupResolution: resolution.status,
    groupCandidates: resolution.candidates,
  };
}

function sameGroupCandidates(
  left: AssistantActionProposal['groupCandidates'],
  right: AssistantActionProposal['groupCandidates']
): boolean {
  const leftCandidates = left || [];
  const rightCandidates = right || [];
  return (
    leftCandidates.length === rightCandidates.length &&
    leftCandidates.every(
      (candidate, index) =>
        candidate.community_id === rightCandidates[index].community_id &&
        candidate.community_name === rightCandidates[index].community_name
    )
  );
}

export const AIAssistantView: React.FC<AIAssistantViewProps> = ({
  userId,
  userName,
  communities,
  communitiesReady,
  communitiesError,
  inspectedCoords,
  currentReport,
  forecast,
  visibility,
  userCity,
  onNavigate,
}) => {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
  const [serverContextSummary, setServerContextSummary] = useState<GroundedContextSummary | null>(
    null
  );

  // Web Speech API: Speech-to-Text State
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [speechWarning, setSpeechWarning] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);

  // Web Speech API: Text-to-Speech (TTS) State
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);

  // Intent Action Confirmation Modal State
  const [pendingAction, setPendingAction] = useState<PendingAssistantAction | null>(null);

  // Group Action Proposal Execution State
  const [executingAction, setExecutingAction] = useState<string | null>(null);
  const [actionSuccesses, setActionSuccesses] = useState<Record<string, string>>({});
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const executingActionsRef = useRef(new Set<string>());

  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!communitiesReady) return;
    setMessages((currentMessages) => {
      let changed = false;
      const nextMessages = currentMessages.map((message, index) => {
        const proposal = message.actionProposal;
        if (
          message.role !== 'assistant' ||
          (proposal?.action !== 'prepare_notification' && proposal?.action !== 'rename_group')
        ) {
          return message;
        }
        const userMessage = currentMessages
          .slice(0, index)
          .reverse()
          .find((candidate) => candidate.role === 'user')?.text;
        const resolvedProposal = resolveProposalWithCurrentGroups(
          proposal,
          communities,
          userMessage
        );
        if (
          resolvedProposal.groupId === proposal.groupId &&
          resolvedProposal.groupName === proposal.groupName &&
          resolvedProposal.groupResolution === proposal.groupResolution &&
          sameGroupCandidates(resolvedProposal.groupCandidates, proposal.groupCandidates)
        ) {
          return message;
        }
        changed = true;
        return { ...message, actionProposal: resolvedProposal };
      });
      return changed ? nextMessages : currentMessages;
    });
  }, [communities, communitiesReady]);

  // Detect browser speech capabilities on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const hasSpeechRec =
        'SpeechRecognition' in window || 'webkitSpeechRecognition' in window;
      setSpeechSupported(Boolean(hasSpeechRec));

      const hasTTS = 'speechSynthesis' in window;
      setTtsSupported(Boolean(hasTTS));
    }

    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore cleanup errors
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  };

  const speakText = (text: string, msgId?: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    window.speechSynthesis.cancel();
    if (speakingMessageId === msgId && isSpeaking) {
      setIsSpeaking(false);
      setSpeakingMessageId(null);
      return;
    }

    const cleaned = cleanTextForSpeech(text);
    if (!cleaned) return;

    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.lang = 'en-IN';
    utterance.rate = 1.0;

    utterance.onstart = () => {
      setIsSpeaking(true);
      if (msgId) setSpeakingMessageId(msgId);
    };

    utterance.onend = () => {
      setIsSpeaking(false);
      setSpeakingMessageId(null);
    };

    utterance.onerror = () => {
      setIsSpeaking(false);
      setSpeakingMessageId(null);
    };

    window.speechSynthesis.speak(utterance);
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      setIsListening(false);
      setInterimTranscript('');
      return;
    }

    if (typeof window === 'undefined') return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Win = window as any;
    const SpeechRecognitionClass = Win.SpeechRecognition || Win.webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      setSpeechWarning('Speech recognition is not supported in this browser. Please use keyboard input.');
      return;
    }

    setSpeechWarning(null);
    setInterimTranscript('');

    try {
      const recognition = new SpeechRecognitionClass();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-IN';

      recognition.onstart = () => {
        setIsListening(true);
        setSpeechWarning(null);
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onresult = (event: any) => {
        let finalStr = '';
        let interimStr = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const transcriptChunk = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalStr += transcriptChunk;
          } else {
            interimStr += transcriptChunk;
          }
        }

        if (interimStr) {
          setInterimTranscript(interimStr);
        }

        if (finalStr) {
          setInput((prev) => (prev ? `${prev.trim()} ${finalStr.trim()}` : finalStr.trim()));
          setInterimTranscript('');
        }
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onerror = (event: any) => {
        setIsListening(false);
        setInterimTranscript('');
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setSpeechWarning('Microphone permission denied. Please allow microphone access in your browser.');
        } else if (event.error === 'no-speech') {
          // No speech detected; quietly finish
        } else {
          setSpeechWarning(`Voice input notice: ${event.error}. You can continue typing directly.`);
        }
      };

      recognition.onend = () => {
        setIsListening(false);
        setInterimTranscript('');
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn('[Speech Recognition Start Error]:', err);
      setIsListening(false);
      setSpeechWarning('Could not start microphone. Please check permissions or type below.');
    }
  };

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || loading) return;

    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
    }
    setInterimTranscript('');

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
        groups: communities.map(({ community_id, community_name }) => ({
          community_id,
          community_name,
        })),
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
        actionProposal: result.actionProposal
          ? resolveProposalWithCurrentGroups(result.actionProposal, communities, trimmed)
          : null,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      // If auto-speak is enabled and TTS is supported, read the answer aloud
      if (autoSpeakReplies && ttsSupported) {
        speakText(result.reply, assistantMsg.id);
      }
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
    setMessages((prev) => {
      const copy = [...prev];
      if (copy.length > 0 && copy[copy.length - 1].role === 'user') {
        copy.pop();
      }
      return copy;
    });
    void sendQuestion(lastFailedQuestion);
  };

  const selectNotificationGroup = (
    messageId: string,
    group: { community_id: string; community_name: string }
  ) => {
    setMessages((currentMessages) =>
      currentMessages.map((message) =>
      message.id === messageId &&
      (message.actionProposal?.action === 'prepare_notification' ||
        message.actionProposal?.action === 'rename_group')
          ? {
              ...message,
              actionProposal: {
                ...message.actionProposal,
                groupId: group.community_id,
                groupName: group.community_name,
                groupResolution: 'resolved',
                groupCandidates: [],
              },
            }
          : message
      )
    );
    setActionErrors((current) => ({ ...current, [messageId]: '' }));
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
                Grounded server-side in live VayuSetu telemetry (~1.1 km coarsened grid), forecasts &amp; visibility
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-[#66836B] font-medium">
              <Lock className="w-3.5 h-3.5" />
              <span>Server-grounded zero-PII telemetry</span>
            </span>

            {/* Read Replies Aloud Toggle */}
            {ttsSupported && (
              <button
                type="button"
                onClick={() => {
                  const next = !autoSpeakReplies;
                  setAutoSpeakReplies(next);
                  if (!next) stopSpeaking();
                }}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  autoSpeakReplies
                    ? 'bg-[#642D3D] text-[#FAF7F0] border-[#642D3D]'
                    : 'border-[#DED7CA] text-[#85877F] hover:text-[#302F2C]'
                }`}
                title="Toggle automatic voice playback for assistant replies"
              >
                {autoSpeakReplies ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{autoSpeakReplies ? 'Voice Readout: On' : 'Voice Readout: Off'}</span>
              </button>
            )}

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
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

        {/* Attached Context Summary */}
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
                  Responses use your active monitoring area context ({currentReport?.locationName || userCity}) and explicitly note when any telemetry feed is unavailable. You can speak using the microphone or type below.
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
            messages.map((msg) => {
              const detected = msg.role === 'user' ? detectIntent(msg.text) : null;
              const notificationGroupIsResolved =
                msg.actionProposal?.action === 'prepare_notification' &&
                msg.actionProposal.groupResolution === 'resolved' &&
                Boolean(msg.actionProposal.groupId);
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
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
                      className={`mt-2 text-[11px] flex items-center justify-between gap-3 ${
                        msg.role === 'user' ? 'text-[#FAF7F0]/75' : 'text-[#85877F]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span>{formatReadingTimestamp(msg.timestamp)}</span>
                        {msg.role === 'assistant' && msg.model && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Grounded environmental explanation</span>
                          </>
                        )}
                      </div>

                      {/* Read Aloud Button for Assistant Messages */}
                      {msg.role === 'assistant' && ttsSupported && (
                        <button
                          type="button"
                          onClick={() => speakText(msg.text, msg.id)}
                          className="hover:text-[#302F2C] transition-colors p-1 rounded inline-flex items-center gap-1"
                          title={speakingMessageId === msg.id && isSpeaking ? 'Stop voice reading' : 'Listen to this response'}
                        >
                          {speakingMessageId === msg.id && isSpeaking ? (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-[#B63838]" />
                              <span className="text-[10px] text-[#B63838]">Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span className="text-[10px]">Listen</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Server Action Proposal Confirmation / Interactive Execution Card */}
                  {msg.role === 'assistant' && msg.actionProposal && (
                    <div className="max-w-[85%] md:max-w-[75%] mt-2 p-4 rounded-xl bg-[#F1E8D8] border border-[#DED7CA] shadow-sm space-y-3 self-start text-left">
                      {/* Notification Confirmation Card */}
                      {msg.actionProposal.action === 'prepare_notification' && (
                        <>
                          <div className="flex items-center gap-2 text-xs font-semibold text-[#302F2C]">
                            <Bell className="w-4 h-4 text-[#642D3D]" />
                            <span>
                              {notificationGroupIsResolved
                                ? 'Pending Group Alert Confirmation'
                                : 'Choose a Group for This Alert'}
                            </span>
                          </div>

                          <div className="space-y-1.5 text-xs text-[#302F2C] bg-[#FAF7F0] p-3 rounded-lg border border-[#DED7CA]">
                            <div className="flex items-center justify-between">
                              <span className="text-[#85877F]">
                                {notificationGroupIsResolved ? 'Target Group:' : 'Requested Group:'}
                              </span>
                              <span className="font-semibold text-[#642D3D]">
                                {msg.actionProposal.groupName || 'No group selected'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-[#85877F]">Alert Category:</span>
                              <span className="capitalize font-medium">
                                {msg.actionProposal.notificationType || 'general'}
                              </span>
                            </div>
                            <div className="pt-1.5 border-t border-[#DED7CA]">
                              <span className="text-[#85877F] block mb-0.5">Notification Message:</span>
                              <p className="font-medium text-[#302F2C] whitespace-pre-wrap">
                                &ldquo;{msg.actionProposal.message}&rdquo;
                              </p>
                            </div>
                          </div>

                          <div className="text-[11px] text-[#85877F] flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 text-[#66836B]" />
                            <span>Confirm to post this to the shared in-app group feed. It is not a push notification or delivery to members’ devices.</span>
                          </div>

                          {!msg.actionProposal.groupId && (
                            <div role="alert" className="space-y-2 text-xs text-[#B63838] font-medium">
                              {!communitiesReady ? (
                                <p>Loading your active groups…</p>
                              ) : communitiesError && !msg.actionProposal.groupCandidates?.length ? (
                                <>
                                  <p>{communitiesError} Please retry or open Groups to recover.</p>
                                  {onNavigate && (
                                    <button
                                      type="button"
                                      onClick={() => onNavigate('groups')}
                                      className="px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] font-medium"
                                    >
                                      Open Groups
                                    </button>
                                  )}
                                </>
                              ) : msg.actionProposal.groupResolution === 'no_groups' &&
                                communities.length === 0 &&
                                !msg.actionProposal.groupCandidates?.length ? (
                                <>
                                  <p>You are not currently in a group. Create or join one before sending a group alert.</p>
                                  {onNavigate && (
                                    <button
                                      type="button"
                                      onClick={() => onNavigate('groups')}
                                      className="px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] font-medium"
                                    >
                                      Open Groups
                                    </button>
                                  )}
                                </>
                              ) : msg.actionProposal.groupResolution === 'ambiguous' ? (
                                <p>More than one group matches this name. Choose the intended group below.</p>
                              ) : (
                                <p>
                                  {msg.actionProposal.groupName
                                    ? `Could not match “${msg.actionProposal.groupName}” to a group you belong to. Choose an active group below.`
                                    : 'Choose an active group for this alert.'}
                                </p>
                              )}
                              {(msg.actionProposal.groupCandidates?.length || (communitiesReady && communities.length > 0)) && (
                                  <div className="flex flex-wrap gap-2" aria-label="Available groups">
                                    {(msg.actionProposal.groupCandidates?.length
                                      ? msg.actionProposal.groupCandidates
                                      : communities
                                    ).map((group) => (
                                      <button
                                        key={group.community_id}
                                        type="button"
                                        onClick={() => selectNotificationGroup(msg.id, group)}
                                        className="px-3 py-1.5 rounded-lg border border-[#642D3D]/30 bg-[#FAF7F0] text-[#642D3D] hover:bg-[#642D3D]/10"
                                      >
                                        Use “{group.community_name}”
                                      </button>
                                    ))}
                                  </div>
                                )}
                            </div>
                          )}

                          {actionSuccesses[msg.id] ? (
                            <div className="p-2.5 rounded-lg bg-[#66836B]/10 border border-[#66836B]/30 text-xs text-[#66836B] font-medium flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>{actionSuccesses[msg.id]}</span>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {actionErrors[msg.id] && (
                                <p className="text-xs text-[#B63838] w-full font-medium">
                                  {actionErrors[msg.id]}
                                </p>
                              )}
                              <button
                                type="button"
                                disabled={executingAction !== null || !notificationGroupIsResolved}
                                onClick={async () => {
                                  if (
                                    !msg.actionProposal?.groupId ||
                                    msg.actionProposal.groupResolution !== 'resolved' ||
                                    !msg.actionProposal.message
                                  ) {
                                    setActionErrors((prev) => ({
                                      ...prev,
                                      [msg.id]: 'Group ID or message missing. Please name a valid group you belong to.',
                                    }));
                                    return;
                                  }
                                  if (executingActionsRef.current.size > 0) return;
                                  executingActionsRef.current.add(msg.id);
                                  setExecutingAction(msg.id);
                                  setActionErrors((prev) => ({ ...prev, [msg.id]: '' }));
                                  try {
                                    const result = await createGroupAlert({
                                      communityId: msg.actionProposal.groupId,
                                      message: msg.actionProposal.message,
                                      notificationType: msg.actionProposal.notificationType || 'general',
                                      severity: msg.actionProposal.severity || 'info',
                                    });
                                    setActionSuccesses((prev) => ({
                                      ...prev,
                                      [msg.id]: `Alert posted to the shared in-app feed for "${result.groupName}". It is not a push notification.`,
                                    }));
                                  } catch (err) {
                                    setActionErrors((prev) => ({
                                      ...prev,
                                      [msg.id]: err instanceof Error ? err.message : 'Failed to send alert.',
                                    }));
                                  } finally {
                                    executingActionsRef.current.delete(msg.id);
                                    setExecutingAction(null);
                                  }
                                }}
                                className="px-3.5 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                {executingAction === msg.id ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Send className="w-3.5 h-3.5" />
                                )}
                                <span>Confirm &amp; Post Alert</span>
                              </button>
                            </div>
                          )}
                        </>
                      )}

                      {/* Create Group Action Card */}
                      {msg.actionProposal.action === 'create_group' && (
                        <>
                          <div className="flex items-center gap-2 text-xs font-semibold text-[#302F2C]">
                            <UserPlus className="w-4 h-4 text-[#642D3D]" />
                            <span>Create New Group</span>
                          </div>
                          <p className="text-xs text-[#302F2C]">
                            Ready to create group: <strong className="text-[#642D3D]">&ldquo;{msg.actionProposal.groupName || 'New group'}&rdquo;</strong>
                          </p>

                          {actionSuccesses[msg.id] ? (
                            <div className="p-2.5 rounded-lg bg-[#66836B]/10 border border-[#66836B]/30 text-xs text-[#66836B] font-medium flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>{actionSuccesses[msg.id]}</span>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {actionErrors[msg.id] && (
                                <p className="text-xs text-[#B63838] w-full font-medium">
                                  {actionErrors[msg.id]}
                                </p>
                              )}
                              <button
                                type="button"
                                disabled={executingAction !== null || !msg.actionProposal.groupName?.trim()}
                                onClick={async () => {
                                  if (!msg.actionProposal?.groupName) {
                                    setActionErrors((prev) => ({
                                      ...prev,
                                      [msg.id]: 'A valid group name is required.',
                                    }));
                                    return;
                                  }
                                  if (executingActionsRef.current.size > 0) return;
                                  executingActionsRef.current.add(msg.id);
                                  setExecutingAction(msg.id);
                                  setActionErrors((prev) => ({ ...prev, [msg.id]: '' }));
                                  try {
                                    const outcome = await runGroupCreationAction(
                                      msg.actionProposal.groupName,
                                      async (communityName) => {
                                        const created = await createPrivateCommunity({
                                          communityName,
                                          userId,
                                          userName,
                                          userCity,
                                        });
                                        return {
                                          community_id: created.communityId,
                                          community_name: created.communityName,
                                          invite_code: created.inviteCode,
                                        };
                                      }
                                    );
                                    if (outcome.status === 'success') {
                                      setActionSuccesses((prev) => ({
                                        ...prev,
                                        [msg.id]: outcome.message,
                                      }));
                                    } else {
                                      setActionErrors((prev) => ({
                                        ...prev,
                                        [msg.id]: outcome.message,
                                      }));
                                    }
                                  } finally {
                                    executingActionsRef.current.delete(msg.id);
                                    setExecutingAction(null);
                                  }
                                }}
                                className="px-3.5 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                {executingAction === msg.id ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                                <span>Create Group</span>
                              </button>
                            </div>
                          )}
                        </>
                      )}

                      {/* Rename Group Action Card */}
                      {msg.actionProposal.action === 'rename_group' && (
                        <>
                          <div className="flex items-center gap-2 text-xs font-semibold text-[#302F2C]">
                            <Users className="w-4 h-4 text-[#642D3D]" />
                            <span>Rename Group</span>
                          </div>
                          <p className="text-xs text-[#302F2C]">
                            Rename <strong className="text-[#642D3D]">&ldquo;{msg.actionProposal.groupName}&rdquo;</strong> to <strong className="text-[#642D3D]">&ldquo;{msg.actionProposal.newName}&rdquo;</strong>?
                          </p>

                          {!msg.actionProposal.groupId && (
                            <div role="alert" className="space-y-2 text-xs text-[#B63838] font-medium">
                              {!communitiesReady ? (
                                <p>Loading your active groups…</p>
                              ) : msg.actionProposal.groupResolution === 'no_groups' ? (
                                <p>You are not currently in a group. Create or join one before renaming a group.</p>
                              ) : msg.actionProposal.groupResolution === 'ambiguous' ? (
                                <p>More than one group matches this name. Choose the group to rename.</p>
                              ) : (
                                <p>This group could not be matched to your current groups. Choose a valid group below.</p>
                              )}
                              {communitiesReady && communities.length > 0 && (
                                <div className="flex flex-wrap gap-2" aria-label="Available groups">
                                  {(msg.actionProposal.groupCandidates?.length
                                    ? msg.actionProposal.groupCandidates
                                    : communities
                                  ).map((group) => (
                                    <button
                                      key={group.community_id}
                                      type="button"
                                      onClick={() => selectNotificationGroup(msg.id, group)}
                                      className="px-3 py-1.5 rounded-lg border border-[#642D3D]/30 bg-[#FAF7F0] text-[#642D3D] hover:bg-[#642D3D]/10"
                                    >
                                      Use “{group.community_name}”
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {actionSuccesses[msg.id] ? (
                            <div className="p-2.5 rounded-lg bg-[#66836B]/10 border border-[#66836B]/30 text-xs text-[#66836B] font-medium flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>{actionSuccesses[msg.id]}</span>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {actionErrors[msg.id] && (
                                <p className="text-xs text-[#B63838] w-full font-medium">
                                  {actionErrors[msg.id]}
                                </p>
                              )}
                              <button
                                type="button"
                                disabled={executingAction !== null}
                                onClick={async () => {
                                  if (!msg.actionProposal?.groupId || !msg.actionProposal.newName) return;
                                  if (executingActionsRef.current.size > 0) return;
                                  executingActionsRef.current.add(msg.id);
                                  setExecutingAction(msg.id);
                                  setActionErrors((prev) => ({ ...prev, [msg.id]: '' }));
                                  try {
                                    const renamed = await renameCommunity(msg.actionProposal.groupId, msg.actionProposal.newName);
                                    setActionSuccesses((prev) => ({
                                      ...prev,
                                      [msg.id]: `Group renamed to "${renamed}".`,
                                    }));
                                  } catch (err) {
                                    setActionErrors((prev) => ({
                                      ...prev,
                                      [msg.id]: err instanceof Error ? err.message : 'Failed to rename group.',
                                    }));
                                  } finally {
                                    executingActionsRef.current.delete(msg.id);
                                    setExecutingAction(null);
                                  }
                                }}
                                className="px-3.5 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                {executingAction === msg.id ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                                <span>Confirm Rename</span>
                              </button>
                            </div>
                          )}
                        </>
                      )}

                      {/* List Groups Navigation */}
                      {msg.actionProposal.action === 'list_groups' && onNavigate && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs text-[#302F2C]">View and manage all your groups in Community:</span>
                          <button
                            type="button"
                            onClick={() => onNavigate('groups')}
                            className="px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 shrink-0"
                          >
                            <span>Open Groups</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Intent-Triggered Action Advisories */}
                  {msg.role === 'user' && detected === 'route' && onNavigate && (
                    <div className="max-w-[85%] md:max-w-[75%] mt-2 p-3 rounded-xl bg-[#F1E8D8] border border-[#DED7CA] space-y-1.5 self-end text-left">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#302F2C]">
                        <Navigation className="w-3.5 h-3.5 text-[#642D3D]" />
                        <span>Smog-Aware Navigation Intent Detected</span>
                      </div>
                      <p className="text-[11px] text-[#85877F] leading-normal">
                        VayuSetu can map lower-exposure commute options. Note that route exposure estimates vary and never guarantee 100% pollution-free transit.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            type: 'route',
                            targetRoute: 'navigation',
                            title: 'Switch to Smog-Aware Navigation',
                            description:
                              'Would you like to open the Smog-Aware Navigation tab to plan a commute route with real-time pollution metrics?',
                          })
                        }
                        className="mt-1 px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5"
                      >
                        <span>Plan Route in Navigation</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {msg.role === 'user' && detected === 'community' && onNavigate && (
                    <div className="max-w-[85%] md:max-w-[75%] mt-2 p-3 rounded-xl bg-[#F1E8D8] border border-[#DED7CA] space-y-1.5 self-end text-left">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#302F2C]">
                        <Users className="w-3.5 h-3.5 text-[#642D3D]" />
                        <span>Community Coordination Intent Detected</span>
                      </div>
                      <p className="text-[11px] text-[#85877F] leading-normal">
                        Zero-PII privacy guarantee: VayuSetu will never share residential addresses or precise GPS coordinates with groups without verified consent.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            type: 'community',
                            targetRoute: 'groups',
                            title: 'Open Community Groups',
                            description:
                              'Would you like to open Community Groups to coordinate safety alerts with your verified members?',
                          })
                        }
                        className="mt-1 px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5"
                      >
                        <span>Go to Community Groups</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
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

        {/* Live Speech Recognition & Warning Banner */}
        {(isListening || interimTranscript || speechWarning) && (
          <div className="px-4 py-2 bg-[#F1E8D8] border-t border-[#DED7CA] flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              {isListening && (
                <span className="flex h-2.5 w-2.5 relative shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#B63838] opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#B63838]"></span>
                </span>
              )}
              <span className="text-[#302F2C] font-medium truncate">
                {isListening
                  ? interimTranscript
                    ? `Listening: "${interimTranscript}"`
                    : 'Listening... (Speak clearly into your microphone)'
                  : speechWarning}
              </span>
            </div>
            {isListening && (
              <button
                type="button"
                onClick={toggleVoiceInput}
                className="text-[11px] font-semibold text-[#B63838] hover:underline shrink-0"
              >
                Stop Listening
              </button>
            )}
            {speechWarning && (
              <button
                type="button"
                onClick={() => setSpeechWarning(null)}
                className="text-[#85877F] hover:text-[#302F2C] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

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
              placeholder={
                isListening
                  ? 'Transcribing your voice in real time...'
                  : 'Ask about AQI levels, PM2.5 spikes, forecast trends, masks, or visibility...'
              }
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#F1E8D8]/65 border border-[#DED7CA] text-sm text-[#302F2C] placeholder:text-[#85877F] focus:outline-none focus:border-[#642D3D] disabled:opacity-60"
            />

            {/* Voice Input (Microphone) Button */}
            <button
              type="button"
              onClick={toggleVoiceInput}
              disabled={loading || (!speechSupported && typeof window !== 'undefined' && !('webkitSpeechRecognition' in window))}
              className={`p-2.5 rounded-xl border transition-all inline-flex items-center justify-center shrink-0 ${
                isListening
                  ? 'bg-[#B63838] text-[#FAF7F0] border-[#B63838] animate-pulse ring-2 ring-[#B63838]/40'
                  : 'bg-[#F1E8D8] border-[#DED7CA] text-[#302F2C] hover:border-[#642D3D]'
              } disabled:opacity-40 disabled:cursor-not-allowed`}
              title={
                !speechSupported
                  ? 'Voice input is not supported in this browser'
                  : isListening
                    ? 'Stop listening'
                    : 'Start voice input'
              }
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="px-4 py-2.5 rounded-xl bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Ask</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-[#85877F] gap-1">
            <span>For educational &amp; environmental planning guidance only — not medical advice or diagnosis.</span>
            <span>Audio stays in browser — no audio files stored or transmitted.</span>
          </div>
        </form>
      </section>

      {/* Confirmation Modal for Intent Actions */}
      {pendingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-[#642D3D]" />
                <h4 className="text-base font-semibold text-[#302F2C]">{pendingAction.title}</h4>
              </div>
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="text-[#85877F] hover:text-[#302F2C] p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[#302F2C] leading-relaxed">
              {pendingAction.description}
            </p>

            <div className="p-3 bg-[#F1E8D8] rounded-xl text-xs text-[#85877F] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#66836B] shrink-0 mt-0.5" />
              <span>Explicit confirmation required: your active conversation and location context remain safely preserved.</span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="px-4 py-2 rounded-xl border border-[#DED7CA] text-xs font-medium text-[#85877F] hover:text-[#302F2C] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingAction.targetRoute;
                  setPendingAction(null);
                  onNavigate?.(target);
                }}
                className="px-4 py-2 rounded-xl bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5"
              >
                <span>Confirm &amp; Proceed</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
