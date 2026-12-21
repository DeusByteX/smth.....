import type { DesktopOmniApi } from '../preload/index';

declare global {
  interface Window {
    omni: DesktopOmniApi;
  }
}

export {};
