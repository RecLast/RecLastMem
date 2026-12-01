import path from 'node:path';
import { atomicWrite } from '../atomic.js';
import { normaliseNotificationSettings } from '../notifications.js';

/** Notification list, settings, and read state. */
export function registerNotificationRoutes(app, c) {
  const { guard, memoryRoot, state } = c;

  app.get(
    '/api/notifications',
    guard(async (request) =>
      state.notifications.list({ unreadOnly: request.query?.unread === '1' }),
    ),
  );

  app.post(
    '/api/notifications/check',
    guard(async () => state.notifications.check()),
  );

  app.get(
    '/api/notifications/for-tray',
    guard(async () => state.notifications.forTray()),
  );

  app.get(
    '/api/notifications/settings',
    guard(async () => ({ notifications: state.notifications.settings() })),
  );

  app.patch(
    '/api/notifications/settings',
    guard(async (request) => {
      const current = state.settings.notifications ?? {};
      const body = request.body ?? {};
      const merged = normaliseNotificationSettings({
        ...current,
        ...body,
        quietHours: { ...(current.quietHours ?? {}), ...(body.quietHours ?? {}) },
      });
      const next = { ...state.settings, notifications: merged };
      await atomicWrite(
        path.join(memoryRoot, 'system', 'settings.json'),
        `${JSON.stringify(next, null, 2)}\n`,
      );
      state.settings = next;
      return { notifications: merged };
    }),
  );

  app.post(
    '/api/notifications/read-all',
    guard(async () => state.notifications.markAllRead()),
  );

  app.post(
    '/api/notifications/:id/read',
    guard(async (request) => state.notifications.markRead(request.params.id)),
  );

  app.post(
    '/api/notifications/:id/balloon',
    guard(async (request) => state.notifications.markBalloon(request.params.id)),
  );
}
