import { createDevToolsGuard } from './core.js';

const SCRIPT_SELECTOR = 'script[src*="devtools-guard"]';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const DevToolsGuard = createDevToolsGuard(window);
    window.DevToolsGuard = DevToolsGuard;

    const scripts = document.querySelectorAll(SCRIPT_SELECTOR);
    const tag = scripts[scripts.length - 1];
    if (!tag || !tag.hasAttribute('dg-manual')) {
        DevToolsGuard();
    }
}
