import { app, meeting } from '@microsoft/teams-js';

export interface TeamsState {
  /** true somente quando o SDK inicializou DENTRO do Teams. */
  inTeams: boolean;
  /** Contexto do Teams (reunião, tema, etc.) quando disponível. */
  context: app.Context | null;
}

let initPromise: Promise<TeamsState> | null = null;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * Inicializa o @microsoft/teams-js de forma segura: fora do Teams (navegador comum)
 * a promessa nunca quebra a página; apenas resolve com inTeams=false.
 */
export function initTeams(): Promise<TeamsState> {
  if (initPromise) return initPromise;
  initPromise = (async (): Promise<TeamsState> => {
    try {
      await withTimeout(app.initialize(), 2500);
      let context: app.Context | null = null;
      try {
        context = await withTimeout(app.getContext(), 2500);
      } catch {
        context = null;
      }
      try {
        app.notifyAppLoaded();
        app.notifySuccess();
      } catch {
        /* ignora */
      }
      return { inTeams: true, context };
    } catch {
      return { inTeams: false, context: null };
    }
  })();
  return initPromise;
}

export function stageUrl(): string {
  return `${window.location.origin}/teams-stage`;
}

/** Compartilha /teams-stage no palco da reunião (Nível 4). */
export function shareStageToMeeting(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    try {
      meeting.shareAppContentToStage((error, result) => {
        if (error) {
          reject(new Error(error.message || `Erro Teams (${String(error.errorCode)})`));
        } else if (result === false) {
          reject(new Error('O Teams recusou o compartilhamento no palco.'));
        } else {
          resolve();
        }
      }, stageUrl());
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
