export type ProtectMode = 'attr' | 'text' | 'full';

export interface DevToolsGuardConfig {
  /** Return true to skip detection (e.g. admin role). */
  ignore?: (() => boolean) | null;
  /** Auto-clear console after each check cycle. Default: true. */
  clearLog?: boolean;
  /** Block text selection. Default: false. */
  disableSelect?: boolean;
  /** Block copy / Ctrl+C. Default: false. */
  disableCopy?: boolean;
  /** Block cut / Ctrl+X. Default: false. */
  disableCut?: boolean;
  /** Block paste / Ctrl+V. Default: false. */
  disablePaste?: boolean;
  /** Block right-click context menu. Default: false. */
  disableContextMenu?: boolean;
  /** Countdown seconds before auto-redirect. Default: 30. */
  countdown?: number;
  /** Redirect URL when countdown finishes or warning overlay is removed. */
  redirectUrl?: string | null;
  /** Skip detection on localhost / 127.0.0.1. Default: false. */
  ignoreLocalhost?: boolean;
  /** Debugger timing threshold in ms (D1). Default: 100. */
  threshold?: number;
  /** Delay before the first check cycle in ms. Default: 500. */
  initialDelay?: number;
  /** Repeated hits required for console/size/emulation signals. Default: 2. */
  requiredViolations?: number;
  /** CSS selector for DOM elements protected against tampering. Default: '[dg-protect]'. */
  protectElements?: string;
  /** CSS selector for elements blurred while warning is visible. Default: 'body'. */
  protectTargets?: string;
  /** Temporarily lock console while warning is active. Default: true. */
  disableConsole?: boolean;
  /** Temporarily block fetch/XHR/sendBeacon while warning is active. Default: true. */
  disableNetwork?: boolean;
  /** Enable D1 debugger timing check. Default: false. */
  enableDebuggerCheck?: boolean;
  /** Enable D2 window size delta check. Default: false. */
  enableSizeCheck?: boolean;
  /** Enable D11 mobile UA emulation check on desktop. Default: false. */
  enableEmulationCheck?: boolean;
  /** Custom seed for localStorage key derivation and obfuscation. */
  storageSeed?: string | null;
  /** Optional POST endpoint receiving { reason, page, timestamp } JSON. */
  reportUrl?: string | null;
  /** Optional custom headers sent with reportUrl requests. */
  reportHeaders?: Record<string, string> | null;
  /** Custom detection callback replacing the default warning overlay. */
  onDetect?: ((reason: string) => void) | null;
  /** Callback fired when a protected DOM element is tampered with. */
  onTamper?: ((element: Element) => void) | null;
}

export interface ProtectOptions {
  mode?: ProtectMode;
  onTamper?: ((element: Element) => void) | null;
}

export interface ProtectHandle {
  el: Element;
  mode: ProtectMode;
  update(newContent: string): void;
  setDisabled(value: boolean): void;
  get(): string;
  stop(): void;
}

export interface DevToolsGuardHistoryItem {
  t: number;
  r: string;
  u: string;
}

export interface DevToolsGuardStatus {
  active: boolean;
  strikes: number;
  history: DevToolsGuardHistoryItem[];
}

export type ProtectTarget = string | Element | Array<string | Element>;

export interface DevToolsGuardAPI {
  (config?: DevToolsGuardConfig): void;
  stop(): void;
  status(): DevToolsGuardStatus;
  protect(target: string | Element, options?: ProtectOptions): ProtectHandle | ProtectHandle[] | null;
  protect(target: Array<string | Element>, options?: ProtectOptions): ProtectHandle[];
  safeUpdate(target: ProtectTarget, newContent: string): void;
}

export declare function createDevToolsGuard(globalObj?: Window | null): DevToolsGuardAPI;
export declare const DevToolsGuard: DevToolsGuardAPI;
export default DevToolsGuard;
