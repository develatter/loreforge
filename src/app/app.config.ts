import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The app ships without zone.js, so it must install the zoneless scheduler
    // explicitly — otherwise markForCheck() from timers/promises (the loading bar,
    // setting `world` after generation) never triggers change detection.
    provideZonelessChangeDetection(),
  ],
};
