import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { RefreshCw, Volume2, VolumeX, Radio, Loader2, Wifi } from 'lucide-react';
import type { ChatMessage, PublicConfig, Transport } from '../types';
import LowerThirdOverlay from './LowerThirdOverlay';

interface Props {
  config: PublicConfig;
  lowerThird: ChatMessage | null;
  streamActive: boolean;
  /** Mostra badge de transporte, botão de retry e áudio (false = zero UI, para /overlay). */
  showChrome?: boolean;
  /** Mostra apenas os botões (som / tentar novamente) ao passar o mouse; útil no palco do Teams. */
  controls?: boolean;
  /** Começa mudo (necessário para autoplay em navegadores). */
  startMuted?: boolean;
  onTransportChange?: (t: Transport) => void;
}

type Phase = 'connecting' | Transport;

const WHEP_CONNECT_TIMEOUT_MS = 8000;
const ICE_GATHER_TIMEOUT_MS = 1200;
const DISCONNECT_GRACE_MS = 4000;
const WAITING_RETRY_MS = 8000;

function waitIceGathering(pc: RTCPeerConnection, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      window.clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = window.setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

export default function VideoPlayer({
  config,
  lowerThird,
  streamActive,
  showChrome = true,
  controls = false,
  startMuted = true,
  onTransportChange,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [detail, setDetail] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [muted, setMuted] = useState(startMuted);
  const notifyRef = useRef(onTransportChange);
  notifyRef.current = onTransportChange;

  const { whepUrl, hlsFallbackUrl } = config;

  useEffect(() => {
    if (phase !== 'connecting') notifyRef.current?.(phase);
  }, [phase]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || (!whepUrl && !hlsFallbackUrl)) {
      setPhase('waiting');
      return;
    }

    let cancelled = false;
    const disposers: Array<() => void> = [];
    const timers = new Set<number>();
    const cleanup = () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      disposers.splice(0).reverse().forEach((fn) => {
        try {
          fn();
        } catch {
          /* ignora */
        }
      });
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    };
    const later = (fn: () => void, ms: number) => {
      const t = window.setTimeout(() => {
        timers.delete(t);
        fn();
      }, ms);
      timers.add(t);
    };

    const goWaiting = (why: string) => {
      if (cancelled) return;
      cleanup();
      setDetail(why);
      setPhase('waiting');
      later(() => !cancelled && setAttempt((a) => a + 1), WAITING_RETRY_MS);
    };

    const startHls = (reason: string) => {
      if (cancelled) return;
      if (!hlsFallbackUrl) return goWaiting(reason || 'Sem URL HLS configurada.');
      cleanup();
      setDetail(reason);
      const onPlaying = () => {
        if (!cancelled) setPhase('hls');
      };
      if (Hls.isSupported()) {
        const hls = new Hls({
          lowLatencyMode: true,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: 6,
          maxLiveSyncPlaybackRate: 1.15,
          backBufferLength: 10,
          manifestLoadingMaxRetry: 1,
          levelLoadingMaxRetry: 2,
        });
        disposers.push(() => hls.destroy());
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          video.play().catch(() => undefined);
        });
        hls.on(Hls.Events.FRAG_BUFFERED, onPlaying);
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) goWaiting('HLS indisponível (stream ainda não está no ar?).');
        });
        hls.loadSource(hlsFallbackUrl);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = hlsFallbackUrl;
        const onErr = () => goWaiting('HLS nativo indisponível.');
        video.addEventListener('playing', onPlaying);
        video.addEventListener('error', onErr);
        disposers.push(() => {
          video.removeEventListener('playing', onPlaying);
          video.removeEventListener('error', onErr);
        });
        video.play().catch(() => undefined);
      } else {
        goWaiting('Este navegador não suporta HLS.');
      }
    };

    const startWhep = async () => {
      if (!whepUrl || typeof RTCPeerConnection === 'undefined') return startHls('WebRTC indisponível neste navegador.');
      const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
      let whepResource: string | null = null;
      let connected = false;
      disposers.push(() => {
        pc.ontrack = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.close();
        if (whepResource) {
          fetch(whepResource, { method: 'DELETE', keepalive: true }).catch(() => undefined);
        }
      });

      let fell = false;
      const fallback = (why: string) => {
        if (cancelled || fell) return;
        fell = true;
        startHls(why);
      };

      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });

      const fallbackStream = new MediaStream();
      pc.ontrack = (ev) => {
        const stream = ev.streams[0] ?? fallbackStream;
        if (!ev.streams[0]) fallbackStream.addTrack(ev.track);
        if (video.srcObject !== stream) video.srcObject = stream;
        video.play().catch(() => undefined);
      };

      const markConnected = () => {
        if (connected || cancelled) return;
        connected = true;
        setDetail('');
        setPhase('webrtc');
      };
      let graceTimer: number | undefined;
      const onState = () => {
        const ice = pc.iceConnectionState;
        if (ice === 'connected' || ice === 'completed') {
          if (graceTimer) window.clearTimeout(graceTimer);
          markConnected();
        } else if (ice === 'failed') {
          fallback('Falha ICE no WebRTC (UDP 8000 bloqueado?). Usando HLS.');
        } else if (ice === 'disconnected' && connected) {
          graceTimer = window.setTimeout(() => {
            if (pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
              fallback('Conexão WebRTC perdida. Usando HLS.');
            }
          }, DISCONNECT_GRACE_MS);
          timers.add(graceTimer);
        }
      };
      pc.oniceconnectionstatechange = onState;
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') fallback('Conexão WebRTC falhou. Usando HLS.');
      };

      later(() => {
        if (!connected) fallback('WebRTC expirou (tempo limite). Usando HLS.');
      }, WHEP_CONNECT_TIMEOUT_MS);

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitIceGathering(pc, ICE_GATHER_TIMEOUT_MS);
        if (cancelled) return;

        const ctrl = new AbortController();
        const abortTimer = window.setTimeout(() => ctrl.abort(), WHEP_CONNECT_TIMEOUT_MS - 1000);
        timers.add(abortTimer);
        disposers.push(() => ctrl.abort());
        const res = await fetch(whepUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body: pc.localDescription?.sdp ?? offer.sdp ?? '',
          signal: ctrl.signal,
        });
        window.clearTimeout(abortTimer);
        if (cancelled) return;
        if (res.status !== 201 && res.status !== 200) {
          throw new Error(`WHEP respondeu HTTP ${res.status}`);
        }
        const loc = res.headers.get('Location');
        if (loc) {
          try {
            whepResource = new URL(loc, whepUrl).toString();
          } catch {
            whepResource = null;
          }
        }
        const answer = await res.text();
        if (cancelled) return;
        await pc.setRemoteDescription({ type: 'answer', sdp: answer });
        onState();
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        fallback(`WebRTC indisponível (${msg}). Usando HLS.`);
      }
    };

    setPhase('connecting');
    setDetail('');
    void startWhep();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [whepUrl, hlsFallbackUrl, attempt, streamActive]);

  const retry = useCallback(() => {
    setAttempt((a) => a + 1);
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      if (videoRef.current) {
        videoRef.current.muted = next;
        if (!next) videoRef.current.play().catch(() => undefined);
      }
      return next;
    });
  }, []);

  const badge =
    phase === 'webrtc'
      ? { cls: 'ok', label: 'WebRTC (<1s)', Icon: Wifi }
      : phase === 'hls'
        ? { cls: 'warn', label: 'HLS Fallback', Icon: Radio }
        : phase === 'connecting'
          ? { cls: 'idle', label: 'Conectando…', Icon: Loader2 }
          : { cls: 'idle', label: 'Aguardando sinal', Icon: Radio };

  return (
    <div className="video-stage">
      <video ref={videoRef} className="video-el" autoPlay playsInline muted={muted} />

      {(phase === 'waiting' || phase === 'connecting') && (
        <div className="video-placeholder">
          {showChrome || controls ? (
            <>
              <Radio size={40} />
              <strong>{phase === 'connecting' ? 'Conectando ao sinal…' : 'Aguardando sinal da transmissão'}</strong>
              <span>{detail || 'Inicie a transmissão no DJI Osmo Pocket (RTMP) para começar.'}</span>
            </>
          ) : null}
        </div>
      )}

      <LowerThirdOverlay lowerThird={lowerThird} />

      {showChrome && (
        <div className={`transport-badge ${badge.cls}`} title={detail || undefined}>
          <badge.Icon size={14} className={phase === 'connecting' ? 'spin' : undefined} />
          {badge.label}
        </div>
      )}
      {(showChrome || controls) && (
        <>
          <div className={`video-controls${showChrome ? '' : ' hover-only'}`}>
            <button type="button" className="icon-btn" onClick={toggleMute} title={muted ? 'Ativar som' : 'Silenciar'}>
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              {muted ? 'Ativar som' : 'Som ligado'}
            </button>
            <button type="button" className="icon-btn" onClick={retry} title="Tentar WebRTC novamente">
              <RefreshCw size={16} />
              Tentar novamente
            </button>
          </div>
        </>
      )}
    </div>
  );
}
