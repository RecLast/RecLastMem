import { createRouteContext } from './routes/context.js';
import { registerOrgRoutes } from './routes/org.js';
import { registerMemoryRoutes } from './routes/memory.js';
import { registerDistillRoutes } from './routes/distill.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerGitRoutes } from './routes/git.js';
import { registerTransferRoutes } from './routes/transfer.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerBoardRoutes } from './routes/board.js';
import { registerDataRoutes } from './routes/data.js';
import { registerIngestRoutes } from './routes/ingest.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerResetRoutes } from './routes/reset.js';
import { registerCanvasRoutes } from './routes/canvas.js';
import { registerMapRoutes } from './routes/map.js';
import { registerLocationRoutes } from './routes/locations.js';
import { registerGithubRoutes } from './routes/github.js';
import { registerAgentRoutes } from './routes/agents.js';
import { registerClientHookRoutes } from './routes/hooks.js';

// Token and Host checks run in app.js (onRequest) before any route here.
export function registerApiRoutes(app, ctx) {
  const context = createRouteContext(ctx);

  registerOrgRoutes(app, context);
  registerMemoryRoutes(app, context);
  registerDistillRoutes(app, context);
  registerSettingsRoutes(app, context);
  registerGitRoutes(app, context);
  registerTransferRoutes(app, context);
  registerNotificationRoutes(app, context);
  registerBoardRoutes(app, context);
  registerDataRoutes(app, context);
  registerIngestRoutes(app, context);
  registerSystemRoutes(app, context);
  registerResetRoutes(app, context);
  registerCanvasRoutes(app, context);
  registerMapRoutes(app, context);
  registerLocationRoutes(app, context);
  registerGithubRoutes(app, context);
  registerAgentRoutes(app, context);
  registerClientHookRoutes(app, context);
}
