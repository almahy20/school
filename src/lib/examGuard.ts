import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type ExamExitReason = 'user_leave' | 'unpinned' | 'multi_window';

export interface ExamGuardStatus {
  isExamActive: boolean;
  isCallActive: boolean;
  isPinned: boolean;
  phonePermissionGranted: boolean;
}

export interface ExamGuardStartResult {
  locked: boolean;
  isPinned?: boolean;
  phonePermissionGranted?: boolean;
}

interface ExamGuardPluginInterface {
  startExamLock(): Promise<ExamGuardStartResult>;
  stopExamLock(): Promise<{ locked: boolean }>;
  getStatus(): Promise<ExamGuardStatus>;
  addListener(
    eventName: 'examExitDetected',
    listenerFunc: (data: { reason: ExamExitReason; isCallActive: boolean }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'callStateChanged',
    listenerFunc: (data: { active: boolean; state: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'windowFocusLost',
    listenerFunc: (data: { isPinned: boolean }) => void,
  ): Promise<PluginListenerHandle>;
}

const ExamGuardNative = registerPlugin<ExamGuardPluginInterface>('ExamGuard');

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function startExamGuard(): Promise<ExamGuardStartResult> {
  if (isNativeAndroid()) {
    try {
      return await ExamGuardNative.startExamLock();
    } catch {
      return { locked: false };
    }
  }

  try {
    if (typeof document !== 'undefined' && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    // Fullscreen API unavailable or blocked by browser policy
  }
  return { locked: false };
}

export async function stopExamGuard(): Promise<void> {
  if (isNativeAndroid()) {
    try {
      await ExamGuardNative.stopExamLock();
    } catch {
      // Non-critical on cleanup
    }
    return;
  }

  try {
    if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch {
    // Ignore if already exited fullscreen
  }
}

export interface ExamGuardHandlers {
  onExitDetected?: (data: { reason: ExamExitReason; isCallActive: boolean }) => void;
  onCallStateChanged?: (data: { active: boolean; state: number }) => void;
  onWindowFocusLost?: (data: { isPinned: boolean }) => void;
}

export function attachExamGuardListeners(handlers: ExamGuardHandlers): () => void {
  if (!isNativeAndroid()) {
    return () => {};
  }

  let disposed = false;
  const handles: PluginListenerHandle[] = [];

  const registerAll = async () => {
    try {
      if (handlers.onExitDetected) {
        const h = await ExamGuardNative.addListener('examExitDetected', handlers.onExitDetected);
        if (disposed) {
          void h.remove();
        } else {
          handles.push(h);
        }
      }
      if (handlers.onCallStateChanged) {
        const h = await ExamGuardNative.addListener('callStateChanged', handlers.onCallStateChanged);
        if (disposed) {
          void h.remove();
        } else {
          handles.push(h);
        }
      }
      if (handlers.onWindowFocusLost) {
        const h = await ExamGuardNative.addListener('windowFocusLost', handlers.onWindowFocusLost);
        if (disposed) {
          void h.remove();
        } else {
          handles.push(h);
        }
      }
    } catch {
      // Native plugin unavailable
    }
  };

  void registerAll();

  return () => {
    disposed = true;
    handles.forEach(h => {
      try {
        void h.remove();
      } catch {
        // Ignore cleanup errors
      }
    });
  };
}
