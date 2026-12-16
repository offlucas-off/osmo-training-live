import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Repeat,
  Square,
  Video,
} from 'lucide-react';
import {
  createTicker,
  drawFrame,
  type CompositeOptions,
  type Corner,
  type Layout,
  type PipSize,
} from '../lib/compositor';
import { formatDuration } from '../lib/api';

type Status = 'idle' | 'starting' | 'ready' | 'error';
type PubState = 'off' | 'connecting' | 'live' | 'error';
type Slot = 'a' | 'b';

const RESOLUTIONS = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
} as const;
type ResKey = keyof typeof RESOLUTIONS;

const KEY_STORAGE = 'osmo.mobileStreamKey';
const FPS = 30;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

function describeCamError(e: unknown): string {
  const name = (e as { name?: string })?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permissão de câmera/microfone negada. Libere o acesso nas configurações do navegador (e use HTTPS).';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Nenhuma câmera foi encontrada neste aparelho.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'O aparelho ou o driver não permitiu abrir duas câmeras ao mesmo tempo (limitação de hardware/sistema).';
    case 'OverconstrainedError':
      return 'A câmera escolhida não suporta a resolução/configuração pedida.';
    case 'AbortError':
      return 'O sistema interrompeu a abertura da câmera.';
    default:
      return `Falha ao abrir a câmera${name ? ` (${name})` : ''}.`;
  }
}

async function openCamera(opts: { deviceId?: string; facing?: 'environment' | 'user' }, res: ResKey): Promise<MediaStream> {
  const { w, h } = RESOLUTIONS[res];
  const video: MediaTrackConstraints = {
    width: { ideal: w },
    height: { ideal: h },
    frameRate: { ideal: FPS, max: FPS },
  };
  if (opts.deviceId) video.deviceId = { exact: opts.deviceId };
  else if (opts.facing) video.facingMode = { ideal: opts.facing };
  return navigator.mediaDevices.getUserMedia({ video, audio: false });
}

function trackOf(s: MediaStream | null): MediaStreamTrack | null {
  return s?.getVideoTracks()[0] ?? null;
}

function trackAlive(s: MediaStream | null): boolean {
  const t = trackOf(s);
  return !!t && t.readyState === 'live' && !t.muted;
}

function stopStream(s: MediaStream | null): void {
  s?.getTracks().forEach((t) => t.stop());
}

