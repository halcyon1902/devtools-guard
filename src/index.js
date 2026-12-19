import { createDevToolsGuard } from './core.js';

const globalObj = typeof window !== 'undefined' ? window : null;
const DevToolsGuard = createDevToolsGuard(globalObj);

export { DevToolsGuard, createDevToolsGuard };
export default DevToolsGuard;
