import { useState, useRef, useCallback, useEffect } from 'react';
import { Mic, MicOff, Square, Play, Pause, RotateCcw, Send, X, Volume2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { GazeButton } from './GazeButton';

interface SpeechRecognitionResultItem {
  0: { transcript: string };
}

interface SpeechRecognitionResults {
  length: number;
  [index: number]: SpeechRecognitionResultItem;
}

interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResults;
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}

interface VoiceRecorderProps {
  onRecordingComplete?: (blob: Blob, duration: number, transcript?: string) => void;
  maxDuration?: number;
  className?: string;
  variant?: 'compact' | 'full';
  enablePreview?: boolean;
}

export function VoiceRecorder({
  onRecordingComplete,
  maxDuration = 300,
  className,
  variant = 'full',
  enablePreview = false,
}: VoiceRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSilent, setIsSilent] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [recordedTranscript, setRecordedTranscript] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const timerRef = useRef<number>(0);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const transcriptRef = useRef('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const silenceTimerRef = useRef<number>(0);
  const animationFrameRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const isRecordingRef = useRef(false);
  const recordedBlobRef = useRef<Blob | null>(null);

  const SILENCE_THRESHOLD = 30;
  const SILENCE_DURATION = 3000;

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    recordedBlobRef.current = recordedBlob;
  }, [recordedBlob]);

  const cleanupOldRecording = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (recordedBlobRef.current) {
      setRecordedBlob(null);
      recordedBlobRef.current = null;
    }
    setRecordedDuration(0);
    setRecordedTranscript('');
  }, []);

  const handleSend = useCallback(() => {
    if (recordedBlob) {
      onRecordingComplete?.(recordedBlob, recordedDuration, recordedTranscript || undefined);
    }
    cleanupOldRecording();
    setIsPreviewing(false);
    setIsPlaying(false);
  }, [recordedBlob, recordedDuration, recordedTranscript, onRecordingComplete, cleanupOldRecording]);

  const handleRerecord = useCallback(() => {
    cleanupOldRecording();
    setIsPreviewing(false);
    setIsPlaying(false);
    setTranscript('');
    transcriptRef.current = '';
  }, [cleanupOldRecording]);

  const handleCancel = useCallback(() => {
    cleanupOldRecording();
    setIsPreviewing(false);
    setIsPlaying(false);
    setTranscript('');
    transcriptRef.current = '';
  }, [cleanupOldRecording]);

  const togglePlayback = useCallback(() => {
    if (!audioRef.current || !recordedBlob) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  }, [isPlaying, recordedBlob]);

  const startSilenceDetection = useCallback((stream: MediaStream) => {
    try {
      const AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: new () => AudioContext }).webkitAudioContext;
      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      let lastSoundTime = Date.now();
      let isSilentLocal = false;

      const checkSilence = () => {
        if (!analyserRef.current || !isRecordingRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);
        const average = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;

        if (average > SILENCE_THRESHOLD) {
          lastSoundTime = Date.now();
          if (isSilentLocal) {
            isSilentLocal = false;
            setIsSilent(false);
          }
          if (silenceTimerRef.current) {
            clearTimeout(silenceTimerRef.current);
            silenceTimerRef.current = 0;
          }
        } else {
          const elapsed = Date.now() - lastSoundTime;
          if (elapsed >= SILENCE_DURATION && !isSilentLocal) {
            isSilentLocal = true;
            setIsSilent(true);
          }
        }
        animationFrameRef.current = requestAnimationFrame(checkSilence);
      };
      checkSilence();
    } catch (_e) { /* noop */ }
  }, []);

  const stopSilenceDetection = useCallback(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = 0;
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = 0;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    setIsSilent(false);
  }, []);

  const stopRecording = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = 0;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (_e) { /* noop */ }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    stopSilenceDetection();
    setIsRecording(false);
    setDuration(0);
  }, [stopSilenceDetection]);

  const startRecording = useCallback(async () => {
    try {
      setError(null);
      setTranscript('');
      transcriptRef.current = '';
      chunksRef.current = [];
      cleanupOldRecording();

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        const finalDuration = (Date.now() - startTimeRef.current) / 1000;
        const finalTranscript = transcriptRef.current;

        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }

        if (enablePreview) {
          setRecordedBlob(blob);
          setRecordedDuration(finalDuration);
          setRecordedTranscript(finalTranscript);
          setIsPreviewing(true);

          const audio = new Audio();
          audio.src = URL.createObjectURL(blob);
          audio.onended = () => setIsPlaying(false);
          audioRef.current = audio;

          setTimeout(() => {
            audio.play().catch(() => {});
            setIsPlaying(true);
          }, 300);
        } else {
          onRecordingComplete?.(blob, finalDuration, finalTranscript);
        }
      };

      mediaRecorder.start();
      startTimeRef.current = Date.now();
      setIsRecording(true);

      startSilenceDetection(stream);

      const SpeechRecognition =
        (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;
      if (SpeechRecognition) {
        try {
          const recognition = new SpeechRecognition();
          recognition.lang = 'zh-CN';
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.onresult = (e: SpeechRecognitionEvent) => {
            let text = '';
            for (let i = 0; i < e.results.length; i++) {
              text += e.results[i][0].transcript;
            }
            setTranscript(text);
            transcriptRef.current = text;
          };
          recognition.onerror = () => { /* noop */ };
          recognition.start();
          recognitionRef.current = recognition;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (_e) { /* noop */ }
      }

      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setDuration(elapsed);
        if (elapsed >= maxDuration) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      setError('无法访问麦克风，请检查权限设置');
      console.error(err);
    }
  }, [maxDuration, onRecordingComplete, stopRecording, enablePreview, startSilenceDetection, cleanupOldRecording]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (_e) { /* noop */ }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (_e) { /* noop */ }
      }
      stopSilenceDetection();
      cleanupOldRecording();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [stopSilenceDetection, cleanupOldRecording]);

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
  };

  if (variant === 'compact') {
    return (
      <div className={className}>
        {!isRecording && !isPreviewing ? (
          <GazeButton variant="primary" icon={<Mic className="w-6 h-6" />} onActivate={startRecording}>
            按住说话
          </GazeButton>
        ) : isRecording ? (
          <GazeButton variant="glow" icon={<Square className="w-6 h-6" />} onActivate={stopRecording}>
            停止录音 ({formatTime(duration)})
          </GazeButton>
        ) : (
          <GazeButton variant="primary" icon={<Send className="w-6 h-6" />} onActivate={handleSend}>
            发送
          </GazeButton>
        )}
      </div>
    );
  }

  return (
    <div className={cn('w-full max-w-md', className)}>
      {error && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-4 p-4 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-300 text-sm"
        >
          {error}
        </motion.div>
      )}

      <AnimatePresence mode="wait">
        {isRecording && (
          <motion.div
            key="recording"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="p-6 rounded-2xl bg-gradient-to-br from-rose-500/10 to-amber-500/10 border border-rose-400/20"
          >
            <div className="flex items-center justify-center gap-4 mb-6">
              <motion.div
                animate={{ scale: [1, 1.2, 1] }}
                transition={{ duration: 1, repeat: Infinity }}
                className="w-4 h-4 rounded-full bg-rose-400 shadow-[0_0_20px_rgba(251,113,133,0.6)]"
              />
              <span className="text-3xl font-mono text-white/90">{formatTime(duration)}</span>
            </div>

            <AnimatePresence>
              {isSilent && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="flex items-center justify-center gap-2 mb-4 px-4 py-2 rounded-full bg-amber-500/10 border border-amber-400/30"
                >
                  <Volume2 className="w-4 h-4 text-amber-400 animate-pulse" />
                  <span className="text-amber-300 text-sm font-medium">还在录制中</span>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-center justify-center gap-2 mb-6 h-12">
              {Array.from({ length: 24 }).map((_, i) => (
                <motion.div
                  key={i}
                  animate={{ height: ['30%', `${40 + Math.random() * 60}%`, '30%'] }}
                  transition={{
                    duration: 0.6,
                    repeat: Infinity,
                    delay: i * 0.05,
                    ease: 'easeInOut',
                  }}
                  className="w-2 rounded-full bg-gradient-to-t from-rose-400 to-amber-300"
                  style={{ height: '40%' }}
                />
              ))}
            </div>

            {transcript && (
              <div className="mb-6 p-4 rounded-xl bg-white/5 border border-white/10 text-white/70 text-base min-h-[60px]">
                {transcript}
              </div>
            )}

            <div className="flex justify-center">
              <GazeButton variant="glow" icon={<MicOff className="w-5 h-5" />} onActivate={stopRecording}>
                完成录音
              </GazeButton>
            </div>
          </motion.div>
        )}

        {isPreviewing && (
          <motion.div
            key="preview"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="p-6 rounded-2xl bg-gradient-to-br from-cyan-500/10 to-purple-500/10 border border-cyan-400/20"
          >
            <div className="text-center mb-4">
              <h3 className="text-lg font-medium text-white/90 mb-1">录音预览</h3>
              <p className="text-white/50 text-sm">时长 {formatTime(recordedDuration)}</p>
            </div>

            <div className="mb-6 p-4 rounded-xl bg-white/5 border border-white/10">
              <div className="flex items-center gap-4">
                <button
                  onClick={togglePlayback}
                  className="w-12 h-12 rounded-full bg-gradient-to-br from-cyan-400/30 to-purple-400/30 border border-cyan-400/30 flex items-center justify-center hover:scale-105 transition-transform flex-shrink-0"
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5 text-cyan-300" />
                  ) : (
                    <Play className="w-5 h-5 text-cyan-300 ml-0.5" />
                  )}
                </button>
                <div className="flex-1">
                  <div className="flex items-end gap-1 h-8">
                    {Array.from({ length: 20 }).map((_, i) => (
                      <motion.div
                        key={i}
                        animate={isPlaying ? {
                          height: ['20%', `${30 + Math.random() * 70}%`, '20%'],
                        } : {}}
                        transition={isPlaying ? {
                          duration: 0.6,
                          repeat: Infinity,
                          delay: i * 0.05,
                        } : {}}
                        className="w-1.5 rounded-full bg-gradient-to-t from-cyan-400/50 to-purple-400/50"
                        style={{ height: `${20 + Math.sin(i) * 30}%` }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {recordedTranscript && (
              <div className="mb-6 p-4 rounded-xl bg-white/5 border border-white/10 text-white/70 text-base min-h-[60px]">
                {recordedTranscript}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <GazeButton
                variant="ghost"
                icon={<X className="w-5 h-5" />}
                onActivate={handleCancel}
                className="!min-h-[60px] !py-3 flex-col !gap-1"
              >
                <span className="text-sm">取消</span>
              </GazeButton>
              <GazeButton
                variant="primary"
                icon={<RotateCcw className="w-5 h-5" />}
                onActivate={handleRerecord}
                className="!min-h-[60px] !py-3 flex-col !gap-1"
              >
                <span className="text-sm">重录</span>
              </GazeButton>
              <GazeButton
                variant="glow"
                icon={<Send className="w-5 h-5" />}
                onActivate={handleSend}
                className="!min-h-[60px] !py-3 flex-col !gap-1"
              >
                <span className="text-sm">发送</span>
              </GazeButton>
            </div>
          </motion.div>
        )}

        {!isRecording && !isPreviewing && (
          <motion.div
            key="idle"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="p-8 rounded-2xl bg-gradient-to-br from-cyan-500/10 to-purple-500/10 border border-cyan-400/20"
          >
            <div className="flex flex-col items-center gap-6">
              <GazeButton
                variant="primary"
                className="w-32 h-32 !p-0"
                icon={<Mic className="w-12 h-12" />}
                onActivate={startRecording}
              >
                <span className="sr-only">开始录音</span>
              </GazeButton>
              <div className="text-center">
                <p className="text-white/90 text-xl font-medium mb-2">凝视开始录音</p>
                <p className="text-white/50 text-sm">最长录制 {Math.floor(maxDuration / 60)} 分钟</p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