function waitIce(pc: RTCPeerConnection, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      window.clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = window.setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export default function MobileCamPage() {
  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoARef = useRef<HTMLVideoElement>(null);
  const videoBRef = useRef<HTMLVideoElement>(null);
  const streamsRef = useRef<Record<Slot, MediaStream | null>>({ a: null, b: null });
  const micRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const startedAtRef = useRef<number>(0);

  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dual, setDual] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [devA, setDevA] = useState('');
  const [devB, setDevB] = useState('');
  const [facingA, setFacingA] = useState<string>('environment');
  const [facingB, setFacingB] = useState<string>('user');
  const [res, setRes] = useState<ResKey>('720p');

  const [layout, setLayout] = useState<Layout>('pip');
  const [pipSize, setPipSize] = useState<PipSize>('M');
  const [corner, setCorner] = useState<Corner>('br');
  const [mirrorFront, setMirrorFront] = useState(true);

  const [micOn, setMicOn] = useState(true);
  const [micAvailable, setMicAvailable] = useState(false);
  const [level, setLevel] = useState(0);

  const [streamKey, setStreamKey] = useState(() => {
    try {
      return sessionStorage.getItem(KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [pub, setPub] = useState<PubState>('off');
  const [pubMsg, setPubMsg] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const optsRef = useRef<CompositeOptions>({ layout, pipSize, corner, mirrorA: false, mirrorB: false });
  optsRef.current = {
    layout,
    pipSize,
    corner,
    mirrorA: mirrorFront && facingA === 'user',
    mirrorB: mirrorFront && facingB === 'user',
  };
  const canvasSize = RESOLUTIONS[res];

  /* ---------- Compositor (loop estável) ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;
    const stop = createTicker(FPS, () => {
      drawFrame(ctx, canvas.width, canvas.height, videoARef.current, videoBRef.current, optsRef.current);
    });
    return stop;
  }, []);

  /* ---------- Gerenciamento de câmeras ---------- */
  const refreshDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === 'videoinput'));
    } catch {
      /* ignora */
    }
  }, []);

  const clearSlot = useCallback((slot: Slot) => {
    stopStream(streamsRef.current[slot]);
    streamsRef.current[slot] = null;
    const el = slot === 'a' ? videoARef.current : videoBRef.current;
    if (el) el.srcObject = null;
  }, []);

  const handleEnded = useCallback(
    (slot: Slot) => {
      const s = streamsRef.current;
      if (slot === 'b') {
        clearSlot('b');
        setDual(false);
        setLayout('a');
        setNotice('A segunda câmera foi encerrada pelo sistema (limitação do aparelho). Continuando com uma câmera.');
      } else if (trackAlive(s.b)) {
        // A morreu: promove B para principal.
        const promoted = s.b;
        s.a = promoted;
        s.b = null;
        if (videoARef.current && promoted) {
          videoARef.current.srcObject = promoted;
          void videoARef.current.play().catch(() => undefined);
        }
        if (videoBRef.current) videoBRef.current.srcObject = null;
        setFacingA(facingBRef.current);
        setDual(false);
        setLayout('a');
        setNotice('A câmera principal foi encerrada pelo sistema. Usando a outra câmera.');
      } else {
        setStatus('error');
        setError('As câmeras foram encerradas pelo sistema. Toque em "Ativar Câmeras" para tentar de novo.');
        clearSlot('a');
        clearSlot('b');
        setDual(false);
      }
    },
    [clearSlot],
  );
  const facingBRef = useRef(facingB);
  facingBRef.current = facingB;

  const attach = useCallback(
    (slot: Slot, stream: MediaStream) => {
      streamsRef.current[slot] = stream;
      const el = slot === 'a' ? videoARef.current : videoBRef.current;
      if (el) {
        el.srcObject = stream;
        void el.play().catch(() => undefined);
      }
      const t = trackOf(stream);
      const facing = t?.getSettings().facingMode ?? (slot === 'a' ? 'environment' : 'user');
      if (slot === 'a') setFacingA(facing);
      else setFacingB(facing);
      t?.addEventListener('ended', () => {
        if (streamsRef.current[slot] === stream) handleEnded(slot);
      });
    },
    [handleEnded],
  );

  /** Tenta abrir a câmera B sem derrubar a A. Retorna true se o modo dual ficou ativo. */
  const tryOpenB = useCallback(
    async (deviceId?: string): Promise<boolean> => {
      let b: MediaStream | null = null;
      try {
        b = await openCamera({ deviceId: deviceId || undefined, facing: 'user' }, res);
        const idA = trackOf(streamsRef.current.a)?.getSettings().deviceId;
        const idB = trackOf(b)?.getSettings().deviceId;
        if (idA && idB && idA === idB) {
          stopStream(b);
          setNotice('Este aparelho expôs apenas uma câmera distinta. Transmitindo com uma câmera (use "Trocar Câmera").');
          return false;
        }
        attach('b', b);
        await sleep(800);
        if (!trackAlive(streamsRef.current.a) || !trackAlive(streamsRef.current.b)) {
          throw Object.assign(new Error('single-camera hardware'), { name: 'NotReadableError' });
        }
        setDual(true);
        setNotice(null);
        return true;
      } catch (e) {
        stopStream(b);
        clearSlot('b');
        // Se abrir a B matou a A, reabre a A.
        if (!trackAlive(streamsRef.current.a)) {
          clearSlot('a');
          try {
            const a = await openCamera({ deviceId: devA || undefined, facing: 'environment' }, res);
            attach('a', a);
          } catch (e2) {
            setStatus('error');
            setError(describeCamError(e2));
          }
        }
        setDual(false);
        setLayout('a');
        setNotice(
          `${describeCamError(e)} Modo de uma câmera ativado: use "Trocar Câmera" para alternar entre traseira e frontal.`,
        );
        return false;
      }
    },
    [attach, clearSlot, devA, res],
  );

  const startMic = useCallback(async () => {
    if (micRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      micRef.current = stream;
      setMicAvailable(true);
      try {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AC();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        const buf = new Uint8Array(analyser.fftSize);
        const id = window.setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
          setLevel(Math.min(1, peak / 90));
        }, 100);
        stream.getAudioTracks()[0]?.addEventListener('ended', () => window.clearInterval(id));
      } catch {
        /* medidor opcional */
      }
    } catch {
      setMicAvailable(false);
      setNotice((n) => n ?? 'Microfone indisponível: a transmissão seguirá sem áudio.');
    }
  }, []);

  const startCameras = useCallback(async () => {
    if (!supported) return;
    setStatus('starting');
    setError(null);
    setNotice(null);
    clearSlot('a');
    clearSlot('b');
    setDual(false);
    let a: MediaStream;
    try {
      try {
        a = await openCamera({ deviceId: devA || undefined, facing: 'environment' }, res);
      } catch (e) {
        if ((e as { name?: string }).name === 'NotAllowedError') throw e;
        a = await openCamera({}, res);
      }
    } catch (e) {
      setStatus('error');
      setError(describeCamError(e));
      return;
    }
    attach('a', a);
    await startMic();
    await refreshDevices();
    setLayout('pip');
    await tryOpenB(devB);
    setStatus('ready');
    try {
      wakeRef.current = (await navigator.wakeLock?.request('screen')) ?? null;
    } catch {
      /* wake lock opcional */
    }
  }, [attach, clearSlot, devA, devB, refreshDevices, res, startMic, supported, tryOpenB]);

  /** Modo 1 câmera: alterna para a próxima lente disponível. */
  const swapCamera = useCallback(async () => {
    const current = trackOf(streamsRef.current.a)?.getSettings();
    const list = devices;
    let next: { deviceId?: string; facing?: 'environment' | 'user' };
    if (list.length > 1) {
      const idx = list.findIndex((d) => d.deviceId === current?.deviceId);
      next = { deviceId: list[(idx + 1) % list.length].deviceId };
    } else {
      next = { facing: current?.facingMode === 'user' ? 'environment' : 'user' };
    }
    const prev = streamsRef.current.a;
    stopStream(prev);
    streamsRef.current.a = null;
    try {
      attach('a', await openCamera(next, res));
      setNotice(null);
    } catch (e) {
      setNotice(describeCamError(e));
      try {
        attach('a', await openCamera({ deviceId: current?.deviceId }, res));
      } catch (e2) {
        setStatus('error');
        setError(describeCamError(e2));
      }
    }
  }, [attach, devices, res]);

  const changeDevice = useCallback(
    async (slot: Slot, deviceId: string) => {
      if (slot === 'a') setDevA(deviceId);
      else setDevB(deviceId);
      if (status !== 'ready') return;
      const other = trackOf(streamsRef.current[slot === 'a' ? 'b' : 'a'])?.getSettings().deviceId;
      if (deviceId && other && deviceId === other) {
        setNotice('Escolha lentes diferentes para a Câmera A e a Câmera B.');
        return;
      }
      if (slot === 'b') {
        clearSlot('b');
        setDual(false);
        if (deviceId || devices.length > 1) await tryOpenB(deviceId);
        return;
      }
      stopStream(streamsRef.current.a);
      streamsRef.current.a = null;
      try {
        attach('a', await openCamera({ deviceId: deviceId || undefined, facing: 'environment' }, res));
      } catch (e) {
        setNotice(describeCamError(e));
      }
    },
    [attach, clearSlot, devices.length, res, status, tryOpenB],
  );

  const toggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    micRef.current?.getAudioTracks().forEach((t) => (t.enabled = next));
  };

  /* ---------- Publicação WHIP ---------- */
  const stopPublish = useCallback(() => {
    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.close();
      fetch('/api/mobile/whip', { method: 'DELETE', keepalive: true }).catch(() => undefined);
    }
    setPub('off');
  }, []);

  const startPublish = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const key = streamKey.trim();
    if (!key) {
      setPubMsg('Informe a Stream Key.');
      setPub('error');
      return;
    }
    try {
      sessionStorage.setItem(KEY_STORAGE, key);
    } catch {
      /* ignora */
    }
    setPub('connecting');
    setPubMsg(null);
    try {
      const out = canvas.captureStream(FPS);
      const vTrack = out.getVideoTracks()[0];
      const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
      pcRef.current = pc;
      const vTx = pc.addTransceiver(vTrack, { direction: 'sendonly', streams: [out] });
      try {
        const caps = RTCRtpSender.getCapabilities('video');
        if (caps && 'setCodecPreferences' in vTx) {
          const h264 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
          const rest = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== 'video/h264');
          if (h264.length) vTx.setCodecPreferences([...h264, ...rest]);
        }
        const params = vTx.sender.getParameters();
        params.encodings = params.encodings?.length ? params.encodings : [{}];
        params.encodings[0].maxBitrate = res === '1080p' ? 4_000_000 : 2_500_000;
        await vTx.sender.setParameters(params);
      } catch {
        /* preferências são opcionais */
      }
      const aTrack = micRef.current?.getAudioTracks()[0];
      if (aTrack) pc.addTransceiver(aTrack, { direction: 'sendonly', streams: [out] });

      pc.onconnectionstatechange = () => {
        if (pcRef.current !== pc) return;
        if (pc.connectionState === 'connected') {
          startedAtRef.current = Date.now();
          setElapsed(0);
          setPub('live');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setPubMsg('A conexão WebRTC foi perdida.');
          stopPublish();
          setPub('error');
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIce(pc, 1500);
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 12000);
      const r = await fetch('/api/mobile/whip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp', 'x-stream-key': key },
        body: pc.localDescription?.sdp ?? offer.sdp ?? '',
        signal: ctrl.signal,
      });
      window.clearTimeout(t);
      const body = await r.text();
      if (r.status !== 200 && r.status !== 201) {
        let msg = `HTTP ${r.status}`;
        try {
          msg = (JSON.parse(body) as { error?: string }).error ?? msg;
        } catch {
          /* corpo não-JSON */
        }
        throw new Error(msg);
      }
      if (pcRef.current !== pc) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: body });
    } catch (e) {
      stopPublish();
      setPub('error');
      setPubMsg(`Não foi possível publicar: ${(e as Error).message}`);
    }
  }, [res, stopPublish, streamKey]);

  useEffect(() => {
    if (pub !== 'live') return;
    const id = window.setInterval(() => setElapsed((Date.now() - startedAtRef.current) / 1000), 500);
    return () => window.clearInterval(id);
  }, [pub]);

  /* ---------- Limpeza ---------- */
  useEffect(() => {
    document.documentElement.classList.add('bare-dark');
    return () => {
      document.documentElement.classList.remove('bare-dark');
      pcRef.current?.close();
      pcRef.current = null;
      stopStream(streamsRef.current.a);
      stopStream(streamsRef.current.b);
      stopStream(micRef.current);
      void audioCtxRef.current?.close().catch(() => undefined);
      void wakeRef.current?.release().catch(() => undefined);
    };
  }, []);

  const secureWarning = useMemo(
    () => !window.isSecureContext && window.location.hostname !== 'localhost',
    [],
  );

  const live = pub === 'live';
  const busyPub = pub === 'connecting';
  const ready = status === 'ready';

  const layoutBtn = (id: Layout, label: string, needsDual: boolean) => (
    <button
      key={id}
      type="button"
      className={`seg${layout === id ? ' active' : ''}`}
      disabled={!ready || (needsDual && !dual)}
      onClick={() => setLayout(id)}
    >
      {label}
    </button>
  );

  return (
    <div className="mobilecam">
      <header className="mc-head">
        <a className="btn tiny" href="/">
          <ArrowLeft size={14} /> Estúdio
        </a>
        <h1>
          <Camera size={18} /> Câmera do Celular
        </h1>
        {live ? (
          <span className="live-badge on">
            <i /> AO VIVO · {formatDuration(elapsed)}
          </span>
        ) : (
          <span className="live-badge">OFFLINE</span>
        )}
      </header>

      {!supported && (
        <div className="alert err-box">
          <AlertTriangle size={16} /> Este navegador não expõe câmera/microfone. Abra esta página em <strong>HTTPS</strong> (Caddy na
          LAN ou Cloudflare Tunnel) no navegador do celular.
        </div>
      )}
      {supported && secureWarning && (
        <div className="alert warn-box">
          <AlertTriangle size={16} /> Conexão sem HTTPS: o navegador pode bloquear a câmera. Use o endereço HTTPS do servidor.
        </div>
      )}
      {error && (
        <div className="alert err-box">
          <AlertTriangle size={16} /> {error}
        </div>
      )}
      {notice && (
        <div className="alert warn-box">
          <AlertTriangle size={16} /> {notice}
        </div>
      )}

      <div className="mc-preview">
        <canvas ref={canvasRef} width={canvasSize.w} height={canvasSize.h} />
        {!ready && status !== 'starting' && (
          <div className="mc-overlay">
            <Video size={36} />
            <span>As câmeras estão desligadas</span>
          </div>
        )}
        {status === 'starting' && <div className="mc-overlay">Abrindo câmeras…</div>}
        {/* Elementos de vídeo ocultos: fontes do compositor */}
        <video ref={videoARef} playsInline muted autoPlay className="hidden-video" />
        <video ref={videoBRef} playsInline muted autoPlay className="hidden-video" />
      </div>

      <div className="mc-row">
        {!ready ? (
          <button type="button" className="btn primary big" onClick={startCameras} disabled={!supported || status === 'starting'}>
            <Camera size={18} /> Ativar Câmeras
          </button>
        ) : (
          <>
            {!dual && (
              <>
                <button type="button" className="btn big" onClick={swapCamera}>
                  <Repeat size={18} /> Trocar Câmera
                </button>
                <button type="button" className="btn" onClick={() => void tryOpenB(devB)} disabled={live}>
                  <RefreshCw size={15} /> Tentar 2 câmeras
                </button>
              </>
            )}
            <button type="button" className={`btn${micOn ? '' : ' danger'}`} onClick={toggleMic} disabled={!micAvailable}>
              {micOn ? <Mic size={16} /> : <MicOff size={16} />} {micOn ? 'Ativo' : 'Mudo'}
            </button>
            <div className="meter" title="Nível do microfone">
              <div style={{ width: `${micOn ? Math.round(level * 100) : 0}%` }} />
            </div>
          </>
        )}
      </div>

      <section className="card">
        <h3>Layout {dual ? '' : '(2 câmeras indisponíveis)'}</h3>
        <div className="seg-row">
          {layoutBtn('pip', 'PiP', true)}
          {layoutBtn('split-h', 'Lado a Lado', true)}
          {layoutBtn('split-v', 'Topo / Base', true)}
          {layoutBtn('a', 'Só Traseira', false)}
          {layoutBtn('b', 'Só Frontal', true)}
        </div>
        {layout === 'pip' && dual && (
          <div className="opts">
            <label>
              Tamanho
              <span className="seg-row">
                {(['S', 'M', 'L'] as PipSize[]).map((s) => (
                  <button key={s} type="button" className={`seg${pipSize === s ? ' active' : ''}`} onClick={() => setPipSize(s)}>
                    {s === 'S' ? 'P' : s === 'M' ? 'M' : 'G'}
                  </button>
                ))}
              </span>
            </label>
            <label>
              Canto
              <span className="seg-row">
                {(
                  [
                    ['tl', 'Sup. Esq.'],
                    ['tr', 'Sup. Dir.'],
                    ['bl', 'Inf. Esq.'],
                    ['br', 'Inf. Dir.'],
                  ] as Array<[Corner, string]>
                ).map(([c, label]) => (
                  <button key={c} type="button" className={`seg${corner === c ? ' active' : ''}`} onClick={() => setCorner(c)}>
                    {label}
                  </button>
                ))}
              </span>
            </label>
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={mirrorFront} onChange={(e) => setMirrorFront(e.target.checked)} />
          Espelhar câmera frontal
        </label>
      </section>

      <section className="card">
        <h3>Câmeras e qualidade</h3>
        <div className="opts">
          <label>
            Câmera A (principal)
            <select className="input" value={devA} disabled={live} onChange={(e) => void changeDevice('a', e.target.value)}>
              <option value="">Automática (traseira)</option>
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Câmera ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Câmera B (secundária)
            <select className="input" value={devB} disabled={live} onChange={(e) => void changeDevice('b', e.target.value)}>
              <option value="">Automática (frontal)</option>
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Câmera ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Resolução
            <select
              className="input"
              value={res}
              disabled={live || busyPub}
              onChange={(e) => setRes(e.target.value === '1080p' ? '1080p' : '720p')}
            >
              <option value="720p">1280×720 · 30 fps</option>
              <option value="1080p">1920×1080 · 30 fps</option>
            </select>
          </label>
        </div>
        {ready && <p className="muted small">Após mudar a resolução, toque em "Ativar Câmeras" novamente para reabrir as lentes.</p>}
      </section>

      <section className="card">
        <h3>
          <Radio size={16} /> Transmissão (WebRTC WHIP)
        </h3>
        <input
          className="input"
          type="password"
          autoComplete="off"
          placeholder="Stream Key"
          value={streamKey}
          disabled={live || busyPub}
          onChange={(e) => setStreamKey(e.target.value)}
        />
        <div className="mc-row">
          {live || busyPub ? (
            <button type="button" className="btn danger big" onClick={stopPublish}>
              <Square size={16} /> Parar Transmissão
            </button>
          ) : (
            <button type="button" className="btn primary big" onClick={startPublish} disabled={!ready}>
              <Radio size={16} /> Iniciar Transmissão
            </button>
          )}
          <span className={`status-line ${live ? 'ok' : ''}`}>
            {live ? 'AO VIVO via WebRTC' : busyPub ? 'Conectando…' : 'Parado'}
          </span>
        </div>
        {pubMsg && <p className="err">{pubMsg}</p>}
      </section>
    </div>
  );
}
