import {
  ClientHookError,
  clientHookStatus,
  installClientHook,
  removeClientHook,
} from '../client-hooks.js';

/**
 * Optional runtime hooks: Claude Code SessionStart/PreCompact and the opencode
 * pre-compaction plugin. The rules files work without them; these only help the
 * agent save pending facts before a summary replaces the conversation.
 */
export function registerClientHookRoutes(app, c) {
  const { guard, memoryRoot, logger } = c;

  app.get(
    '/api/clients/hooks',
    guard(async () => clientHookStatus({ memoryRoot })),
  );

  app.post(
    '/api/clients/hooks/:target/install',
    guard(async (request) => {
      const target = String(request.params.target ?? '');
      try {
        return await installClientHook({ target, memoryRoot, logger });
      } catch (error) {
        if (error instanceof ClientHookError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );

  app.post(
    '/api/clients/hooks/:target/remove',
    guard(async (request) => {
      const target = String(request.params.target ?? '');
      try {
        return await removeClientHook({ target, memoryRoot, logger });
      } catch (error) {
        if (error instanceof ClientHookError) {
          return { error: error.code, message: error.message };
        }
        throw error;
      }
    }),
  );
}
